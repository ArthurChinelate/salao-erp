// Pure helpers for the public Agenda (every profissional's predicted
// schedule up to 3 months ahead), kept apart from the component so
// they're unit-testable without rendering.

export interface IntervaloAgenda {
  inicio: string; // HH:MM
  fim: string;
}

export interface ProfissionalAgendaDia {
  id: number;
  expediente: IntervaloAgenda;
  livres: IntervaloAgenda[];
}

export interface DiaAgenda {
  data: string; // YYYY-MM-DD
  profissionais: ProfissionalAgendaDia[]; // only those who work that day
}

export interface AgendaPublica {
  de: string;
  ate: string;
  profissionais: Array<{ id: number; nome: string }>;
  dias: DiaAgenda[];
}

// Just what the Agenda needs to know about a bookable serviço. A
// profissional's own duracaoMinutos, when given, wins over the serviço's.
export interface ServicoDaAgenda {
  id: number;
  duracaoMinutos: number;
  profissionais: Array<{ id: number; duracaoMinutos?: number }>;
}

// The Agenda's grid: one time every 30 minutes from the start of each
// expediente (always on the booking's own 15-minute grid).
export const PASSO_AGENDA_MINUTOS = 30;

export const paraMinutos = (hora: string) => {
  const [h, m] = hora.split(':').map(Number);
  return h * 60 + m;
};

export const paraHora = (minutos: number) =>
  `${String(Math.floor(minutos / 60)).padStart(2, '0')}:${String(minutos % 60).padStart(2, '0')}`;

// The serviços this profissional performs that fit in one of their free
// stretches starting at `hora`.
export function servicosQueCabem<S extends ServicoDaAgenda>(
  servicos: S[],
  profissional: ProfissionalAgendaDia,
  hora: string
): S[] {
  const inicio = paraMinutos(hora);
  return servicos.filter((s) => {
    const quem = s.profissionais.find((p) => p.id === profissional.id);
    if (!quem) return false;
    const duracao = quem.duracaoMinutos ?? s.duracaoMinutos;
    return profissional.livres.some((l) => paraMinutos(l.inicio) <= inicio && inicio + duracao <= paraMinutos(l.fim));
  });
}

// A profissional's day on the grid: each time is livre when at least one
// of the given serviços can start then.
export function horariosDoProfissional(profissional: ProfissionalAgendaDia, servicos: ServicoDaAgenda[]) {
  const fim = paraMinutos(profissional.expediente.fim);
  const horarios: Array<{ hora: string; livre: boolean }> = [];
  for (let t = paraMinutos(profissional.expediente.inicio); t < fim; t += PASSO_AGENDA_MINUTOS) {
    const hora = paraHora(t);
    horarios.push({ hora, livre: servicosQueCabem(servicos, profissional, hora).length > 0 });
  }
  return horarios;
}

// Each calendar month the window touches, as { ano, mes } (mes 0-11).
export function mesesDaJanela(de: string, ate: string) {
  const [anoDe, mesDe] = de.split('-').map(Number);
  const [anoAte, mesAte] = ate.split('-').map(Number);
  const meses: Array<{ ano: number; mes: number }> = [];
  const fim = new Date(anoAte, mesAte - 1, 1);
  for (const d = new Date(anoDe, mesDe - 1, 1); d <= fim; d.setMonth(d.getMonth() + 1)) {
    meses.push({ ano: d.getFullYear(), mes: d.getMonth() });
  }
  return meses;
}

// The month's grid, domingo-first: null pads the days before the 1st.
export function semanasDoMes(ano: number, mes: number): Array<Array<string | null>> {
  const primeiro = new Date(ano, mes, 1).getDay();
  const total = new Date(ano, mes + 1, 0).getDate();
  const celulas: Array<string | null> = Array.from({ length: primeiro }, () => null);
  for (let dia = 1; dia <= total; dia++) {
    celulas.push(`${ano}-${String(mes + 1).padStart(2, '0')}-${String(dia).padStart(2, '0')}`);
  }
  while (celulas.length % 7 !== 0) celulas.push(null);
  return Array.from({ length: celulas.length / 7 }, (_, i) => celulas.slice(i * 7, i * 7 + 7));
}

