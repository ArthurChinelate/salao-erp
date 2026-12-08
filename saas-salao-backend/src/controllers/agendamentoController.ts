import { Request, Response } from 'express';
import { auditar } from '../auditoria/auditoria';
import { queryWithTenant, withTenantTransaction } from '../config/db';
import { getJanelaDoProfissional } from './horarioProfissionalController';
import { conflitoNaAgenda } from '../agendamento/conflitos';
import { notificarAgendamento } from '../notificacoes/push';
import { configDoServico, linhaParaOcupacao, mensagemRecursoOcupado, ocupacoesConflitam, pausaDoServico, segmentosDoProfissional } from '../agendamento/pausa';
import { apagarComanda, DO_MESMO_ATENDIMENTO_SQL, ErroComanda } from './comandaController';
import { BLOQUEIO_COLUNAS, BloqueioRow, bloqueiosComoIntervalos } from '../agendamento/bloqueios';
import { calcularSlotsVariosProfissionais, montarEtapas } from '../agendamento/variosProfissionais';

// Mirrors pagamentos.forma's CHECK constraint (0001_init.sql).
const FORMAS_SINAL = ['sem_sinal', 'dinheiro', 'cartao', 'pix'];

// Origens staff can pick when booking by hand: 'whatsapp' is a booking the
// client asked for over WhatsApp but the recepção entered (not the bot's
// own 'bot'); 'bot' and 'online' are only ever written by self-service.
const ORIGENS_MANUAIS = ['recepcao', 'whatsapp'];

const GRANULARIDADE_MINUTOS = 15;

// Serviços one atendimento can book at once.
const MAX_SERVICOS_POR_ATENDIMENTO = 10;

const AGENDAMENTO_SELECT = `
  SELECT
    a.id, a.inicio, a.fim, a.valor, a.status, a.origem, a.grupo_id, a.pausa_inicio, a.pausa_fim,
    a.recurso_id, (SELECT r.nome FROM recursos r WHERE r.id = a.recurso_id) AS recurso_nome,
    c.id AS cliente_id, c.nome AS cliente_nome, c.telefone AS cliente_telefone,
    s.id AS servico_id, s.nome_mostra AS servico_nome, s.categoria AS servico_categoria,
    s.sob_consulta AS servico_sob_consulta, s.a_partir_de AS servico_a_partir_de,
    p.id AS profissional_id, u.nome AS profissional_nome, p.cor AS profissional_cor
  FROM agendamentos a
  JOIN clientes c ON c.id = a.cliente_id
  JOIN servicos s ON s.id = a.servico_id
  JOIN profissionais p ON p.id = a.profissional_id
  JOIN usuarios u ON u.id = p.usuario_id
`;

const shapeAgendamento = (row: any) => ({
  id: row.id,
  inicio: row.inicio,
  fim: row.fim,
  valor: row.valor,
  status: row.status,
  origem: row.origem,
  // Set when this agendamento is one serviço of a several-serviço
  // atendimento (the first one's id); null for a single serviço.
  grupoId: row.grupo_id,
  // Pausa (profissional livre no meio) e recurso físico alocado (0033).
  pausaInicio: row.pausa_inicio ?? null,
  pausaFim: row.pausa_fim ?? null,
  recurso: row.recurso_id ? { id: row.recurso_id, nome: row.recurso_nome } : null,
  cliente: { id: row.cliente_id, nome: row.cliente_nome, telefone: row.cliente_telefone },
  servico: {
    id: row.servico_id,
    nome: row.servico_nome,
    categoria: row.servico_categoria,
    sobConsulta: row.servico_sob_consulta,
    aPartirDe: row.servico_a_partir_de,
  },
  profissional: { id: row.profissional_id, nome: row.profissional_nome, cor: row.profissional_cor },
});

// "profissional verá apenas sua agenda" (req. §1) — resolves the
// logged-in user's own profissionais.id, or null if they aren't one.
export const getProfissionalIdDoUsuario = async (tenantId: number, usuarioId: number) => {
  const result = await queryWithTenant(
    tenantId,
    `SELECT id FROM profissionais WHERE usuario_id = $1`,
    [usuarioId]
  );
  return result.rows[0]?.id ?? null;
};

