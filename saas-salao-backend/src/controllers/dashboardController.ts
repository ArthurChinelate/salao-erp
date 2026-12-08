import { Request, Response } from 'express';
import { queryWithTenant } from '../config/db';
import { listarVencidos, contarMensagensDoMes } from './crmController';

// "Confirmado" + "concluído" count as real revenue; cancelado and
// não_compareceu don't. Used everywhere "receita" is summed below.
const STATUS_COM_RECEITA = ['confirmado', 'concluido'];

const inicioFimDoDia = (offsetDias: number) => {
  const inicio = new Date();
  inicio.setDate(inicio.getDate() + offsetDias);
  inicio.setHours(0, 0, 0, 0);
  const fim = new Date();
  fim.setDate(fim.getDate() + offsetDias);
  fim.setHours(23, 59, 59, 999);
  return { inicio, fim };
};

const getReceitaDoDia = async (tenantId: number, offsetDias: number) => {
  const { inicio, fim } = inicioFimDoDia(offsetDias);
  const result = await queryWithTenant(
    tenantId,
    // Minus the descontos given at fechamento, on the atendimento's booked
    // date (same as Receita's month total).
    `SELECT (SELECT COALESCE(SUM(valor), 0) FROM agendamentos
             WHERE inicio BETWEEN $1 AND $2 AND status = ANY($3))
          - (SELECT COALESCE(SUM(desconto), 0) FROM comandas
             WHERE status = 'fechada' AND agendado_para BETWEEN $1 AND $2) AS receita`,
    [inicio, fim, STATUS_COM_RECEITA]
  );
  return Number(result.rows[0].receita);
};

const getGraficoSemanal = async (tenantId: number) => {
  const dias = await Promise.all(
    Array.from({ length: 7 }, (_, i) => -6 + i).map(async (offset) => {
      const { inicio } = inicioFimDoDia(offset);
      return { data: inicio.toISOString().slice(0, 10), receita: await getReceitaDoDia(tenantId, offset) };
    })
  );
  return dias;
};

const getKpis = async (tenantId: number) => {
  const { inicio, fim } = inicioFimDoDia(0);

  const [agendamentosHoje, pix, fechamentos] = await Promise.all([
    queryWithTenant(
      tenantId,
      `SELECT COUNT(*) FROM agendamentos WHERE inicio BETWEEN $1 AND $2 AND status != 'cancelado'`,
      [inicio, fim]
    ),
    queryWithTenant(
      tenantId,
      `SELECT COUNT(*), MIN(registrado_em) AS mais_antigo FROM pagamentos WHERE status = 'aguardando_validacao'`
    ),
    queryWithTenant(tenantId, `SELECT COUNT(*) FROM comandas WHERE status = 'aberta'`),
  ]);

  return {
    agendamentosHoje: Number(agendamentosHoje.rows[0].count),
    pixParaValidar: {
      quantidade: Number(pix.rows[0].count),
      maisAntigoEm: pix.rows[0].mais_antigo,
    },
    fechamentosPendentes: Number(fechamentos.rows[0].count),
  };
};

