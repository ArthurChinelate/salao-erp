import { Request, Response } from 'express';
import { queryWithTenant } from '../config/db';

// Relatórios (gestor): KPIs de financeiro, atendimentos, profissionais e
// serviços num período [de, ate), com o período anterior de mesma duração
// para comparar, do salão inteiro (GET /) ou de um profissional
// (GET /profissionais/:id). Tudo vem de dados que já existem:
//
// - Financeiro, profissionais e serviços contam o que foi FECHADO: os itens
//   das comandas fechadas, pela data do atendimento (comandas.agendado_para;
//   uma comanda sem agendamento conta pela data em que foi fechada). Bruto =
//   valor dos itens, descontos = comanda_itens.desconto (o do serviço + a
//   parte do desconto da comanda, gravados no fechamento), líquido = o que o
//   cliente pagou. Comissões = as geradas por esses itens. No relatório de um
//   profissional, só os itens dele (uma comanda com serviços de duas pessoas
//   conta para as duas, cada uma com a sua parte).
// - Atendimentos contam a agenda (agendamentos pelo início). Vários serviços
//   num atendimento (mesmo grupo_id) contam como um atendimento só.
//
// O agrupamento por dia/semana/mês usa o fuso do processo (TZ=America/Sao_Paulo
// no Render), o mesmo que o resto do backend usa para "hoje".
const FUSO = Intl.DateTimeFormat().resolvedOptions().timeZone;
const UM_DIA = 24 * 60 * 60 * 1000;
const MAX_DIAS = 731;

// "Data do atendimento" de uma comanda fechada.
const DATA_COMANDA = `COALESCE(co.agendado_para, co.fechada_em)`;
// Um atendimento = um grupo de agendamentos (ou um agendamento sozinho).
const ATENDIMENTO = `COALESCE(a.grupo_id, a.id)`;
// Filtro opcional por profissional; $3 é sempre o profissional (ou null).
const DO_ITEM = `($3::int IS NULL OR ci.profissional_id = $3)`;
const DO_AGENDAMENTO = `($3::int IS NULL OR a.profissional_id = $3)`;

type Prof = number | null;

const ymd = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export type Granularidade = 'dia' | 'semana' | 'mes';

// Até 35 dias, um ponto por dia; até ~6 meses, por semana; acima, por mês.
export function granularidadeDoPeriodo(dias: number): Granularidade {
  if (dias <= 35) return 'dia';
  if (dias <= 186) return 'semana';
  return 'mes';
}

// Buckets (dia, semana começando na segunda ou mês) cobrindo [de, ate), em hora local.
export function bucketsDoPeriodo(de: Date, ate: Date, granularidade: Granularidade): string[] {
  const cursor = new Date(de.getFullYear(), de.getMonth(), de.getDate());
  if (granularidade === 'semana') {
    const diasDesdeSegunda = (cursor.getDay() + 6) % 7;
    cursor.setDate(cursor.getDate() - diasDesdeSegunda);
  }
  if (granularidade === 'mes') cursor.setDate(1);
  const buckets: string[] = [];
  while (cursor < ate) {
    buckets.push(ymd(cursor));
    if (granularidade === 'mes') cursor.setMonth(cursor.getMonth() + 1);
    else cursor.setDate(cursor.getDate() + (granularidade === 'semana' ? 7 : 1));
  }
  return buckets;
}

const num = (v: unknown) => Number(v ?? 0);

interface Periodo {
  de: Date;
  ate: Date;
  anteriorDe: Date;
  granularidade: Granularidade;
}

// Lê e valida ?de=&ate=. Devolve null (e já responde 400) se inválido.
function lerPeriodo(req: Request, res: Response): Periodo | null {
  const de = new Date(String(req.query.de ?? ''));
  const ate = new Date(String(req.query.ate ?? ''));
  if (Number.isNaN(de.getTime()) || Number.isNaN(ate.getTime()) || ate <= de) {
    res.status(400).json({ error: 'Informe um período válido (de < ate).' });
    return null;
  }
  const dias = (ate.getTime() - de.getTime()) / UM_DIA;
  if (dias > MAX_DIAS) {
    res.status(400).json({ error: `O período pode ter no máximo ${MAX_DIAS} dias.` });
    return null;
  }
  return {
    de,
    ate,
    anteriorDe: new Date(de.getTime() - (ate.getTime() - de.getTime())),
    granularidade: granularidadeDoPeriodo(dias),
  };
}