// "Atendimentos p/ você" (req. §2-5's own card, moved here from the
// dashboard — that route is gestor/recepção-only, which made it
// unreachable for a profissional, its actual intended audience).
// Still populates for a gestor/recepção who's also a profissional
// (owner-operator case) since it resolves off profissionais.usuario_id,
// not papel.
export const getResumoHoje = async (req: Request, res: Response) => {
  const profissionalId = await getProfissionalIdDoUsuario(req.user!.tenantId, req.user!.id);
  if (!profissionalId) {
    return res.json(null);
  }

  const inicio = new Date();
  inicio.setHours(0, 0, 0, 0);
  const fim = new Date();
  fim.setHours(23, 59, 59, 999);

  const result = await queryWithTenant(
    req.user!.tenantId,
    `SELECT a.id, a.inicio, c.nome AS cliente_nome, c.atencao_especial, s.nome_mostra AS servico_nome
     FROM agendamentos a
     JOIN clientes c ON c.id = a.cliente_id
     JOIN servicos s ON s.id = a.servico_id
     WHERE a.profissional_id = $1 AND a.inicio BETWEEN $2 AND $3 AND a.status != 'cancelado'
     ORDER BY a.inicio`,
    [profissionalId, inicio, fim]
  );

  res.json({
    total: result.rows.length,
    criticos: result.rows.filter((r) => r.atencao_especial).length,
    clientes: result.rows.map((r) => ({
      agendamentoId: r.id,
      inicio: r.inicio,
      clienteNome: r.cliente_nome,
      critico: r.atencao_especial,
      servicoNome: r.servico_nome,
    })),
  });
};