const getAtencaoAgora = async (tenantId: number) => {
  const { inicio: inicioHoje, fim: fimHoje } = inicioFimDoDia(0);
  const [reclamacoes, pixMaisAntigo, fechamentosAbertos, comissoes, estoqueBaixo, sobreposicoes, atrasos] = await Promise.all([
    queryWithTenant(
      tenantId,
      `SELECT cv.id, c.nome AS cliente_nome, cv.motivo, cv.ultima_mensagem_em
       FROM conversas cv JOIN clientes c ON c.id = cv.cliente_id
       WHERE cv.natureza = 'reclamacao' AND cv.status != 'resolvido'
       ORDER BY cv.ultima_mensagem_em DESC LIMIT 5`
    ),
    queryWithTenant(
      tenantId,
      `SELECT registrado_em FROM pagamentos WHERE status = 'aguardando_validacao' ORDER BY registrado_em ASC LIMIT 1`
    ),
    queryWithTenant(tenantId, `SELECT COUNT(*) FROM comandas WHERE status = 'aberta'`),
    queryWithTenant(
      tenantId,
      `SELECT p.id, u.nome, SUM(co.valor) AS total
       FROM comissoes co
       JOIN profissionais p ON p.id = co.profissional_id
       JOIN usuarios u ON u.id = p.usuario_id
       WHERE co.status = 'pendente' AND p.removido_em IS NULL
       GROUP BY p.id, u.nome
       ORDER BY total DESC`
    ),
    // req.'s "alertas de estoque mínimo para reposição" (módulo 4).
    queryWithTenant(
      tenantId,
      `SELECT id, nome, unidade, quantidade_atual, quantidade_minima
       FROM produtos
       WHERE ativo = true AND quantidade_atual <= quantidade_minima
       ORDER BY (quantidade_atual - quantidade_minima) ASC LIMIT 5`
    ),
    // req.'s "sobreposição de agenda" (módulo 4). Overlaps are allowed on
    // purpose (create/update only flag them — see 0001_init.sql), so they're
    // detected here: pairs of confirmado agendamentos for the same
    // profissional whose intervals intersect and that haven't ended yet.
    // Past overlaps aren't actionable. COUNT(*) OVER () gives the total
    // before LIMIT so the panel can say "+N".
    queryWithTenant(
      tenantId,
      `SELECT a.id AS a_id, a.inicio AS a_inicio, ca.nome AS a_cliente,
              b.id AS b_id, b.inicio AS b_inicio, cb.nome AS b_cliente,
              u.nome AS profissional_nome, COUNT(*) OVER () AS total
       FROM agendamentos a
       JOIN agendamentos b ON b.profissional_id = a.profissional_id AND b.id > a.id
         AND a.inicio < b.fim AND b.inicio < a.fim
       JOIN clientes ca ON ca.id = a.cliente_id
       JOIN clientes cb ON cb.id = b.cliente_id
       JOIN profissionais p ON p.id = a.profissional_id
       JOIN usuarios u ON u.id = p.usuario_id
       WHERE a.status = 'confirmado' AND b.status = 'confirmado'
         AND a.fim > now() AND b.fim > now()
       ORDER BY LEAST(a.inicio, b.inicio) LIMIT 5`
    ),
    // req.'s "profissional que relatou atraso" (módulo 4). Only today's
    // reports: a delay from yesterday left unresolved isn't "agora".
    // clientesAfetados = that profissional's remaining confirmados today,
    // who recepção may need to warn.
    queryWithTenant(
      tenantId,
      `SELECT al.id, al.mensagem, al.minutos_atraso, al.criado_em, al.profissional_id, u.nome AS profissional_nome,
              (SELECT COUNT(*) FROM agendamentos ag
               WHERE ag.profissional_id = al.profissional_id AND ag.status = 'confirmado'
                 AND ag.fim > now() AND ag.inicio <= $2) AS clientes_afetados
       FROM alertas al
       LEFT JOIN profissionais p ON p.id = al.profissional_id
       LEFT JOIN usuarios u ON u.id = p.usuario_id
       WHERE al.tipo = 'atraso_profissional' AND al.resolvido = false AND al.criado_em >= $1
       ORDER BY al.criado_em DESC`,
      [inicioHoje, fimHoje]
    ),
  ]);

  const totalComissaoPendente = comissoes.rows.reduce((acc, r) => acc + Number(r.total), 0);

  return {
    reclamacoes: reclamacoes.rows.map((r) => ({
      conversaId: r.id,
      clienteNome: r.cliente_nome,
      motivo: r.motivo,
      ultimaMensagemEm: r.ultima_mensagem_em,
    })),
    pixMaisAntigoEm: pixMaisAntigo.rows[0]?.registrado_em ?? null,
    fechamentosPendentes: Number(fechamentosAbertos.rows[0].count),
    comissoesPendentes: {
      total: totalComissaoPendente,
      profissionalComMaiorSaldo: comissoes.rows[0]
        ? { id: comissoes.rows[0].id, nome: comissoes.rows[0].nome, valor: Number(comissoes.rows[0].total) }
        : null,
    },
    produtosEstoqueBaixo: estoqueBaixo.rows.map((r) => ({
      id: r.id,
      nome: r.nome,
      unidade: r.unidade,
      quantidadeAtual: Number(r.quantidade_atual),
      quantidadeMinima: Number(r.quantidade_minima),
    })),
    sobreposicoes: {
      total: Number(sobreposicoes.rows[0]?.total ?? 0),
      itens: sobreposicoes.rows.map((r) => ({
        profissionalNome: r.profissional_nome,
        agendamentos: [
          { id: r.a_id, inicio: r.a_inicio, clienteNome: r.a_cliente },
          { id: r.b_id, inicio: r.b_inicio, clienteNome: r.b_cliente },
        ],
      })),
    },
    atrasosProfissionais: atrasos.rows.map((r) => ({
      alertaId: r.id,
      profissionalId: r.profissional_id,
      profissionalNome: r.profissional_nome,
      minutos: r.minutos_atraso,
      mensagem: r.mensagem,
      criadoEm: r.criado_em,
      clientesAfetados: Number(r.clientes_afetados),
    })),
  };
};