async function resumoFinanceiro(tenantId: number, de: Date, ate: Date, prof: Prof) {
  const { rows } = await queryWithTenant(
    tenantId,
    `WITH itens AS (
       SELECT co.id AS comanda_id, ci.id AS item_id, ci.valor, ci.desconto
       FROM comandas co JOIN comanda_itens ci ON ci.comanda_id = co.id
       WHERE co.status = 'fechada' AND ${DATA_COMANDA} >= $1 AND ${DATA_COMANDA} < $2 AND ${DO_ITEM}
     )
     SELECT COALESCE(SUM(valor), 0) AS bruto,
            COALESCE(SUM(desconto), 0) AS descontos,
            COUNT(DISTINCT comanda_id) AS comandas,
            (SELECT COALESCE(SUM(cm.valor), 0) FROM comissoes cm
              WHERE cm.comanda_item_id IN (SELECT item_id FROM itens)) AS comissoes
     FROM itens`,
    [de, ate, prof]
  );
  const r = rows[0];
  const bruto = num(r.bruto);
  const descontos = num(r.descontos);
  const liquido = bruto - descontos;
  const comandas = num(r.comandas);
  const comissoes = num(r.comissoes);
  return {
    bruto,
    descontos,
    liquido,
    comandas,
    ticketMedio: comandas > 0 ? liquido / comandas : 0,
    comissoes,
    resultado: liquido - comissoes,
  };
}

async function resumoAtendimentos(tenantId: number, de: Date, ate: Date, prof: Prof) {
  const { rows } = await queryWithTenant(
    tenantId,
    // Status de um atendimento com vários serviços: o do primeiro agendamento
    // do grupo (fechar/cancelar mexe no grupo todo).
    `WITH at AS (
       SELECT DISTINCT ON (${ATENDIMENTO}) ${ATENDIMENTO} AS id, a.status, a.cliente_id
       FROM agendamentos a
       WHERE a.inicio >= $1 AND a.inicio < $2 AND ${DO_AGENDAMENTO}
       ORDER BY ${ATENDIMENTO}, a.inicio
     )
     SELECT COUNT(*) AS total,
            COUNT(*) FILTER (WHERE status = 'concluido') AS concluidos,
            COUNT(*) FILTER (WHERE status = 'confirmado') AS confirmados,
            COUNT(*) FILTER (WHERE status = 'cancelado') AS cancelados,
            COUNT(*) FILTER (WHERE status = 'nao_compareceu') AS faltas,
            COUNT(DISTINCT cliente_id) FILTER (WHERE status = 'concluido') AS clientes_atendidos,
            (SELECT COALESCE(SUM(EXTRACT(EPOCH FROM a.fim - a.inicio)), 0) / 3600
               FROM agendamentos a
              WHERE a.inicio >= $1 AND a.inicio < $2 AND a.status = 'concluido' AND ${DO_AGENDAMENTO}) AS horas
     FROM at`,
    [de, ate, prof]
  );
  const r = rows[0];
  const total = num(r.total);
  const concluidos = num(r.concluidos);
  const cancelados = num(r.cancelados);
  const faltas = num(r.faltas);
  return {
    total,
    concluidos,
    confirmados: num(r.confirmados),
    cancelados,
    faltas,
    clientesAtendidos: num(r.clientes_atendidos),
    horasAtendidas: Math.round(num(r.horas) * 10) / 10,
    taxaCancelamento: total > 0 ? cancelados / total : null,
    taxaFalta: concluidos + faltas > 0 ? faltas / (concluidos + faltas) : null,
  };
}