export const listAgendamentos = async (req: Request, res: Response) => {
  try {
    const { inicio, fim, status } = req.query;
    // 'online' lists what clients booked on the página pública (Atendimentos'
    // "Agendados pelo site"); 'bot', 'whatsapp' and 'recepcao' work the same
    // way, and a comma-separated list matches any of them ("bot,whatsapp").
    const origens =
      typeof req.query.origem === 'string' && req.query.origem.trim()
        ? req.query.origem.split(',').map((o) => o.trim()).filter(Boolean)
        : null;
    const clienteId = req.query.clienteId ? Number(req.query.clienteId) : null;
    let profissionalId = req.query.profissionalId ? Number(req.query.profissionalId) : null;

    if (req.user!.papel === 'profissional') {
      profissionalId = await getProfissionalIdDoUsuario(req.user!.tenantId, req.user!.id);
      if (!profissionalId) {
        return res.json([]);
      }
    }

    const result = await queryWithTenant(
      req.user!.tenantId,
      `${AGENDAMENTO_SELECT}
       WHERE ($1::timestamptz IS NULL OR a.fim >= $1)
         AND ($2::timestamptz IS NULL OR a.inicio <= $2)
         AND ($3::integer IS NULL OR a.profissional_id = $3)
         AND ($4::text IS NULL OR a.status = $4)
         AND ($5::integer IS NULL OR a.cliente_id = $5)
         AND ($6::text[] IS NULL OR a.origem = ANY($6))
       ORDER BY a.inicio`,
      [inicio ?? null, fim ?? null, profissionalId, status ?? null, clienteId, origens]
    );

    res.json(result.rows.map(shapeAgendamento));
  } catch (error) {
    console.error('[ERROR] Falha ao listar agendamentos:', error);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};

export const getAgendamento = async (req: Request, res: Response) => {
  try {
    const result = await queryWithTenant(
      req.user!.tenantId,
      `${AGENDAMENTO_SELECT} WHERE a.id = $1`,
      [req.params.id]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Agendamento não encontrado.' });
    }

    const agendamento = result.rows[0];

    if (req.user!.papel === 'profissional') {
      const profissionalId = await getProfissionalIdDoUsuario(req.user!.tenantId, req.user!.id);
      if (agendamento.profissional_id !== profissionalId) {
        return res.status(403).json({ error: 'Você não tem permissão para ver este agendamento.' });
      }
    }

    const pagamentos = await queryWithTenant(
      req.user!.tenantId,
      `SELECT tipo, forma, valor, status, registrado_em, validado_em
       FROM pagamentos WHERE agendamento_id = $1 ORDER BY registrado_em`,
      [req.params.id]
    );

    res.json({ ...shapeAgendamento(agendamento), pagamentos: pagamentos.rows });
  } catch (error) {
    console.error('[ERROR] Falha ao buscar agendamento:', error);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};

// A serviço's duração as one profissional performs it — their own time
// (servicos_profissionais.duracao_minutos) when set, else the serviço's
// default — plus its valor. $1 = servico_id, $2 = profissional_id. Every
// place that turns a start into a fim goes through this.
export const SERVICO_DO_PROFISSIONAL_SQL = `SELECT COALESCE(sp.duracao_minutos, s.duracao_minutos) AS duracao_minutos, s.valor
  FROM servicos s
  LEFT JOIN servicos_profissionais sp ON sp.servico_id = s.id AND sp.profissional_id = $2
  WHERE s.id = $1`;

// Total duração of one or more serviços done back to back by one
// profissional (each at their own time for it), or null when any of them
// is missing or inactive.
//
// servicoJaAgendadoId = the serviço of the agendamento being remarcado: it
// was already booked, so it still counts after the gestor deactivates or
// removes it from the catálogo (otherwise no day would offer any time).
const duracaoTotal = async (
  tenantId: number,
  servicoIds: number[],
  profissionalId: number,
  servicoJaAgendadoId: number | null = null
) => {
  let total = 0;
  for (const servicoId of servicoIds) {
    const filtro = servicoId === servicoJaAgendadoId ? `AND s.tipo = 'servico'` : `AND s.ativo AND s.tipo = 'servico'`;
    const result = await queryWithTenant(tenantId, `${SERVICO_DO_PROFISSIONAL_SQL} ${filtro}`, [
      servicoId,
      profissionalId,
    ]);
    if (result.rows.length === 0) return null;
    total += result.rows[0].duracao_minutos as number;
  }
  return total;
};

// Slot start candidates ("HH:MM") on a 15-min grid for one profissional on
// one day (YYYY-MM-DD), inside the profissional's working window
// (janelaDoDia: their own hours, else the salão's); a slot is free if
// [start, start+duração) doesn't overlap any non-cancelado agendamento for
// that profissional, nor a horário they closed (bloqueios.ts). null = serviço not found/inactive. Shared by the
// Agenda's disponibilidade endpoint and the WhatsApp bot.
//
// excluirAgendamentoId = the agendamento being remarcado, which frees its
// own current time. Several servicoIds (one atendimento with more than one
// serviço) need room for all of them back to back.
export interface OpcoesSlots {
  excluirAgendamentoId?: number | null;
}

export const calcularSlots = async (
  tenantId: number,
  servicoId: number | number[],
  profissionalId: number,
  data: string,
  { excluirAgendamentoId = null }: OpcoesSlots = {}
) => {
  const [ano, mes, dia] = data.split('-').map(Number);
  const diaBase = new Date(ano, mes - 1, dia);

  // The profissional's own hours, or the salão's when they never set any.
  // Exceção de escala na data (horas extras, 0035) substitui a jornada do dia.
  const excecao = await queryWithTenant(
    tenantId,
    `SELECT inicio, fim FROM excecoes_horario WHERE profissional_id = $1 AND data = $2::date`,
    [profissionalId, data]
  );
  const paraMin = (h: string) => Number(h.slice(0, 2)) * 60 + Number(h.slice(3, 5));
  const { janela, motivo } = excecao.rows[0]
    ? { janela: { inicio: paraMin(excecao.rows[0].inicio), fim: paraMin(excecao.rows[0].fim) }, motivo: null }
    : await getJanelaDoProfissional(tenantId, profissionalId, diaBase.getDay());
  if (!janela) {
    return { slots: [] as string[], motivo };
  }

  // The agendamento being remarcado keeps its own serviço even if that was
  // deactivated after it was booked.
  let servicoJaAgendadoId: number | null = null;
  if (excluirAgendamentoId && Number.isInteger(excluirAgendamentoId)) {
    const agendado = await queryWithTenant(tenantId, `SELECT servico_id FROM agendamentos WHERE id = $1`, [
      excluirAgendamentoId,
    ]);
    servicoJaAgendadoId = agendado.rows[0]?.servico_id ?? null;
  }

  const duracaoMinutos = await duracaoTotal(
    tenantId,
    Array.isArray(servicoId) ? servicoId : [servicoId],
    profissionalId,
    servicoJaAgendadoId
  );
  if (duracaoMinutos === null) {
    return null;
  }

  const inicioDia = new Date(ano, mes - 1, dia, 0, janela.inicio);
  const fimDia = new Date(ano, mes - 1, dia, 0, janela.fim);

  const ocupadosResult = await queryWithTenant(
    tenantId,
    `SELECT inicio, fim, pausa_inicio, pausa_fim FROM agendamentos
     WHERE profissional_id = $1 AND status != 'cancelado' AND inicio < $3 AND $2 < fim
       AND ($4::integer IS NULL OR id != $4)`,
    [profissionalId, inicioDia, fimDia, excluirAgendamentoId]
  );
  // Pausa (0033): o profissional fica livre no meio de um atendimento.
  const ocupados = ocupadosResult.rows.flatMap((r) => segmentosDoProfissional(linhaParaOcupacao(r)));

  // Um serviço só: a pausa dele também libera o profissional, e o recurso
  // físico que ele exige precisa ter alguém livre do tipo no horário todo.
  const servicoUnico = Array.isArray(servicoId) ? (servicoId.length === 1 ? servicoId[0] : null) : servicoId;
  const config = servicoUnico ? await configDoServico(tenantId, servicoUnico) : undefined;
  let recursosDoTipo = 0;
  let usosDoTipo: { inicio: Date; fim: Date }[] = [];
  if (config?.recurso_tipo) {
    const rec = await queryWithTenant(tenantId, `SELECT count(*)::int AS n FROM recursos WHERE tipo = $1 AND ativo`, [
      config.recurso_tipo,
    ]);
    recursosDoTipo = rec.rows[0].n;
    const usos = await queryWithTenant(
      tenantId,
      `SELECT a.inicio, a.fim FROM agendamentos a JOIN recursos r ON r.id = a.recurso_id
       WHERE r.tipo = $1 AND a.status != 'cancelado' AND a.inicio < $3 AND $2 < a.fim
         AND ($4::integer IS NULL OR a.id != $4)`,
      [config.recurso_tipo, inicioDia, fimDia, excluirAgendamentoId]
    );
    usosDoTipo = usos.rows.map((u) => ({ inicio: new Date(u.inicio), fim: new Date(u.fim) }));
  }

  // Horários fechados (recurring on this weekday, or for this date) count as taken.
  const bloqueiosResult = await queryWithTenant(
    tenantId,
    `SELECT ${BLOQUEIO_COLUNAS} FROM bloqueios_profissionais
     WHERE profissional_id = $1 AND (data = $2::date OR (data IS NULL AND dia_semana = $3))`,
    [profissionalId, data, diaBase.getDay()]
  );
  ocupados.push(...bloqueiosComoIntervalos(bloqueiosResult.rows as BloqueioRow[], diaBase));

  const slots: string[] = [];
  for (
    let slotInicio = new Date(inicioDia);
    slotInicio.getTime() + duracaoMinutos * 60_000 <= fimDia.getTime();
    slotInicio = new Date(slotInicio.getTime() + GRANULARIDADE_MINUTOS * 60_000)
  ) {
    const slotFim = new Date(slotInicio.getTime() + duracaoMinutos * 60_000);
    const doSlot = segmentosDoProfissional({ inicio: slotInicio, fim: slotFim, ...pausaDoServico(config, slotInicio, slotFim) });
    const conflita = ocupados.some((o) => doSlot.some((d) => d.inicio < o.fim && o.inicio < d.fim));
    // Recurso: conta quantos do tipo estão em uso em cada instante do slot
    // (os inícios dos usos dentro dele bastam como pontos de checagem).
    const semRecurso =
      !!config?.recurso_tipo &&
      [slotInicio, ...usosDoTipo.map((u) => u.inicio).filter((t) => t > slotInicio && t < slotFim)].some(
        (t) => usosDoTipo.filter((u) => u.inicio <= t && t < u.fim).length >= recursosDoTipo
      );
    if (!conflita && !semRecurso) {
      slots.push(
        `${String(slotInicio.getHours()).padStart(2, '0')}:${String(slotInicio.getMinutes()).padStart(2, '0')}`
      );
    }
  }

  return { slots, motivo: null };
};

// GET /api/agendamentos/disponibilidade?servicoId=&profissionalId=&data=YYYY-MM-DD[&agendamentoId=]
// servicoId may be a comma-separated list (several serviços back to back);
// agendamentoId is the one being remarcado. profissionalId may also be a
// list, one per serviço, when different profissionais do them
// (variosProfissionais.ts); then simultaneo=1 starts them together instead
// of one after the other.
export const getDisponibilidade = async (req: Request, res: Response) => {
  try {
    const { servicoId, profissionalId, data } = req.query;
    if (!servicoId || !profissionalId || !data) {
      return res.status(400).json({ error: 'servicoId, profissionalId e data são obrigatórios.' });
    }
    const servicoIds = String(servicoId).split(',').map(Number);
    if (servicoIds.some((id) => !Number.isInteger(id))) {
      return res.status(400).json({ error: 'servicoId inválido.' });
    }
    const profissionalIds = String(profissionalId).split(',').map(Number);
    if (
      profissionalIds.some((id) => !Number.isInteger(id)) ||
      (profissionalIds.length > 1 && profissionalIds.length !== servicoIds.length)
    ) {
      return res.status(400).json({ error: 'Informe um profissional para cada serviço.' });
    }

    const resultado =
      new Set(profissionalIds).size > 1
        ? await calcularSlotsVariosProfissionais(
            req.user!.tenantId,
            servicoIds.map((id, i) => ({ servicoId: id, profissionalId: profissionalIds[i] })),
            String(data),
            req.query.simultaneo === '1' || req.query.simultaneo === 'true'
          )
        : await calcularSlots(req.user!.tenantId, servicoIds, profissionalIds[0], String(data), {
            excluirAgendamentoId: req.query.agendamentoId ? Number(req.query.agendamentoId) : null,
          });
    if (!resultado) {
      return res.status(404).json({ error: 'Serviço não encontrado.' });
    }
    res.json(resultado.motivo ? resultado : { slots: resultado.slots });
  } catch (error) {
    console.error('[ERROR] Falha ao calcular disponibilidade:', error);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};

// Body: { clienteId, profissionalId, inicio, servicoIds: number[] (or a
// single servicoId), sinalForma?, sinalValor?, origem? }. Several serviços
// make one atendimento: one agendamento each, in the order given, sharing
// grupo_id (the first one's id). The sinal goes on the first.
// profissionalIds (one per serviço, in place of profissionalId) lets
// different profissionais do them; they run one after the other, or with
// simultaneo: true each profissional starts at inicio (variosProfissionais.ts).
export const createAgendamento = async (req: Request, res: Response) => {
  const { clienteId, servicoId, profissionalId, inicio, sinalForma, sinalValor } = req.body;
  const origem = req.body.origem ?? 'recepcao';
  const servicoIds: unknown[] = Array.isArray(req.body.servicoIds) ? req.body.servicoIds : servicoId ? [servicoId] : [];
  const profissionalIds: unknown[] = Array.isArray(req.body.profissionalIds)
    ? req.body.profissionalIds
    : servicoIds.map(() => profissionalId);
  const simultaneo = req.body.simultaneo === true;

  if (!clienteId || servicoIds.length === 0 || profissionalIds.some((p) => !p) || !inicio) {
    return res.status(400).json({ error: 'clienteId, servicoIds, profissionalId e inicio são obrigatórios.' });
  }
  if (servicoIds.length > MAX_SERVICOS_POR_ATENDIMENTO || servicoIds.some((id) => !Number.isInteger(Number(id)))) {
    return res
      .status(400)
      .json({ error: `Escolha de 1 a ${MAX_SERVICOS_POR_ATENDIMENTO} serviços válidos para o atendimento.` });
  }
  if (profissionalIds.length !== servicoIds.length || profissionalIds.some((id) => !Number.isInteger(Number(id)))) {
    return res.status(400).json({ error: 'Informe um profissional para cada serviço.' });
  }
  if (sinalForma !== undefined && !FORMAS_SINAL.includes(sinalForma)) {
    return res.status(400).json({ error: 'sinalForma deve ser sem_sinal, dinheiro, cartao ou pix.' });
  }
  if (!ORIGENS_MANUAIS.includes(origem)) {
    return res.status(400).json({ error: 'origem deve ser recepcao ou whatsapp.' });
  }
  const itens = servicoIds.map((id, i) => ({ servicoId: Number(id), profissionalId: Number(profissionalIds[i]) }));
  const variosProfissionais = new Set(itens.map((i) => i.profissionalId)).size > 1;
  // A profissional books only in their own agenda (see
  // exigirGestaoOuProfissionalQueAgenda), and leaves sinais to the
  // recepção, who checks them (PIX validation).
  const meuProfissionalId: number | undefined = res.locals.meuProfissionalId;
  if (meuProfissionalId !== undefined) {
    if (itens.some((i) => i.profissionalId !== meuProfissionalId)) {
      return res.status(403).json({ error: 'Você só pode criar agendamentos na sua própria agenda.' });
    }
    if (sinalForma !== undefined && sinalForma !== 'sem_sinal') {
      return res.status(403).json({ error: 'O sinal é registrado pela recepção.' });
    }
  }

  try {
    // Each serviço's duração as its own profissional performs it.
    const comDuracao: { servicoId: number; profissionalId: number; duracaoMinutos: number; valor: string }[] = [];
    for (const item of itens) {
      const servicoResult = await queryWithTenant(
        req.user!.tenantId,
        `${SERVICO_DO_PROFISSIONAL_SQL} AND s.ativo AND s.tipo = 'servico'`,
        [item.servicoId, item.profissionalId]
      );
      if (servicoResult.rows.length === 0) {
        return res.status(400).json({ error: 'Serviço inválido.' });
      }
      const { duracao_minutos: duracaoMinutos, valor } = servicoResult.rows[0];

      const capacitadoResult = await queryWithTenant(
        req.user!.tenantId,
        `SELECT s.nome_mostra,
           (SELECT u.nome FROM profissionais p JOIN usuarios u ON u.id = p.usuario_id WHERE p.id = $2) AS profissional_nome
         FROM servicos s
         LEFT JOIN servicos_profissionais sp ON sp.servico_id = s.id AND sp.profissional_id = $2
         WHERE s.id = $1 AND sp.profissional_id IS NULL`,
        [item.servicoId, item.profissionalId]
      );
      if (capacitadoResult.rows.length > 0) {
        const { nome_mostra: servicoNome, profissional_nome: profissionalNome } = capacitadoResult.rows[0];
        return res.status(400).json({
          error: variosProfissionais
            ? `${profissionalNome ?? 'Este profissional'} não atende ${servicoNome}.`
            : servicoIds.length > 1
              ? `Este profissional não atende ${servicoNome}.`
              : 'Este profissional não atende este serviço.',
        });
      }
      comDuracao.push({ ...item, duracaoMinutos, valor });
    }
    // Each serviço's span, end to end (or side by side per profissional).
    const etapas = montarEtapas(comDuracao, new Date(inicio), simultaneo).map((etapa, i) => ({
      ...etapa,
      valor: comDuracao[i].valor,
    }));

    // Agendamentos + sinal commit together: a failed insert must not leave
    // part of the atendimento behind that a retry would then duplicate.
    // No profissional may already be booked during their part (checked
    // under their row lock, taken in id order so two bookings sharing
    // profissionais can't deadlock; it holds until the inserts commit).
    // The cliente may be, with someone else (conflitos.ts).
    const criado = await withTenantTransaction(req.user!.tenantId, async (client) => {
      const porProfissional = [...etapas].sort(
        (x, y) => x.profissionalId - y.profissionalId || x.inicio.getTime() - y.inicio.getTime()
      );
      for (const etapa of porProfissional) {
        const conflito = await conflitoNaAgenda(client, {
          profissionalId: etapa.profissionalId,
          inicio: etapa.inicio,
          fim: etapa.fim,
          servicoId: etapa.servicoId,
        });
        if (conflito) return { conflito };
      }

      const ids: number[] = [];
      for (const etapa of etapas) {
        const result = await client.query(
          `INSERT INTO agendamentos (salao_id, cliente_id, servico_id, profissional_id, inicio, fim, valor, origem, grupo_id)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
           RETURNING id`,
          [
            req.user!.tenantId, clienteId, etapa.servicoId, etapa.profissionalId, etapa.inicio, etapa.fim, etapa.valor,
            origem, ids[0] ?? null,
          ]
        );
        ids.push(result.rows[0].id);
      }
      if (ids.length > 1) {
        await client.query(`UPDATE agendamentos SET grupo_id = $1 WHERE id = $1`, [ids[0]]);
      }
      const id = ids[0];

      if (sinalForma && sinalForma !== 'sem_sinal') {
        await client.query(
          `INSERT INTO pagamentos (salao_id, tipo, agendamento_id, forma, valor, status)
           VALUES ($1, 'sinal', $2, $3, $4, $5)`,
          [req.user!.tenantId, id, sinalForma, sinalValor ?? 0, sinalForma === 'pix' ? 'aguardando_validacao' : 'confirmado']
        );
      }
      return { ids };
    });
    if (criado.conflito) {
      return res.status(409).json({ error: criado.conflito });
    }

    // The first serviço's agendamento, plus every one created (in order).
    const detalhe = await queryWithTenant(
      req.user!.tenantId,
      `${AGENDAMENTO_SELECT} WHERE a.id = ANY($1::int[]) ORDER BY a.inicio, a.id`,
      [criado.ids]
    );
    const agendamentos = detalhe.rows.map(shapeAgendamento);
    for (const id of criado.ids!) notificarAgendamento(req.user!.tenantId, id, 'novo');
    res.status(201).json({ ...agendamentos[0], agendamentos });
  } catch (error) {
    const recurso = mensagemRecursoOcupado(error);
    if (recurso) return res.status(409).json({ error: recurso });
    console.error('[ERROR] Falha ao criar agendamento:', error);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};

export const updateAgendamento = async (req: Request, res: Response) => {
  const { servicoId, profissionalId, inicio, status } = req.body;

  try {
    const atualResult = await queryWithTenant(
      req.user!.tenantId,
      `SELECT servico_id, profissional_id, inicio, fim, status FROM agendamentos WHERE id = $1`,
      [req.params.id]
    );
    if (atualResult.rows.length === 0) {
      return res.status(404).json({ error: 'Agendamento não encontrado.' });
    }
    const atual = atualResult.rows[0];

    const servicoFinalId = servicoId ?? atual.servico_id;
    const profissionalFinalId = profissionalId ?? atual.profissional_id;
    const dataInicio = inicio ? new Date(inicio) : new Date(atual.inicio);

    const servicoResult = await queryWithTenant(
      req.user!.tenantId,
      SERVICO_DO_PROFISSIONAL_SQL,
      [servicoFinalId, profissionalFinalId]
    );
    if (servicoResult.rows.length === 0) {
      return res.status(400).json({ error: 'Serviço inválido.' });
    }
    // A status-only change (e.g. concluído) keeps the booked fim, so a later
    // change to the profissional's time doesn't rewrite past agendamentos.
    const remarcou = servicoId !== undefined || profissionalId !== undefined || inicio !== undefined;
    const dataFim = remarcou
      ? new Date(dataInicio.getTime() + servicoResult.rows[0].duracao_minutos * 60_000)
      : new Date(atual.fim);

    // Same capability rule createAgendamento enforces — only checked when the
    // pairing actually changes, so a plain reschedule of an older booking
    // isn't blocked by a later edit to who performs the serviço.
    const servicoMudou = Number(servicoFinalId) !== atual.servico_id;
    if (servicoMudou || Number(profissionalFinalId) !== atual.profissional_id) {
      const capacitadoResult = await queryWithTenant(
        req.user!.tenantId,
        `SELECT 1 FROM servicos_profissionais WHERE servico_id = $1 AND profissional_id = $2`,
        [servicoFinalId, profissionalFinalId]
      );
      if (capacitadoResult.rows.length === 0) {
        return res.status(400).json({ error: 'Este profissional não atende este serviço.' });
      }
    }

    // Remarcar (or bringing a cancelado back) must not put the profissional
    // in two atendimentos at once; a status-only change to a live one can't
    // create a new overlap, so it isn't checked.
    const reativou = status !== undefined && status !== 'cancelado' && atual.status === 'cancelado';

    // A new serviço brings its own price (it's what the comanda pre-fills
    // from); otherwise keep the current valor.
    const atualizado = await withTenantTransaction(req.user!.tenantId, async (client) => {
      if (remarcou || reativou) {
        const conflito = await conflitoNaAgenda(client, {
          profissionalId: Number(profissionalFinalId),
          inicio: dataInicio,
          fim: dataFim,
          excluirId: Number(req.params.id),
          servicoId: Number(servicoFinalId),
        });
        if (conflito) return { conflito };
      }
      const result = await client.query(
        `UPDATE agendamentos SET
           servico_id = $1, profissional_id = $2, inicio = $3, fim = $4,
           status = COALESCE($5, status),
           valor = COALESCE($7, valor)
         WHERE id = $6
         RETURNING id`,
        [
          servicoFinalId, profissionalFinalId, dataInicio, dataFim, status ?? null, req.params.id,
          servicoMudou ? servicoResult.rows[0].valor : null,
        ]
      );
      return { id: result.rows[0].id as number };
    });
    if (atualizado.conflito) {
      return res.status(409).json({ error: atualizado.conflito });
    }

    const detalhe = await queryWithTenant(req.user!.tenantId, `${AGENDAMENTO_SELECT} WHERE a.id = $1`, [atualizado.id]);
    if (remarcou || status === 'cancelado') {
      notificarAgendamento(req.user!.tenantId, atualizado.id!, status === 'cancelado' ? 'cancelado' : 'remarcado');
    }
    res.json(shapeAgendamento(detalhe.rows[0]));
  } catch (error) {
    const recurso = mensagemRecursoOcupado(error);
    if (recurso) return res.status(409).json({ error: recurso });
    console.error('[ERROR] Falha ao atualizar agendamento:', error);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};

export const cancelAgendamento = async (req: Request, res: Response) => {
  try {
    const result = await queryWithTenant(
      req.user!.tenantId,
      `UPDATE agendamentos SET status = 'cancelado' WHERE id = $1 RETURNING id, cliente_id, profissional_id, inicio, valor`,
      [req.params.id]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Agendamento não encontrado.' });
    }
    notificarAgendamento(req.user!.tenantId, Number(req.params.id), 'cancelado');
    await auditar(null, req, { acao: 'cancelou_agendamento', entidade: 'agendamento', entidadeId: req.params.id, detalhes: result.rows[0] });
    res.status(204).send();
  } catch (error) {
    console.error('[ERROR] Falha ao cancelar agendamento:', error);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};

// Exclui de vez um atendimento concluído (só gestão), para tirar da agenda
// um registro errado ou de teste. Cancelar continua sendo o caminho para os
// outros status — só o concluído não tinha saída. Apaga o atendimento
// inteiro (todos os serviços do grupo, já que dividem uma comanda), a
// comanda fechada dele com o pagamento, as comissões e a baixa de estoque
// (devolvida como ajuste), e os sinais registrados. Assim nada do que ele
// gerou fica no Financeiro ou nos Relatórios sem o atendimento. Uma comissão
// já paga bloqueia, como ao reabrir ou excluir um fechamento.
export const excluirAgendamento = async (req: Request, res: Response) => {
  try {
    const tenantId = req.user!.tenantId;
    await withTenantTransaction(tenantId, async (client) => {
      const agResult = await client.query(`SELECT status FROM agendamentos WHERE id = $1 FOR UPDATE`, [req.params.id]);
      if (agResult.rows.length === 0) {
        throw new ErroComanda(404, 'Agendamento não encontrado.');
      }
      if (agResult.rows[0].status !== 'concluido') {
        throw new ErroComanda(400, 'Só é possível excluir um agendamento concluído. Para os outros, use Cancelar.');
      }

      const idsResult = await client.query(`${DO_MESMO_ATENDIMENTO_SQL('$1')} FOR UPDATE`, [req.params.id]);
      const ids: number[] = idsResult.rows.map((r) => r.id);

      const comandas = await client.query(
        `SELECT id FROM comandas WHERE agendamento_id = ANY($1::int[]) ORDER BY id FOR UPDATE`,
        [ids]
      );
      for (const comanda of comandas.rows) {
        await apagarComanda(client, tenantId, comanda.id, req.user!.id, 'Estorno: atendimento excluído pela gestão');
      }
      await client.query(`DELETE FROM pagamentos WHERE agendamento_id = ANY($1::int[])`, [ids]);
      // Os outros serviços do grupo apontam para o primeiro (grupo_id).
      await client.query(`DELETE FROM agendamentos WHERE id = ANY($1::int[]) AND grupo_id IS NOT NULL`, [ids]);
      await client.query(`DELETE FROM agendamentos WHERE id = ANY($1::int[])`, [ids]);
      await auditar(client, req, {
        acao: 'excluiu_atendimento_concluido',
        entidade: 'agendamento',
        entidadeId: req.params.id,
        detalhes: { agendamentos: ids, comandas: comandas.rows.map((c) => c.id) },
      });
    });
    res.status(204).end();
  } catch (error) {
    if (error instanceof ErroComanda) {
      return res.status(error.httpStatus).json({ error: error.message });
    }
    console.error('[ERROR] Falha ao excluir agendamento:', error);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};