const getEstaSemana = async (tenantId: number) => {
  const { inicio } = inicioFimDoDia(-6);
  const { fim } = inicioFimDoDia(0);

  const [topServicos, topProfissionais] = await Promise.all([
    queryWithTenant(
      tenantId,
      `SELECT s.id, s.nome_mostra AS nome, COUNT(*) AS quantidade, SUM(a.valor) AS receita
       FROM agendamentos a JOIN servicos s ON s.id = a.servico_id
       WHERE a.status = 'concluido' AND a.inicio BETWEEN $1 AND $2
       GROUP BY s.id, s.nome_mostra ORDER BY receita DESC LIMIT 5`,
      [inicio, fim]
    ),
    queryWithTenant(
      tenantId,
      `SELECT p.id, u.nome, p.cor, COUNT(*) AS quantidade, SUM(a.valor) AS receita
       FROM agendamentos a
       JOIN profissionais p ON p.id = a.profissional_id
       JOIN usuarios u ON u.id = p.usuario_id
       WHERE a.status = 'concluido' AND a.inicio BETWEEN $1 AND $2
       GROUP BY p.id, u.nome, p.cor ORDER BY receita DESC LIMIT 5`,
      [inicio, fim]
    ),
  ]);

  return {
    topServicos: topServicos.rows.map((r) => ({
      id: r.id, nome: r.nome, quantidade: Number(r.quantidade), receita: Number(r.receita),
    })),
    topProfissionais: topProfissionais.rows.map((r) => ({
      id: r.id, nome: r.nome, cor: r.cor, quantidade: Number(r.quantidade), receita: Number(r.receita),
    })),
  };
};

const getReengajamento = async (tenantId: number) => {
  const [vencidos, mensagensEnviadasMes] = await Promise.all([
    listarVencidos(tenantId),
    contarMensagensDoMes(tenantId),
  ]);

  return {
    total: vencidos.length,
    porPrioridade: {
      alta: vencidos.filter((v) => v.prioridade === 'alta').length,
      media: vencidos.filter((v) => v.prioridade === 'media').length,
      baixa: vencidos.filter((v) => v.prioridade === 'baixa').length,
    },
    clientes: vencidos.slice(0, 10),
    mensagensEnviadasMes,
  };
};

const getSaudeBot = async (tenantId: number) => {
  const { inicio, fim } = inicioFimDoDia(0);
  const [instancia, criadosPorBot] = await Promise.all([
    queryWithTenant(tenantId, `SELECT telefone, status, atualizado_em FROM whatsapp_instancias LIMIT 1`),
    queryWithTenant(
      tenantId,
      `SELECT COUNT(*) FROM agendamentos WHERE origem = 'bot' AND inicio BETWEEN $1 AND $2`,
      [inicio, fim]
    ),
  ]);

  return {
    conectado: instancia.rows[0]?.status === 'conectado',
    telefone: instancia.rows[0]?.telefone ?? null,
    atualizadoEm: instancia.rows[0]?.atualizado_em ?? null,
    agendamentosCriadosHoje: Number(criadosPorBot.rows[0].count),
  };
};

export const getDashboard = async (req: Request, res: Response) => {
  try {
    const tenantId = req.user!.tenantId;

    const [
      receitaHoje,
      receitaMesmoDiaSemanaPassada,
      graficoSemanal,
      kpis,
      atencaoAgora,
      estaSemana,
      reengajamento,
      saudeBot,
    ] = await Promise.all([
      getReceitaDoDia(tenantId, 0),
      getReceitaDoDia(tenantId, -7),
      getGraficoSemanal(tenantId),
      getKpis(tenantId),
      getAtencaoAgora(tenantId),
      getEstaSemana(tenantId),
      getReengajamento(tenantId),
      getSaudeBot(tenantId),
    ]);

    const crescimentoPercentual =
      receitaMesmoDiaSemanaPassada > 0
        ? ((receitaHoje - receitaMesmoDiaSemanaPassada) / receitaMesmoDiaSemanaPassada) * 100
        : null;

    res.json({
      receitaPrevistaHoje: receitaHoje,
      crescimentoPercentual,
      graficoSemanal,
      kpis,
      atencaoAgora,
      estaSemana,
      reengajamento,
      saudeBot,
    });
  } catch (error) {
    console.error('[ERROR] Falha ao montar dashboard:', error);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};
