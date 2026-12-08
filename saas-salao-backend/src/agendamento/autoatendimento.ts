import { queryWithTenant, withTenantTransaction } from '../config/db';
import { calcularSlots, SERVICO_DO_PROFISSIONAL_SQL } from '../controllers/agendamentoController';
import { notificarAgendamento } from '../notificacoes/push';
import { configDoServico, linhaParaOcupacao, mensagemRecursoOcupado, ocupacoesConflitam, pausaDoServico } from './pausa';
import { janelaDoDia } from '../controllers/horarioProfissionalController';
import { ordenarParaCliente } from '../servicos/ordem';
import { BLOQUEIO_COLUNAS, BloqueioRow, bloqueioNoIntervalo, bloqueiosDoProfissional, bloqueiosNoDia } from './bloqueios';

// Self-service booking: what a client may book without staff in the loop,
// shared by the WhatsApp bot (origem 'bot') and the public salão page's
// "Agendar online" (origem 'online'). Availability is the Agenda's own
// slot calculation (calcularSlots: the profissional's hours, else the salão's,
// minus existing agendamentos and horários fechados), so neither channel can offer a time the Agenda
// wouldn't.

export type OrigemAutoatendimento = 'bot' | 'online';

export interface OpcaoHorario {
  hora: string; // HH:MM
  profissionalId: number;
}

export const paraData = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export const deData = (data: string, hora = '00:00') => {
  const [ano, mes, dia] = data.split('-').map(Number);
  const [h, m] = hora.split(':').map(Number);
  return new Date(ano, mes - 1, dia, h, m);
};

// WhatsApp sends "55" + DDD + number, and Brazilian wa_ids sometimes drop
// the mobile "9". Staff type numbers however they like ("(11) 91234-5678"),
// so match on DDD + last 8 digits rather than the raw string.
const nacional = (digitos: string) => (digitos.startsWith('55') && digitos.length >= 12 ? digitos.slice(2) : digitos);

// The cliente already saved under this phone, if any.
export const clientePorTelefone = async (salaoId: number, telefone: string) => {
  const numero = nacional(telefone.replace(/\D/g, ''));
  const ddd = numero.slice(0, 2);
  const final8 = numero.slice(-8);

  const candidatos = await queryWithTenant(
    salaoId,
    `SELECT id, nome, telefone FROM clientes
     WHERE right(regexp_replace(telefone, '\\D', '', 'g'), 8) = $1
     ORDER BY id`,
    [final8]
  );
  const existente = candidatos.rows.find((r) => {
    const n = nacional(String(r.telefone).replace(/\D/g, ''));
    return n.length <= 9 || n.slice(0, 2) === ddd;
  });
  return existente ? { id: existente.id as number, nome: existente.nome as string } : null;
};

// How a new cliente's phone is saved: national digits, and a 10-digit
// mobile (DDD + 8 digits starting 6-9) gets its 9 back.
export const telefoneParaSalvar = (telefone: string) => {
  const numero = nacional(telefone.replace(/\D/g, ''));
  return numero.length === 10 && /[6-9]/.test(numero[2]) ? `${numero.slice(0, 2)}9${numero.slice(2)}` : numero;
};

export const encontrarOuCriarCliente = async (salaoId: number, telefone: string, nome: string | null) => {
  const existente = await clientePorTelefone(salaoId, telefone);
  if (existente) return existente;

  const numero = nacional(telefone.replace(/\D/g, ''));
  const nomeSalvo = nome?.trim() || `Cliente WhatsApp ${numero.slice(-4)}`;
  const novo = await queryWithTenant(
    salaoId,
    `INSERT INTO clientes (salao_id, nome, telefone) VALUES ($1, $2, $3) RETURNING id`,
    [salaoId, nomeSalvo, telefoneParaSalvar(telefone)]
  );
  return { id: novo.rows[0].id as number, nome: nomeSalvo };
};

// Active serviços at least one active profissional performs.
export const servicosAgendaveis = async (salaoId: number) => {
  const result = await queryWithTenant(
    salaoId,
    `SELECT s.id, s.nome_mostra, s.nome_consulta, s.categoria, s.duracao_minutos, s.valor, s.sob_consulta, s.a_partir_de
     FROM servicos s
     WHERE s.ativo AND s.tipo = 'servico' AND EXISTS (
       SELECT 1 FROM servicos_profissionais sp
       JOIN profissionais p ON p.id = sp.profissional_id
       JOIN usuarios u ON u.id = p.usuario_id
       WHERE sp.servico_id = s.id AND p.ativo AND u.ativo
     )`
  );
  return ordenarParaCliente(
    result.rows as Array<{ id: number; nome_mostra: string; nome_consulta: string; categoria: string | null; duracao_minutos: number; valor: string; sob_consulta: boolean; a_partir_de: boolean }>
  );
};