// ---------- Profissionais (the public page's section per profissional) ----------

// Each profissional who performs at least one of the serviços (A–Z), with
// the serviços they perform.
export function profissionaisDosServicos<S extends { profissionais: Array<{ id: number; nome: string }> }>(
  servicos: S[]
): Array<{ id: number; nome: string; servicos: S[] }> {
  const porId = new Map<number, { id: number; nome: string; servicos: S[] }>();
  for (const s of servicos) {
    for (const p of s.profissionais) {
      const atual = porId.get(p.id) ?? { id: p.id, nome: p.nome, servicos: [] };
      atual.servicos.push(s);
      porId.set(p.id, atual);
    }
  }
  return [...porId.values()].sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
}

// A profissional's first free time on the Agenda for any of the serviços,
// or null when they have none in the window.
export function proximoHorarioLivre(
  agenda: Pick<AgendaPublica, 'dias'>,
  profissionalId: number,
  servicos: ServicoDaAgenda[]
): { data: string; hora: string } | null {
  for (const dia of agenda.dias) {
    const doDia = dia.profissionais.find((p) => p.id === profissionalId);
    if (!doDia) continue;
    const livre = horariosDoProfissional(doDia, servicos).find((h) => h.livre);
    if (livre) return { data: dia.data, hora: livre.hora };
  }
  return null;
}

const DIAS_ABREVIADOS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
// Monday-first, the way a salão's week usually reads.
const SEMANA = [1, 2, 3, 4, 5, 6, 0];

// The weekdays a profissional works, as the Agenda predicts them, in short:
// "Ter a Sáb", "Seg, Qua e Sex", "Seg a Qua e Sáb". Read from the first two
// weeks (a full week even when today is already over), so a one-off day off
// further ahead doesn't drop a weekday. Empty when they work none.
export function diasQueAtende(agenda: Pick<AgendaPublica, 'dias'>, profissionalId: number): string {
  const trabalha = new Set<number>();
  for (const dia of agenda.dias.slice(0, 14)) {
    if (!dia.profissionais.some((p) => p.id === profissionalId)) continue;
    const [ano, mes, d] = dia.data.split('-').map(Number);
    trabalha.add(new Date(ano, mes - 1, d).getDay());
  }
  // Runs of consecutive weekdays (Monday-first): 3+ days read as "X a Y".
  const trechos: string[] = [];
  let corrida: number[] = [];
  const fechar = () => {
    if (corrida.length >= 3) trechos.push(`${DIAS_ABREVIADOS[corrida[0]]} a ${DIAS_ABREVIADOS[corrida[corrida.length - 1]]}`);
    else trechos.push(...corrida.map((d) => DIAS_ABREVIADOS[d]));
    corrida = [];
  };
  for (const d of SEMANA) {
    if (trabalha.has(d)) corrida.push(d);
    else if (corrida.length) fechar();
  }
  if (corrida.length) fechar();
  if (trechos.length <= 1) return trechos[0] ?? '';
  return `${trechos.slice(0, -1).join(', ')} e ${trechos[trechos.length - 1]}`;
}

// A profissional's own address on the public page: /s/:slug/profissionais/<this>.
// Their name, readable ("Ana Ferreira" → "ana-ferreira"); two with the same
// name each get their id appended, so every link stays unique and stable.
export const slugDoNome = (nome: string) =>
  nome
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

export function slugsDosProfissionais(profissionais: Array<{ id: number; nome: string }>): Map<number, string> {
  const contagem = new Map<string, number>();
  for (const p of profissionais) contagem.set(slugDoNome(p.nome), (contagem.get(slugDoNome(p.nome)) ?? 0) + 1);
  return new Map(
    profissionais.map((p) => {
      const base = slugDoNome(p.nome) || 'profissional';
      return [p.id, (contagem.get(slugDoNome(p.nome)) ?? 0) > 1 || !slugDoNome(p.nome) ? `${base}-${p.id}` : base];
    })
  );
}