// O que o relatório do salão e o de um profissional têm em comum: resumos
// (atual e anterior), séries, movimento, origem, clientes novos e serviços.
async function montarNucleo(tenantId: number, p: Periodo, prof: Prof) {
  const { de, ate, anteriorDe, granularidade } = p;
  const trunc = { dia: 'day', semana: 'week', mes: 'month' }[granularidade];
  const [
    financeiro,
    financeiroAnterior,
    atendimentos,
    atendimentosAnterior,
    serieFinanceira,
    serieAtendimentos,
    porOrigem,
    porDiaSemana,
    porHora,
    clientesNovos,
    servicos,
  ] = await Promise.all([
    resumoFinanceiro(tenantId, de, ate, prof),
    resumoFinanceiro(tenantId, anteriorDe, de, prof),
    resumoAtendimentos(tenantId, de, ate, prof),
    resumoAtendimentos(tenantId, anteriorDe, de, prof),
    queryWithTenant(
      tenantId,
      `SELECT to_char(date_trunc('${trunc}', ${DATA_COMANDA} AT TIME ZONE $4), 'YYYY-MM-DD') AS bucket,
              SUM(ci.valor - ci.desconto) AS liquido, SUM(ci.desconto) AS descontos,
              COALESCE(SUM((SELECT SUM(cm.valor) FROM comissoes cm WHERE cm.comanda_item_id = ci.id)), 0) AS comissoes
       FROM comandas co JOIN comanda_itens ci ON ci.comanda_id = co.id
       WHERE co.status = 'fechada' AND ${DATA_COMANDA} >= $1 AND ${DATA_COMANDA} < $2 AND ${DO_ITEM}
       GROUP BY 1`,
      [de, ate, prof, FUSO]
    ),
    queryWithTenant(
      tenantId,
      `SELECT bucket, status, COUNT(*) AS quantidade FROM (
         SELECT DISTINCT ON (${ATENDIMENTO})
                to_char(date_trunc('${trunc}', a.inicio AT TIME ZONE $4), 'YYYY-MM-DD') AS bucket, a.status
         FROM agendamentos a
         WHERE a.inicio >= $1 AND a.inicio < $2 AND ${DO_AGENDAMENTO}
         ORDER BY ${ATENDIMENTO}, a.inicio
       ) t GROUP BY bucket, status`,
      [de, ate, prof, FUSO]
    ),
    queryWithTenant(
      tenantId,
      `SELECT origem, COUNT(*) AS quantidade FROM (
         SELECT DISTINCT ON (${ATENDIMENTO}) a.origem
         FROM agendamentos a WHERE a.inicio >= $1 AND a.inicio < $2 AND ${DO_AGENDAMENTO}
         ORDER BY ${ATENDIMENTO}, a.inicio
       ) t GROUP BY origem ORDER BY quantidade DESC`,
      [de, ate, prof]
    ),
    // Movimento (dia da semana, hora): atendimentos que não foram cancelados.
    queryWithTenant(
      tenantId,
      `SELECT EXTRACT(DOW FROM inicio AT TIME ZONE $4)::int AS dia, COUNT(*) AS quantidade FROM (
         SELECT DISTINCT ON (${ATENDIMENTO}) a.inicio
         FROM agendamentos a
         WHERE a.inicio >= $1 AND a.inicio < $2 AND a.status != 'cancelado' AND ${DO_AGENDAMENTO}
         ORDER BY ${ATENDIMENTO}, a.inicio
       ) t GROUP BY 1`,
      [de, ate, prof, FUSO]
    ),
    queryWithTenant(
      tenantId,
      `SELECT EXTRACT(HOUR FROM inicio AT TIME ZONE $4)::int AS hora, COUNT(*) AS quantidade FROM (
         SELECT DISTINCT ON (${ATENDIMENTO}) a.inicio
         FROM agendamentos a
         WHERE a.inicio >= $1 AND a.inicio < $2 AND a.status != 'cancelado' AND ${DO_AGENDAMENTO}
         ORDER BY ${ATENDIMENTO}, a.inicio
       ) t GROUP BY 1`,
      [de, ate, prof, FUSO]
    ),
    // Clientes atendidos no período (pelo profissional, se houver) cujo
    // primeiro atendimento concluído no salão (desde sempre) caiu dentro dele.
    queryWithTenant(
      tenantId,
      `SELECT COUNT(*) AS novos FROM (
         SELECT cliente_id, MIN(inicio) AS primeira
         FROM agendamentos WHERE status = 'concluido' AND inicio < $2
         GROUP BY cliente_id
       ) t
       WHERE primeira >= $1
         AND ($3::int IS NULL OR EXISTS (
           SELECT 1 FROM agendamentos a
           WHERE a.cliente_id = t.cliente_id AND a.profissional_id = $3 AND a.status = 'concluido'
             AND a.inicio >= $1 AND a.inicio < $2))`,
      [de, ate, prof]
    ),
    queryWithTenant(
      tenantId,
      `SELECT s.id, s.nome_mostra AS nome, s.categoria,
              COUNT(*) AS quantidade, SUM(ci.valor) AS bruto, SUM(ci.desconto) AS descontos
       FROM comandas co
       JOIN comanda_itens ci ON ci.comanda_id = co.id
       JOIN servicos s ON s.id = ci.servico_id
       WHERE co.status = 'fechada' AND ${DATA_COMANDA} >= $1 AND ${DATA_COMANDA} < $2 AND ${DO_ITEM}
       GROUP BY s.id, s.nome_mostra, s.categoria
       ORDER BY SUM(ci.valor - ci.desconto) DESC, s.nome_mostra`,
      [de, ate, prof]
    ),
  ]);

  const buckets = bucketsDoPeriodo(de, ate, granularidade);
  const finPorBucket = new Map(serieFinanceira.rows.map((r) => [r.bucket, r]));
  const atPorBucket = new Map<string, Record<string, number>>();
  for (const r of serieAtendimentos.rows) {
    const atual = atPorBucket.get(r.bucket) ?? {};
    atual[r.status] = num(r.quantidade);
    atPorBucket.set(r.bucket, atual);
  }
  const diasSemana = new Map(porDiaSemana.rows.map((r) => [num(r.dia), num(r.quantidade)]));
  const horas = new Map(porHora.rows.map((r) => [num(r.hora), num(r.quantidade)]));
  const horasComMovimento = [...horas.keys()];
  const novos = num(clientesNovos.rows[0].novos);

  return {
    periodo: { de, ate, anteriorDe, granularidade },
    financeiro: {
      resumo: financeiro,
      anterior: financeiroAnterior,
      serie: buckets.map((b) => ({
        bucket: b,
        liquido: num(finPorBucket.get(b)?.liquido),
        descontos: num(finPorBucket.get(b)?.descontos),
        comissoes: num(finPorBucket.get(b)?.comissoes),
      })),
    },
    atendimentos: {
      resumo: {
        ...atendimentos,
        clientesNovos: novos,
        clientesRecorrentes: Math.max(0, atendimentos.clientesAtendidos - novos),
      },
      anterior: atendimentosAnterior,
      serie: buckets.map((b) => {
        const s = atPorBucket.get(b) ?? {};
        return {
          bucket: b,
          concluidos: s.concluido ?? 0,
          confirmados: s.confirmado ?? 0,
          faltas: s.nao_compareceu ?? 0,
          cancelados: s.cancelado ?? 0,
        };
      }),
      porOrigem: porOrigem.rows.map((r) => ({ origem: r.origem, quantidade: num(r.quantidade) })),
      // Segunda a domingo.
      porDiaSemana: [1, 2, 3, 4, 5, 6, 0].map((d) => ({ dia: d, quantidade: diasSemana.get(d) ?? 0 })),
      porHora:
        horasComMovimento.length === 0
          ? []
          : Array.from({ length: Math.max(...horasComMovimento) - Math.min(...horasComMovimento) + 1 }, (_, i) => {
              const hora = Math.min(...horasComMovimento) + i;
              return { hora, quantidade: horas.get(hora) ?? 0 };
            }),
    },
    servicos: servicos.rows.map((r) => {
      const quantidade = num(r.quantidade);
      const liquido = num(r.bruto) - num(r.descontos);
      return {
        id: r.id,
        nome: r.nome,
        categoria: r.categoria ?? null,
        quantidade,
        liquido,
        descontos: num(r.descontos),
        ticketMedio: quantidade > 0 ? liquido / quantidade : 0,
      };
    }),
  };
}

