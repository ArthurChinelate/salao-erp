import { PoolClient } from 'pg';
import { bloqueioNoIntervalo, bloqueiosDoProfissional } from './bloqueios';
import { configDoServico, linhaParaOcupacao, ocupacoesConflitam, pausaDoServico } from './pausa';

// A profissional can't be in two atendimentos at once: a new agendamento
// may not overlap any of their non-cancelado ones. Each existing
// agendamento already holds its real span (fim was computed from the
// profissional's own duração when it was booked), so overlap is just
// [inicio, fim) against [inicio, fim). A cliente, though, may have
// overlapping agendamentos with different profissionais (say, hair and
// nails at once; owner's call, 2026-10-30) — and two with the same one
// are already this rule's overlap, so there's no separate cliente check.

const hhmm = (d: Date) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;

// Locks the profissional's row (as autoatendimento's criarAgendamento
// does) and returns why [inicio, fim) can't be booked with them, or null.
// For the Agenda's create/remarcar; excluirId = the agendamento being moved.
export const conflitoNaAgenda = async (
  client: PoolClient,
  { profissionalId, inicio, fim, excluirId = null, servicoId = null }: {
    profissionalId: number;
    inicio: Date;
    fim: Date;
    excluirId?: number | null;
    // Com o serviço, a pausa dele (0033) libera o profissional no meio.
    servicoId?: number | null;
  }
) => {
  // The lock also serializes with Remover profissional (equipeController):
  // an inactive or removed profissional takes no new agendamentos.
  const profissional = await client.query(`SELECT ativo FROM profissionais WHERE id = $1 FOR UPDATE`, [profissionalId]);
  if (!profissional.rows[0]) return 'Profissional não encontrado.';
  if (!profissional.rows[0].ativo) return 'Este profissional não está mais ativo. Escolha outro profissional.';

  // Candidatos que se sobrepõem no total; a pausa (deles e a do novo) pode
  // liberar o profissional no meio, então a decisão final é por segmento.
  const novo = { inicio, fim, ...(servicoId ? pausaDoServico(await configDoServico(client, servicoId), inicio, fim) : {}) };
  const { rows: candidatos } = await client.query(
    `SELECT a.inicio, a.fim, a.pausa_inicio, a.pausa_fim, u.nome AS profissional
     FROM agendamentos a
     JOIN profissionais p ON p.id = a.profissional_id
     JOIN usuarios u ON u.id = p.usuario_id
     WHERE a.profissional_id = $1 AND a.status != 'cancelado' AND a.inicio < $3 AND $2 < a.fim
       AND ($4::integer IS NULL OR a.id != $4)
     ORDER BY a.inicio`,
    [profissionalId, inicio, fim, excluirId]
  );
  const doProfissional = candidatos.find((c) => ocupacoesConflitam(novo, linhaParaOcupacao(c)));
  if (doProfissional) {
    return (
      `${doProfissional.profissional} já tem um atendimento das ${hhmm(new Date(doProfissional.inicio))} ` +
      `às ${hhmm(new Date(doProfissional.fim))} nesse horário. Escolha outro horário ou profissional.`
    );
  }

  // A horário fechado (lunch, a break) is as unbookable as an atendimento.
  const fechado = bloqueioNoIntervalo(await bloqueiosDoProfissional(client, profissionalId), inicio, fim);
  if (!fechado) return null;
  const {
    rows: [prof],
  } = await client.query(
    `SELECT u.nome FROM profissionais p JOIN usuarios u ON u.id = p.usuario_id WHERE p.id = $1`,
    [profissionalId]
  );
  return (
    `${prof?.nome ?? 'O profissional'} fechou a agenda das ${hhmm(fechado.inicio)} às ${hhmm(fechado.fim)}` +
    `${fechado.motivo ? ` (${fechado.motivo})` : ''}. Escolha outro horário ou profissional.`
  );
};
