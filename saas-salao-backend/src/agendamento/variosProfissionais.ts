import { queryWithTenant } from '../config/db';
import { SERVICO_DO_PROFISSIONAL_SQL } from '../controllers/agendamentoController';
import { getJanelaDoProfissional } from '../controllers/horarioProfissionalController';
import { BLOQUEIO_COLUNAS, BloqueioRow, bloqueiosComoIntervalos } from './bloqueios';

// One atendimento whose serviços are done by more than one profissional
// (owner request, 2026-12-01: "agendar with more than one profissional at
// once for different serviços"). Still one agendamento per serviço sharing
// grupo_id, so the comanda stays one for the cliente; each serviço now
// carries its own profissional.
//
// Timing, from one start:
// - em sequência (default): every serviço after the previous one, in the
//   order picked, whoever does it — the cliente goes from one chair to the
//   next;
// - ao mesmo tempo (simultaneo): each profissional starts at the same time
//   and does their own serviços back to back (cabelo e unhas juntos). The
//   cliente may overlap with different profissionais (conflitos.ts).

const GRANULARIDADE_MINUTOS = 15;

export interface ItemAtendimento {
  servicoId: number;
  profissionalId: number;
  duracaoMinutos: number;
}

export interface EtapaAtendimento extends ItemAtendimento {
  inicio: Date;
  fim: Date;
}

// Each item's [inicio, fim) from the atendimento's start. Pure, shared by
// the slot calculation and createAgendamento so both agree on the spans.
export const montarEtapas = (itens: ItemAtendimento[], inicio: Date, simultaneo: boolean): EtapaAtendimento[] => {
  let cursor = new Date(inicio);
  const cursorPorProfissional = new Map<number, Date>();
  return itens.map((item) => {
    const comeca = simultaneo ? cursorPorProfissional.get(item.profissionalId) ?? new Date(inicio) : cursor;
    const fim = new Date(comeca.getTime() + item.duracaoMinutos * 60_000);
    if (simultaneo) cursorPorProfissional.set(item.profissionalId, fim);
    else cursor = fim;
    return { ...item, inicio: comeca, fim };
  });
};

// Each serviço's duração as its own profissional performs it, or null when
// any serviço is missing or inactive.
export const duracoesDosItens = async (
  tenantId: number,
  itens: { servicoId: number; profissionalId: number }[]
): Promise<ItemAtendimento[] | null> => {
  const resultado: ItemAtendimento[] = [];
  for (const item of itens) {
    const r = await queryWithTenant(tenantId, `${SERVICO_DO_PROFISSIONAL_SQL} AND s.ativo AND s.tipo = 'servico'`, [
      item.servicoId,
      item.profissionalId,
    ]);
    if (r.rows.length === 0) return null;
    resultado.push({ ...item, duracaoMinutos: r.rows[0].duracao_minutos as number });
  }
  return resultado;
};

const nomeDoProfissional = async (tenantId: number, profissionalId: number) => {
  const r = await queryWithTenant(
    tenantId,
    `SELECT u.nome FROM profissionais p JOIN usuarios u ON u.id = p.usuario_id WHERE p.id = $1`,
    [profissionalId]
  );
  return (r.rows[0]?.nome as string | undefined) ?? 'Um dos profissionais';
};

// Slot starts ("HH:MM", 15-min grid) on `data` where every serviço fits:
// each one inside its profissional's working window, clear of their other
// agendamentos and horários fechados — the same rules calcularSlots applies
// to a single profissional. null = a serviço not found/inactive.
export const calcularSlotsVariosProfissionais = async (
  tenantId: number,
  itens: { servicoId: number; profissionalId: number }[],
  data: string,
  simultaneo: boolean
) => {
  const [ano, mes, dia] = data.split('-').map(Number);
  const diaBase = new Date(ano, mes - 1, dia);
  const noDia = (minutos: number) => new Date(ano, mes - 1, dia, 0, minutos);

  const profissionais = [...new Set(itens.map((i) => i.profissionalId))];
  const agenda = new Map<number, { janela: { inicio: Date; fim: Date }; ocupados: { inicio: Date; fim: Date }[] }>();
  for (const profissionalId of profissionais) {
    const { janela, motivo } = await getJanelaDoProfissional(tenantId, profissionalId, diaBase.getDay());
    if (!janela) {
      const nome = await nomeDoProfissional(tenantId, profissionalId);
      return {
        slots: [] as string[],
        motivo: motivo === 'Profissional de folga neste dia.' ? `${nome} está de folga neste dia.` : motivo,
      };
    }
    const inicioDia = noDia(janela.inicio);
    const fimDia = noDia(janela.fim);
    const ocupadosResult = await queryWithTenant(
      tenantId,
      `SELECT inicio, fim FROM agendamentos
       WHERE profissional_id = $1 AND status != 'cancelado' AND inicio < $3 AND $2 < fim`,
      [profissionalId, inicioDia, fimDia]
    );
    const ocupados = ocupadosResult.rows.map((r) => ({ inicio: new Date(r.inicio), fim: new Date(r.fim) }));
    const bloqueiosResult = await queryWithTenant(
      tenantId,
      `SELECT ${BLOQUEIO_COLUNAS} FROM bloqueios_profissionais
       WHERE profissional_id = $1 AND (data = $2::date OR (data IS NULL AND dia_semana = $3))`,
      [profissionalId, data, diaBase.getDay()]
    );
    ocupados.push(...bloqueiosComoIntervalos(bloqueiosResult.rows as BloqueioRow[], diaBase));
    agenda.set(profissionalId, { janela: { inicio: inicioDia, fim: fimDia }, ocupados });
  }

  const comDuracao = await duracoesDosItens(tenantId, itens);
  if (!comDuracao) return null;

  const janelas = [...agenda.values()].map((a) => a.janela);
  const primeiro = Math.min(...janelas.map((j) => j.inicio.getTime()));
  const ultimo = Math.max(...janelas.map((j) => j.fim.getTime()));

  const slots: string[] = [];
  for (let t = primeiro; t < ultimo; t += GRANULARIDADE_MINUTOS * 60_000) {
    const slotInicio = new Date(t);
    const cabe = montarEtapas(comDuracao, slotInicio, simultaneo).every((etapa) => {
      const { janela, ocupados } = agenda.get(etapa.profissionalId)!;
      return (
        etapa.inicio >= janela.inicio &&
        etapa.fim <= janela.fim &&
        !ocupados.some((o) => etapa.inicio < o.fim && o.inicio < etapa.fim)
      );
    });
    if (cabe) {
      slots.push(`${String(slotInicio.getHours()).padStart(2, '0')}:${String(slotInicio.getMinutes()).padStart(2, '0')}`);
    }
  }
  return { slots, motivo: null };
};