export const profissionaisDoServico = async (salaoId: number, servicoId: number) => {
  const result = await queryWithTenant(
    salaoId,
    `SELECT p.id, u.nome, COALESCE(sp.duracao_minutos, s.duracao_minutos) AS duracao_minutos
     FROM servicos_profissionais sp
     JOIN servicos s ON s.id = sp.servico_id
     JOIN profissionais p ON p.id = sp.profissional_id
     JOIN usuarios u ON u.id = p.usuario_id
     WHERE sp.servico_id = $1 AND p.ativo AND u.ativo
     ORDER BY u.nome`,
    [servicoId]
  );
  // duracao_minutos: this profissional's own time for the serviço.
  return result.rows as Array<{ id: number; nome: string; duracao_minutos: number }>;
};

// Free start times on one day, each mapped to the profissional who'd take
// it (with "sem preferência" = null, the first capable one free at that
// time). A profissional who doesn't perform the serviço gets nothing.
// Times up to `agora` are dropped — the Agenda's own disponibilidade
// doesn't need to, but a client can't book 10:00 at 15:00.
export const horariosLivres = async (
  salaoId: number,
  servicoId: number,
  profissionalId: number | null,
  data: string,
  agora: Date
) => {
  const capazes = (await profissionaisDoServico(salaoId, servicoId)).map((p) => p.id);
  const profissionais = profissionalId !== null ? capazes.filter((id) => id === profissionalId) : capazes;

  const porHora = new Map<string, number>();
  for (const id of profissionais) {
    const resultado = await calcularSlots(salaoId, servicoId, id, data);
    for (const hora of resultado?.slots ?? []) {
      if (deData(data, hora) <= agora) continue;
      if (!porHora.has(hora)) porHora.set(hora, id);
    }
  }
  return [...porHora.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([hora, id]): OpcaoHorario => ({ hora, profissionalId: id }));
};

const paraHora = (minutos: number) =>
  `${String(Math.floor(minutos / 60)).padStart(2, '0')}:${String(minutos % 60).padStart(2, '0')}`;

export interface AgendaProfissionalDia {
  id: number;
  expediente: { inicio: string; fim: string }; // HH:MM
  livres: Array<{ inicio: string; fim: string }>; // HH:MM, inside the expediente
}

// The public Agenda: for each day, every bookable profissional who works
// it, with their expediente (the same window calcularSlots books inside)
// and the free stretches left once their agendamentos and the time already
// past are taken out. Who an agendamento is for never leaves here. Loads
// the whole period in one transaction instead of calcularSlots' queries
// per profissional per day, since it covers months.
export const agendaDoPeriodo = async (salaoId: number, datas: string[], agora: Date) => {
  if (datas.length === 0) return { profissionais: [], dias: [] };
  const inicioPeriodo = deData(datas[0]);
  const fimUltimo = deData(datas[datas.length - 1]);
  const fimPeriodo = new Date(fimUltimo.getFullYear(), fimUltimo.getMonth(), fimUltimo.getDate() + 1);

  const { profissionais, salao, horarios, ocupados, bloqueios } = await withTenantTransaction(salaoId, async (client) => {
    // Profissionais who perform at least one bookable serviço.
    const profissionais = await client.query(
      `SELECT p.id, u.nome
       FROM profissionais p JOIN usuarios u ON u.id = p.usuario_id
       WHERE p.ativo AND u.ativo AND EXISTS (
         SELECT 1 FROM servicos_profissionais sp JOIN servicos s ON s.id = sp.servico_id
         WHERE sp.profissional_id = p.id AND s.ativo
       )`
    );
    const ids = profissionais.rows.map((p) => p.id as number);
    const salao = await client.query(`SELECT dia_semana, aberto, abertura, fechamento FROM horarios_funcionamento`);
    const horarios = await client.query(
      `SELECT profissional_id, dia_semana, trabalha, inicio, fim FROM horarios_profissionais
       WHERE profissional_id = ANY($1::int[])`,
      [ids]
    );
    const ocupados = await client.query(
      `SELECT profissional_id, inicio, fim FROM agendamentos
       WHERE profissional_id = ANY($1::int[]) AND status != 'cancelado' AND inicio < $3 AND $2 < fim`,
      [ids, inicioPeriodo, fimPeriodo]
    );
    const bloqueios = await client.query(
      `SELECT ${BLOQUEIO_COLUNAS} FROM bloqueios_profissionais WHERE profissional_id = ANY($1::int[])`,
      [ids]
    );
    return {
      profissionais: profissionais.rows,
      salao: salao.rows,
      horarios: horarios.rows,
      ocupados: ocupados.rows,
      bloqueios: bloqueios.rows as BloqueioRow[],
    };
  });

  const nomes = new Intl.Collator('pt-BR');
  const lista = (profissionais as Array<{ id: number; nome: string }>).sort((a, b) => nomes.compare(a.nome, b.nome));

  const dias = datas.map((data) => {
    const base = deData(data);
    const diaSemana = base.getDay();
    const minutoDe = (d: Date) => Math.round((new Date(d).getTime() - base.getTime()) / 60_000);
    const agoraMin = minutoDe(agora);

    const doDia: AgendaProfissionalDia[] = [];
    for (const p of lista) {
      const { janela } = janelaDoDia(
        salao.find((h) => h.dia_semana === diaSemana),
        horarios.find((h) => h.profissional_id === p.id && h.dia_semana === diaSemana)
      );
      if (!janela) continue;

      const busy = ocupados
        .filter((o) => o.profissional_id === p.id)
        .map((o) => ({ inicio: minutoDe(o.inicio), fim: minutoDe(o.fim) }))
        // Horários fechados leave the same gap an agendamento does.
        .concat(bloqueiosNoDia(bloqueios.filter((b) => b.profissional_id === p.id), base))
        .filter((o) => o.inicio < janela.fim && janela.inicio < o.fim)
        .sort((a, b) => a.inicio - b.inicio);

      // A slot starting at `agora` or earlier can't be booked (horariosLivres).
      let cursor = Math.max(janela.inicio, agoraMin + 1);
      const livres: AgendaProfissionalDia['livres'] = [];
      for (const o of busy) {
        if (o.inicio > cursor) livres.push({ inicio: paraHora(cursor), fim: paraHora(Math.min(o.inicio, janela.fim)) });
        cursor = Math.max(cursor, o.fim);
      }
      if (cursor < janela.fim) livres.push({ inicio: paraHora(cursor), fim: paraHora(janela.fim) });

      doDia.push({
        id: p.id,
        expediente: { inicio: paraHora(janela.inicio), fim: paraHora(janela.fim) },
        livres,
      });
    }
    return { data, profissionais: doDia };
  });

  return { profissionais: lista.map((p) => ({ id: p.id, nome: p.nome })), dias };
};

