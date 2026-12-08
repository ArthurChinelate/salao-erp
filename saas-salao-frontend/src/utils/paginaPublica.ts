// Pure helpers for the public salão page (req. módulo 14), kept apart
// from the component so they're unit-testable without rendering.

export interface HorarioPublico {
  diaSemana: number; // 0 = domingo
  aberto: boolean;
  abertura: string | null; // "HH:MM:SS"
  fechamento: string | null;
}

// wa.me needs the full international number. Salões store a Brazilian
// DDD + número (10–11 digits), so the 55 country code is added here;
// anything longer is assumed to already carry it.
export function linkWhatsapp(telefone: string, mensagem: string): string {
  const digitos = telefone.replace(/\D/g, '');
  const internacional = digitos.length <= 11 ? `55${digitos}` : digitos;
  return `https://wa.me/${internacional}?text=${encodeURIComponent(mensagem)}`;
}

export function mensagemAgendamento(nomeSalao: string, servico?: string): string {
  return servico
    ? `Olá! Vi a página do ${nomeSalao} e gostaria de agendar: ${servico}.`
    : `Olá! Vi a página do ${nomeSalao} e gostaria de agendar um horário.`;
}

export function linkMaps(endereco: string): string {
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(endereco)}`;
}

export function formatDuracao(minutos: number): string {
  if (minutos < 60) return `${minutos} min`;
  const h = Math.floor(minutos / 60);
  const m = minutos % 60;
  return m ? `${h}h${String(m).padStart(2, '0')}` : `${h}h`;
}

const DIAS_EN = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

// "Aberto agora" is computed in Brasília time, not the visitor's own
// timezone, since the salão's hours are local to it.
export function estaAbertoAgora(horarios: HorarioPublico[], agora: Date = new Date()): boolean {
  const partes = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Sao_Paulo',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(agora);
  const parte = (tipo: string) => partes.find((p) => p.type === tipo)?.value ?? '';
  const dia = DIAS_EN.indexOf(parte('weekday'));
  const hhmm = `${parte('hour')}:${parte('minute')}`;

  const hoje = horarios.find((h) => h.diaSemana === dia);
  if (!hoje || !hoje.aberto || !hoje.abertura || !hoje.fechamento) return false;
  return hhmm >= hoje.abertura.slice(0, 5) && hhmm < hoje.fechamento.slice(0, 5);
}

export function agruparPorCategoria<T extends { categoria: string | null }>(itens: T[]): [string, T[]][] {
  const grupos = new Map<string, T[]>();
  for (const item of itens) {
    const chave = item.categoria?.trim() || 'Outros';
    grupos.set(chave, [...(grupos.get(chave) ?? []), item]);
  }
  return [...grupos.entries()];
}

// Who performs at least one serviço of this categoria (by nome, A–Z), for
// "Quem atende" under a categoria on the public page and its booking panel.
export function profissionaisDaCategoria(
  servicos: Array<{ categoria: string | null; profissionais: Array<{ id: number; nome: string }> }>,
  categoria: string
): string[] {
  const nomes = new Map<number, string>();
  for (const s of servicos) {
    if ((s.categoria?.trim() || 'Outros') !== categoria) continue;
    for (const p of s.profissionais) nomes.set(p.id, p.nome);
  }
  return [...nomes.values()].sort((a, b) => a.localeCompare(b, 'pt-BR'));
}

// The promoção's last day as "até 28/11", or null when it has none.
export function promocaoAte(ate: string | null): string | null {
  if (!ate) return null;
  const [, mes, dia] = ate.split('-');
  return `até ${dia}/${mes}`;
}