export const getRelatorios = async (req: Request, res: Response) => {
  const p = lerPeriodo(req, res);
  if (!p) return;
  const { de, ate } = p;
  const tenantId = req.user!.tenantId;

  try {
    const [nucleo, formasPagamento, profissionais] = await Promise.all([
      montarNucleo(tenantId, p, null),
      // O que a recepção registrou como recebido (sinais + fechamentos), por
      // forma. Informativo, como todo pagamento do sistema.
      queryWithTenant(
        tenantId,
        `SELECT forma, COUNT(*) AS quantidade, SUM(valor) AS valor
         FROM pagamentos
         WHERE forma != 'sem_sinal' AND valor > 0 AND registrado_em >= $1 AND registrado_em < $2
         GROUP BY forma ORDER BY valor DESC`,
        [de, ate]
      ),
      // Por profissional: os itens fechados (receita, comissões, descontos) e
      // a agenda (atendimentos, faltas, cancelamentos, horas atendidas).
      // Removidos aparecem se tiveram movimento no período.
      queryWithTenant(
        tenantId,
        `WITH itens AS (
           SELECT ci.profissional_id, ci.id, ci.valor, ci.desconto, co.id AS comanda_id
           FROM comandas co JOIN comanda_itens ci ON ci.comanda_id = co.id
           WHERE co.status = 'fechada' AND ${DATA_COMANDA} >= $1 AND ${DATA_COMANDA} < $2
         ), fin AS (
           SELECT i.profissional_id,
                  SUM(i.valor) AS bruto, SUM(i.desconto) AS descontos,
                  COUNT(DISTINCT i.comanda_id) AS comandas,
                  COALESCE(SUM(cm.valor), 0) AS comissoes
           FROM itens i LEFT JOIN comissoes cm ON cm.comanda_item_id = i.id
           GROUP BY i.profissional_id
         ), ag AS (
           SELECT a.profissional_id,
                  COUNT(DISTINCT ${ATENDIMENTO}) FILTER (WHERE a.status = 'concluido') AS concluidos,
                  COUNT(DISTINCT ${ATENDIMENTO}) FILTER (WHERE a.status = 'nao_compareceu') AS faltas,
                  COUNT(DISTINCT ${ATENDIMENTO}) FILTER (WHERE a.status = 'cancelado') AS cancelados,
                  COUNT(DISTINCT ${ATENDIMENTO}) AS total,
                  COALESCE(SUM(EXTRACT(EPOCH FROM a.fim - a.inicio)) FILTER (WHERE a.status = 'concluido'), 0) / 3600 AS horas
           FROM agendamentos a WHERE a.inicio >= $1 AND a.inicio < $2
           GROUP BY a.profissional_id
         )
         SELECT p.id, u.nome, p.cor, p.removido_em IS NOT NULL AS removido,
                COALESCE(fin.bruto, 0) AS bruto, COALESCE(fin.descontos, 0) AS descontos,
                COALESCE(fin.comandas, 0) AS comandas, COALESCE(fin.comissoes, 0) AS comissoes,
                COALESCE(ag.concluidos, 0) AS concluidos, COALESCE(ag.faltas, 0) AS faltas,
                COALESCE(ag.cancelados, 0) AS cancelados, COALESCE(ag.total, 0) AS total,
                COALESCE(ag.horas, 0) AS horas
         FROM profissionais p
         JOIN usuarios u ON u.id = p.usuario_id
         LEFT JOIN fin ON fin.profissional_id = p.id
         LEFT JOIN ag ON ag.profissional_id = p.id
         WHERE (p.ativo AND p.removido_em IS NULL) OR fin.profissional_id IS NOT NULL OR ag.profissional_id IS NOT NULL
         ORDER BY COALESCE(fin.bruto, 0) - COALESCE(fin.descontos, 0) DESC, u.nome`,
        [de, ate]
      ),
    ]);

    res.json({
      ...nucleo,
      financeiro: {
        ...nucleo.financeiro,
        formasPagamento: formasPagamento.rows.map((r) => ({
          forma: r.forma,
          quantidade: num(r.quantidade),
          valor: num(r.valor),
        })),
      },
      profissionais: profissionais.rows.map((r) => {
        const liquido = num(r.bruto) - num(r.descontos);
        const comandas = num(r.comandas);
        const concluidos = num(r.concluidos);
        const faltas = num(r.faltas);
        return {
          id: r.id,
          nome: r.nome,
          cor: r.cor,
          removido: r.removido,
          liquido,
          descontos: num(r.descontos),
          comissoes: num(r.comissoes),
          ticketMedio: comandas > 0 ? liquido / comandas : 0,
          atendimentos: num(r.total),
          concluidos,
          faltas,
          cancelados: num(r.cancelados),
          horasAtendidas: Math.round(num(r.horas) * 10) / 10,
          taxaFalta: concluidos + faltas > 0 ? faltas / (concluidos + faltas) : null,
        };
      }),
    });
  } catch (error) {
    console.error('[ERROR] Falha ao montar relatórios:', error);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};

// Relatório individual de um profissional: os mesmos KPIs, só com os
// serviços e a agenda dele, mais a participação no faturamento do salão, as
// comissões pagas/pendentes do período e as clientes que mais voltaram.
export const getRelatorioProfissional = async (req: Request, res: Response) => {
  const profissionalId = Number(req.params.id);
  if (!Number.isInteger(profissionalId) || profissionalId <= 0) {
    return res.status(404).json({ error: 'Profissional não encontrado.' });
  }
  const p = lerPeriodo(req, res);
  if (!p) return;
  const { de, ate } = p;
  const tenantId = req.user!.tenantId;

  try {
    const prof = await queryWithTenant(
      tenantId,
      `SELECT p.id, u.nome, p.cor, p.comissao_percentual, p.ativo, p.removido_em IS NOT NULL AS removido
       FROM profissionais p JOIN usuarios u ON u.id = p.usuario_id WHERE p.id = $1`,
      [profissionalId]
    );
    if (prof.rows.length === 0) {
      return res.status(404).json({ error: 'Profissional não encontrado.' });
    }

    const [nucleo, salao, comissoes, clientes] = await Promise.all([
      montarNucleo(tenantId, p, profissionalId),
      resumoFinanceiro(tenantId, de, ate, null),
      queryWithTenant(
        tenantId,
        `SELECT COALESCE(SUM(cm.valor) FILTER (WHERE cm.status = 'pago'), 0) AS pagas,
                COALESCE(SUM(cm.valor) FILTER (WHERE cm.status = 'pendente'), 0) AS pendentes
         FROM comandas co
         JOIN comanda_itens ci ON ci.comanda_id = co.id
         JOIN comissoes cm ON cm.comanda_item_id = ci.id
         WHERE co.status = 'fechada' AND ${DATA_COMANDA} >= $1 AND ${DATA_COMANDA} < $2 AND ci.profissional_id = $3`,
        [de, ate, profissionalId]
      ),
      // Clientes que mais vieram com este profissional no período.
      queryWithTenant(
        tenantId,
        `SELECT c.id, c.nome, COUNT(DISTINCT ${ATENDIMENTO}) AS visitas
         FROM agendamentos a JOIN clientes c ON c.id = a.cliente_id
         WHERE a.inicio >= $1 AND a.inicio < $2 AND a.status = 'concluido' AND a.profissional_id = $3
         GROUP BY c.id, c.nome ORDER BY visitas DESC, c.nome LIMIT 10`,
        [de, ate, profissionalId]
      ),
    ]);

    const r = prof.rows[0];
    res.json({
      ...nucleo,
      profissional: {
        id: r.id,
        nome: r.nome,
        cor: r.cor,
        comissaoPercentual: num(r.comissao_percentual),
        ativo: r.ativo,
        removido: r.removido,
      },
      participacaoNoSalao: salao.liquido > 0 ? nucleo.financeiro.resumo.liquido / salao.liquido : null,
      comissoes: { pagas: num(comissoes.rows[0].pagas), pendentes: num(comissoes.rows[0].pendentes) },
      clientesFrequentes: clientes.rows.map((c) => ({ id: c.id, nome: c.nome, visitas: num(c.visitas) })),
    });
  } catch (error) {
    console.error('[ERROR] Falha ao montar relatório do profissional:', error);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};