export type ResultadoCriacao =
  | { ok: true; id: number; inicio: Date; fim: Date }
  // indisponivel = serviço gone or the slot was just taken.
  | { ok: false; motivo: 'indisponivel' };

// Locks the profissional's row so two clients confirming the same slot at
// once can't both get it; the overlap check runs inside that lock. The
// cliente may already have another agendamento then, with someone else
// (conflitos.ts).
export const criarAgendamento = async (
  salaoId: number,
  clienteId: number,
  servicoId: number,
  profissionalId: number,
  data: string,
  hora: string,
  origem: OrigemAutoatendimento
): Promise<ResultadoCriacao> =>
  withTenantTransaction(salaoId, async (client): Promise<ResultadoCriacao> => {
    // The lock also serializes with Remover profissional (equipeController),
    // so a booking can't slip in for someone being removed.
    const prof = await client.query(`SELECT ativo FROM profissionais WHERE id = $1 FOR UPDATE`, [profissionalId]);
    if (!prof.rows[0]?.ativo) return { ok: false, motivo: 'indisponivel' };
    const servico = (
      await client.query(`${SERVICO_DO_PROFISSIONAL_SQL} AND s.ativo AND s.tipo = 'servico'`, [servicoId, profissionalId])
    ).rows[0];
    if (!servico) return { ok: false, motivo: 'indisponivel' };
    const inicio = deData(data, hora);
    const fim = new Date(inicio.getTime() + servico.duracao_minutos * 60_000);
    const candidatos = await client.query(
      `SELECT inicio, fim, pausa_inicio, pausa_fim FROM agendamentos
       WHERE profissional_id = $1 AND status != 'cancelado' AND inicio < $3 AND $2 < fim`,
      [profissionalId, inicio, fim]
    );
    const novo = { inicio, fim, ...pausaDoServico(await configDoServico(client, servicoId), inicio, fim) };
    if (candidatos.rows.some((c) => ocupacoesConflitam(novo, linhaParaOcupacao(c)))) {
      return { ok: false, motivo: 'indisponivel' };
    }
    if (bloqueioNoIntervalo(await bloqueiosDoProfissional(client, profissionalId), inicio, fim)) {
      return { ok: false, motivo: 'indisponivel' };
    }
    // Recurso físico sem vaga (gatilho de 0033): indisponível, sem 500.
    await client.query('SAVEPOINT aloca_recurso');
    let result;
    try {
      result = await client.query(
        `INSERT INTO agendamentos (salao_id, cliente_id, servico_id, profissional_id, inicio, fim, valor, origem)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         RETURNING id`,
        [salaoId, clienteId, servicoId, profissionalId, inicio, fim, servico.valor, origem]
      );
    } catch (e) {
      if (!mensagemRecursoOcupado(e)) throw e;
      await client.query('ROLLBACK TO SAVEPOINT aloca_recurso');
      return { ok: false, motivo: 'indisponivel' };
    }
    const novoId = result.rows[0].id as number;
    // Avisa o profissional depois do commit (a notificação lê o agendamento).
    setImmediate(() => notificarAgendamento(salaoId, novoId, 'novo'));
    return { ok: true, id: novoId, inicio, fim };
  });
