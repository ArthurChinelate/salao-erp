import { Request, Response } from 'express';
import { queryWithTenant, withTenantTransaction } from '../config/db';
import { auditar } from '../auditoria/auditoria';
import { custoAntecipacao } from '../financeiro/recebiveis';

// Finanças do ERP: taxas de maquininha, contas a receber (recebíveis de
// cartão/Pix com D+1/D+30 e antecipação), contas a pagar, conciliação,
// fluxo de caixa e DRE gerencial. Tudo por unidade (RLS).

const n = (v: unknown) => Number(v ?? 0);
const c = (v: unknown) => Math.round(Number(v) * 100);
const r2 = (centavos: number) => (centavos / 100).toFixed(2);
const DATA = /^\d{4}-\d{2}-\d{2}$/;

const periodo = (req: Request) => {
  const hoje = new Date();
  const de = typeof req.query.de === 'string' && DATA.test(req.query.de)
    ? req.query.de
    : `${hoje.getFullYear()}-${String(hoje.getMonth() + 1).padStart(2, '0')}-01`;
  const ate = typeof req.query.ate === 'string' && DATA.test(req.query.ate)
    ? req.query.ate
    : `${hoje.getFullYear()}-${String(hoje.getMonth() + 1).padStart(2, '0')}-${String(new Date(hoje.getFullYear(), hoje.getMonth() + 1, 0).getDate()).padStart(2, '0')}`;
  return { de, ate };
};

const erro = (res: Response, e: unknown, msg: string) => {
  console.error(`[ERROR] ${msg}:`, e);
  res.status(500).json({ error: 'Erro interno no servidor.' });
};

// ---------- Taxas de cartão ----------

export const listTaxas = async (req: Request, res: Response) => {
  try {
    const r = await queryWithTenant(req.user!.tenantId, `SELECT * FROM taxas_cartao ORDER BY forma, parcelas_de`);
    res.json(
      r.rows.map((t) => ({
        id: t.id,
        forma: t.forma,
        parcelasDe: t.parcelas_de,
        parcelasAte: t.parcelas_ate,
        taxaPercentual: n(t.taxa_percentual),
        prazoDias: t.prazo_dias,
        taxaAntecipacaoMensal: n(t.taxa_antecipacao_mensal),
      }))
    );
  } catch (e) {
    erro(res, e, 'Falha ao listar taxas');
  }
};

// Substitui a tabela de taxas inteira (o que a maquininha cobra hoje).
export const setTaxas = async (req: Request, res: Response) => {
  const lista = Array.isArray(req.body?.taxas) ? req.body.taxas : null;
  if (!lista) return res.status(400).json({ error: 'Envie { taxas: [...] }.' });
  for (const t of lista) {
    if (!['credito', 'debito', 'pix'].includes(t?.forma)) return res.status(400).json({ error: 'forma deve ser credito, debito ou pix.' });
    const de = Number(t.parcelasDe ?? 1);
    const ate = Number(t.parcelasAte ?? de);
    if (!Number.isInteger(de) || !Number.isInteger(ate) || de < 1 || ate > 12 || de > ate) {
      return res.status(400).json({ error: 'Faixa de parcelas inválida (1 a 12).' });
    }
    if (!(Number(t.taxaPercentual) >= 0 && Number(t.taxaPercentual) <= 100) || !(Number.isInteger(Number(t.prazoDias)) && Number(t.prazoDias) >= 0)) {
      return res.status(400).json({ error: 'Informe taxa (0 a 100%) e prazo em dias.' });
    }
  }
  try {
    await withTenantTransaction(req.user!.tenantId, async (client) => {
      await client.query(`DELETE FROM taxas_cartao`);
      for (const t of lista) {
        await client.query(
          `INSERT INTO taxas_cartao (salao_id, forma, parcelas_de, parcelas_ate, taxa_percentual, prazo_dias, taxa_antecipacao_mensal)
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [req.user!.tenantId, t.forma, Number(t.parcelasDe ?? 1), Number(t.parcelasAte ?? t.parcelasDe ?? 1), Number(t.taxaPercentual),
            Number(t.prazoDias), Number(t.taxaAntecipacaoMensal ?? 0)]
        );
      }
      await auditar(client, req, { acao: 'alterou_taxas_cartao', entidade: 'financeiro', detalhes: { taxas: lista } });
    });
    res.status(204).end();
  } catch (e) {
    erro(res, e, 'Falha ao salvar taxas');
  }
};

// ---------- Regras de comissão ----------

const shapeRegra = (r: any) => ({
  id: r.id,
  profissionalId: r.profissional_id,
  profissionalNome: r.profissional_nome ?? null,
  categoria: r.categoria,
  servicoId: r.servico_id,
  servicoNome: r.servico_nome ?? null,
  percentual: n(r.percentual),
  descontarTaxaCartao: r.descontar_taxa_cartao,
  descontarInsumos: r.descontar_insumos,
});

export const listRegrasComissao = async (req: Request, res: Response) => {
  try {
    const r = await queryWithTenant(
      req.user!.tenantId,
      `SELECT rc.*, u.nome AS profissional_nome, s.nome_mostra AS servico_nome
       FROM regras_comissao rc
       LEFT JOIN profissionais p ON p.id = rc.profissional_id LEFT JOIN usuarios u ON u.id = p.usuario_id
       LEFT JOIN servicos s ON s.id = rc.servico_id
       WHERE rc.ativo ORDER BY rc.servico_id NULLS LAST, rc.categoria NULLS LAST, rc.profissional_id NULLS LAST`
    );
    res.json(r.rows.map(shapeRegra));
  } catch (e) {
    erro(res, e, 'Falha ao listar regras de comissão');
  }
};

export const createRegraComissao = async (req: Request, res: Response) => {
  const { profissionalId, categoria, servicoId, percentual, descontarTaxaCartao, descontarInsumos } = req.body ?? {};
  if (!(Number(percentual) >= 0 && Number(percentual) <= 100)) {
    return res.status(400).json({ error: 'percentual deve ser de 0 a 100.' });
  }
  if (servicoId && categoria) return res.status(400).json({ error: 'Escolha serviço OU categoria, não os dois.' });
  try {
    const r = await withTenantTransaction(req.user!.tenantId, async (client) => {
      // Mesma combinação ativa é substituída (a anterior fica inativa no histórico).
      await client.query(
        `UPDATE regras_comissao SET ativo = false
         WHERE ativo AND COALESCE(profissional_id, 0) = COALESCE($1::int, 0) AND COALESCE(categoria, '') = COALESCE($2::text, '')
           AND COALESCE(servico_id, 0) = COALESCE($3::int, 0)`,
        [profissionalId ?? null, categoria ?? null, servicoId ?? null]
      );
      const ins = await client.query(
        `INSERT INTO regras_comissao (salao_id, profissional_id, categoria, servico_id, percentual, descontar_taxa_cartao, descontar_insumos)
         VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
        [req.user!.tenantId, profissionalId ?? null, categoria ?? null, servicoId ?? null, Number(percentual),
          descontarTaxaCartao === true, descontarInsumos === true]
      );
      await auditar(client, req, { acao: 'criou_regra_comissao', entidade: 'regra_comissao', entidadeId: ins.rows[0].id, detalhes: req.body });
      return ins.rows[0];
    });
    res.status(201).json(shapeRegra(r));
  } catch (e: any) {
    if (e?.code === '23503') return res.status(400).json({ error: 'Profissional ou serviço inválido.' });
    erro(res, e, 'Falha ao criar regra de comissão');
  }
};

export const deleteRegraComissao = async (req: Request, res: Response) => {
  try {
    const r = await queryWithTenant(req.user!.tenantId, `UPDATE regras_comissao SET ativo = false WHERE id = $1 AND ativo RETURNING id`, [req.params.id]);
    if (!r.rows[0]) return res.status(404).json({ error: 'Regra não encontrada.' });
    await auditar(null, req, { acao: 'desativou_regra_comissao', entidade: 'regra_comissao', entidadeId: req.params.id });
    res.status(204).end();
  } catch (e) {
    erro(res, e, 'Falha ao remover regra de comissão');
  }
};

// ---------- Contas a receber (recebíveis) ----------

const shapeReceber = (r: any) => ({
  id: r.id,
  descricao: r.descricao,
  origem: r.origem,
  pagamentoId: r.pagamento_id,
  parcela: r.parcela,
  clienteId: r.cliente_id,
  valorBruto: n(r.valor_bruto),
  taxa: n(r.taxa),
  valorLiquido: n(r.valor_liquido),
  vencimento: r.vencimento,
  status: r.status,
  recebidoEm: r.recebido_em,
  valorRecebido: r.valor_recebido === null ? null : n(r.valor_recebido),
  diferenca: r.valor_recebido === null ? null : n(r.valor_recebido) - n(r.valor_liquido),
});

export const listContasReceber = async (req: Request, res: Response) => {
  const { de, ate } = periodo(req);
  const status = typeof req.query.status === 'string' ? req.query.status : null;
  try {
    const r = await queryWithTenant(
      req.user!.tenantId,
      `SELECT * FROM contas_receber WHERE vencimento BETWEEN $1 AND $2 AND ($3::text IS NULL OR status = $3)
       ORDER BY vencimento, id`,
      [de, ate, status]
    );
    const lista = r.rows.map(shapeReceber);
    res.json({
      de,
      ate,
      itens: lista,
      totais: {
        aberto: lista.filter((x) => x.status === 'aberto').reduce((t, x) => t + x.valorLiquido, 0),
        recebido: lista.filter((x) => x.status !== 'aberto' && x.status !== 'cancelado').reduce((t, x) => t + (x.valorRecebido ?? 0), 0),
        taxas: lista.reduce((t, x) => t + x.taxa, 0),
      },
    });
  } catch (e) {
    erro(res, e, 'Falha ao listar contas a receber');
  }
};

export const createContaReceber = async (req: Request, res: Response) => {
  const { descricao, valor, vencimento, clienteId } = req.body ?? {};
  if (!descricao || !(Number(valor) > 0) || !DATA.test(String(vencimento))) {
    return res.status(400).json({ error: 'Informe descrição, valor e vencimento (YYYY-MM-DD).' });
  }
  try {
    const r = await queryWithTenant(
      req.user!.tenantId,
      `INSERT INTO contas_receber (salao_id, descricao, cliente_id, valor_bruto, valor_liquido, vencimento)
       VALUES ($1, $2, $3, $4, $4, $5) RETURNING *`,
      [req.user!.tenantId, descricao, clienteId ?? null, Number(valor), vencimento]
    );
    res.status(201).json(shapeReceber(r.rows[0]));
  } catch (e) {
    erro(res, e, 'Falha ao criar conta a receber');
  }
};

// Conciliação: registra o que caiu de fato na conta (pode diferir do
// previsto — a diferença fica visível no extrato).
export const receberConta = async (req: Request, res: Response) => {
  const data = req.body?.data ?? new Date().toISOString().slice(0, 10);
  if (!DATA.test(String(data))) return res.status(400).json({ error: 'data deve ser YYYY-MM-DD.' });
  try {
    const conta = await withTenantTransaction(req.user!.tenantId, async (client) => {
      const r = await client.query(
        `UPDATE contas_receber SET status = 'recebido', recebido_em = $2,
           valor_recebido = COALESCE($3::numeric, valor_liquido)
         WHERE id = $1 AND status = 'aberto' RETURNING *`,
        [req.params.id, data, req.body?.valorRecebido ?? null]
      );
      if (!r.rows[0]) return null;
      // Conciliar o Pix no Financeiro também confere o pagamento dele na
      // central de conferência (e vice-versa em validarPagamento).
      if (r.rows[0].origem === 'pix' && r.rows[0].pagamento_id) {
        await client.query(
          `UPDATE pagamentos SET status = 'confirmado', validado_em = now() WHERE id = $1 AND status = 'aguardando_validacao'`,
          [r.rows[0].pagamento_id]
        );
      }
      await auditar(client, req, { acao: 'conciliou_recebivel', entidade: 'conta_receber', entidadeId: req.params.id, detalhes: { data, valorRecebido: r.rows[0].valor_recebido } });
      return r.rows[0];
    });
    if (!conta) return res.status(404).json({ error: 'Conta não encontrada ou já baixada.' });
    res.json(shapeReceber(conta));
  } catch (e) {
    erro(res, e, 'Falha ao baixar conta a receber');
  }
};

// Antecipação: recebe hoje, pagando a taxa mensal pro rata dos dias que
// faltavam (taxa da forma de pagamento cadastrada nas taxas de cartão).
export const anteciparConta = async (req: Request, res: Response) => {
  const simular = req.query.simular === '1';
  try {
    const out = await withTenantTransaction(req.user!.tenantId, async (client) => {
      const { rows: [cr] } = await client.query(
        `SELECT cr.*, p.forma, p.parcelas FROM contas_receber cr LEFT JOIN pagamentos p ON p.id = cr.pagamento_id
         WHERE cr.id = $1 FOR UPDATE OF cr`,
        [req.params.id]
      );
      if (!cr || cr.status !== 'aberto') return { status: 404 as const };
      const hoje = new Date();
      const hojeD = new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate());
      const dias = Math.max(0, Math.round((new Date(cr.vencimento).getTime() - hojeD.getTime()) / 86_400_000));
      const forma = cr.forma === 'cartao' ? 'credito' : cr.forma;
      const { rows: [taxa] } = await client.query(
        `SELECT taxa_antecipacao_mensal FROM taxas_cartao WHERE forma = $1 AND $2 BETWEEN parcelas_de AND parcelas_ate LIMIT 1`,
        [forma, cr.parcelas ?? 1]
      );
      const custo = custoAntecipacao(c(cr.valor_liquido), n(taxa?.taxa_antecipacao_mensal), dias);
      const valor = c(cr.valor_liquido) - custo;
      if (!simular) {
        await client.query(
          `UPDATE contas_receber SET status = 'antecipado', recebido_em = $2, valor_recebido = $3 WHERE id = $1`,
          [cr.id, hojeD, r2(valor)]
        );
        await auditar(client, req, { acao: 'antecipou_recebivel', entidade: 'conta_receber', entidadeId: cr.id, detalhes: { dias, custo: custo / 100 } });
      }
      return { status: 200 as const, body: { dias, custo: custo / 100, valorAntecipado: valor / 100 } };
    });
    if (out.status === 404) return res.status(404).json({ error: 'Recebível não encontrado ou já baixado.' });
    res.json(out.body);
  } catch (e) {
    erro(res, e, 'Falha ao antecipar recebível');
  }
};

// ---------- Contas a pagar ----------

const CATEGORIAS_DESPESA = ['compra_estoque', 'despesa_operacional', 'aluguel', 'pessoal', 'impostos', 'marketing', 'financeira', 'outros'];
const shapePagar = (r: any) => ({
  id: r.id,
  descricao: r.descricao,
  categoria: r.categoria,
  fornecedorId: r.fornecedor_id,
  fornecedorNome: r.fornecedor_nome ?? null,
  notaEntradaId: r.nota_entrada_id,
  valor: n(r.valor),
  vencimento: r.vencimento,
  status: r.status,
  pagoEm: r.pago_em,
});

export const listContasPagar = async (req: Request, res: Response) => {
  const { de, ate } = periodo(req);
  const status = typeof req.query.status === 'string' ? req.query.status : null;
  try {
    const r = await queryWithTenant(
      req.user!.tenantId,
      `SELECT cp.*, f.nome AS fornecedor_nome FROM contas_pagar cp LEFT JOIN fornecedores f ON f.id = cp.fornecedor_id
       WHERE cp.vencimento BETWEEN $1 AND $2 AND ($3::text IS NULL OR cp.status = $3) ORDER BY cp.vencimento, cp.id`,
      [de, ate, status]
    );
    const itens = r.rows.map(shapePagar);
    res.json({
      de,
      ate,
      itens,
      totais: {
        aberto: itens.filter((x) => x.status === 'aberto').reduce((t, x) => t + x.valor, 0),
        pago: itens.filter((x) => x.status === 'pago').reduce((t, x) => t + x.valor, 0),
      },
    });
  } catch (e) {
    erro(res, e, 'Falha ao listar contas a pagar');
  }
};

export const createContaPagar = async (req: Request, res: Response) => {
  const { descricao, valor, vencimento, categoria, fornecedorId } = req.body ?? {};
  if (!descricao || !(Number(valor) > 0) || !DATA.test(String(vencimento))) {
    return res.status(400).json({ error: 'Informe descrição, valor e vencimento (YYYY-MM-DD).' });
  }
  if (categoria !== undefined && !CATEGORIAS_DESPESA.includes(categoria)) {
    return res.status(400).json({ error: `categoria deve ser ${CATEGORIAS_DESPESA.join(', ')}.` });
  }
  try {
    const r = await queryWithTenant(
      req.user!.tenantId,
      `INSERT INTO contas_pagar (salao_id, descricao, categoria, fornecedor_id, valor, vencimento)
       VALUES ($1, $2, COALESCE($3, 'despesa_operacional'), $4, $5, $6) RETURNING *`,
      [req.user!.tenantId, descricao, categoria ?? null, fornecedorId ?? null, Number(valor), vencimento]
    );
    res.status(201).json(shapePagar(r.rows[0]));
  } catch (e) {
    erro(res, e, 'Falha ao criar conta a pagar');
  }
};

export const pagarConta = async (req: Request, res: Response) => {
  const data = req.body?.data ?? new Date().toISOString().slice(0, 10);
  if (!DATA.test(String(data))) return res.status(400).json({ error: 'data deve ser YYYY-MM-DD.' });
  try {
    const r = await queryWithTenant(
      req.user!.tenantId,
      `UPDATE contas_pagar SET status = 'pago', pago_em = $2 WHERE id = $1 AND status = 'aberto' RETURNING *`,
      [req.params.id, data]
    );
    if (!r.rows[0]) return res.status(404).json({ error: 'Conta não encontrada ou já paga.' });
    await auditar(null, req, { acao: 'pagou_conta', entidade: 'conta_pagar', entidadeId: req.params.id, detalhes: { valor: n(r.rows[0].valor), data } });
    res.json(shapePagar(r.rows[0]));
  } catch (e) {
    erro(res, e, 'Falha ao pagar conta');
  }
};

export const cancelarContaPagar = async (req: Request, res: Response) => {
  try {
    const r = await queryWithTenant(
      req.user!.tenantId,
      `UPDATE contas_pagar SET status = 'cancelado' WHERE id = $1 AND status = 'aberto' RETURNING *`,
      [req.params.id]
    );
    if (!r.rows[0]) return res.status(404).json({ error: 'Conta não encontrada ou já paga.' });
    await auditar(null, req, { acao: 'cancelou_conta_pagar', entidade: 'conta_pagar', entidadeId: req.params.id, detalhes: shapePagar(r.rows[0]) });
    res.json(shapePagar(r.rows[0]));
  } catch (e) {
    erro(res, e, 'Falha ao cancelar conta');
  }
};

// ---------- Fluxo de caixa ----------
// Regime de caixa, por dia: entradas realizadas (dinheiro na hora; Pix e
// cartão quando o recebível é baixado/antecipado) e saídas realizadas
// (contas pagas, comissões e gorjetas repassadas); previstas = recebíveis e
// contas em aberto pelo vencimento.
export const getFluxoCaixa = async (req: Request, res: Response) => {
  const { de, ate } = periodo(req);
  try {
    const r = await queryWithTenant(
      req.user!.tenantId,
      `WITH dias AS (SELECT d::date AS dia FROM generate_series($1::date, $2::date, interval '1 day') d),
       ent_real AS (
         SELECT registrado_em::date AS dia, SUM(valor) AS v FROM pagamentos
         WHERE forma = 'dinheiro' AND registrado_em::date BETWEEN $1 AND $2 GROUP BY 1
         UNION ALL
         SELECT recebido_em, SUM(valor_recebido) FROM contas_receber
         WHERE status IN ('recebido', 'antecipado') AND recebido_em BETWEEN $1 AND $2 GROUP BY 1),
       ent_prev AS (
         SELECT vencimento AS dia, SUM(valor_liquido) AS v FROM contas_receber
         WHERE status = 'aberto' AND vencimento BETWEEN $1 AND $2 GROUP BY 1),
       sai_real AS (
         SELECT pago_em AS dia, SUM(valor) AS v FROM contas_pagar WHERE status = 'pago' AND pago_em BETWEEN $1 AND $2 GROUP BY 1
         UNION ALL
         SELECT pago_em::date, SUM(valor) FROM comissoes WHERE status = 'pago' AND pago_em::date BETWEEN $1 AND $2 GROUP BY 1
         UNION ALL
         SELECT pago_em::date, SUM(valor) FROM gorjetas WHERE status = 'pago' AND pago_em::date BETWEEN $1 AND $2 GROUP BY 1),
       sai_prev AS (
         SELECT vencimento AS dia, SUM(valor) AS v FROM contas_pagar WHERE status = 'aberto' AND vencimento BETWEEN $1 AND $2 GROUP BY 1)
       SELECT d.dia,
         COALESCE((SELECT SUM(v) FROM ent_real e WHERE e.dia = d.dia), 0) AS entradas,
         COALESCE((SELECT SUM(v) FROM ent_prev e WHERE e.dia = d.dia), 0) AS entradas_previstas,
         COALESCE((SELECT SUM(v) FROM sai_real s WHERE s.dia = d.dia), 0) AS saidas,
         COALESCE((SELECT SUM(v) FROM sai_prev s WHERE s.dia = d.dia), 0) AS saidas_previstas
       FROM dias d ORDER BY d.dia`,
      [de, ate]
    );
    let saldo = 0;
    let saldoProjetado = 0;
    const dias = r.rows.map((x) => {
      const ent = c(x.entradas);
      const sai = c(x.saidas);
      const entP = c(x.entradas_previstas);
      const saiP = c(x.saidas_previstas);
      saldo += ent - sai;
      saldoProjetado += ent - sai + entP - saiP;
      return {
        dia: x.dia,
        entradas: ent / 100,
        saidas: sai / 100,
        entradasPrevistas: entP / 100,
        saidasPrevistas: saiP / 100,
        saldoAcumulado: saldo / 100,
        saldoProjetado: saldoProjetado / 100,
      };
    });
    const soma = (k: keyof (typeof dias)[number]) => dias.reduce((t, d) => t + Number(d[k]), 0);
    res.json({
      de,
      ate,
      dias,
      totais: {
        entradas: soma('entradas'),
        saidas: soma('saidas'),
        entradasPrevistas: soma('entradasPrevistas'),
        saidasPrevistas: soma('saidasPrevistas'),
        saldo: saldo / 100,
        saldoProjetado: saldoProjetado / 100,
      },
    });
  } catch (e) {
    erro(res, e, 'Falha ao montar fluxo de caixa');
  }
};

// ---------- DRE gerencial ----------
// Regime de competência (data do atendimento). Cota-parte dos parceiros
// (Lei 13.352/2016) separada das comissões de quem não é parceiro;
// gorjetas ficam fora (passam direto ao profissional).
export const getDre = async (req: Request, res: Response) => {
  const { de, ate } = periodo(req);
  try {
    const { rows: [x] } = await queryWithTenant(
      req.user!.tenantId,
      `WITH co AS (
         SELECT id FROM comandas WHERE status = 'fechada'
           AND COALESCE(agendado_para, fechada_em)::date BETWEEN $1 AND $2)
       SELECT
         (SELECT COALESCE(SUM(ci.valor), 0) FROM comanda_itens ci WHERE ci.comanda_id IN (SELECT id FROM co)) AS receita_servicos,
         (SELECT COALESCE(SUM(round(cp.quantidade * cp.valor_unitario, 2)), 0) FROM comanda_produtos cp WHERE cp.comanda_id IN (SELECT id FROM co)) AS receita_produtos,
         (SELECT COALESCE(SUM(ci.desconto), 0) FROM comanda_itens ci WHERE ci.comanda_id IN (SELECT id FROM co)) AS descontos,
         (SELECT COALESCE(SUM(cr.taxa), 0) FROM contas_receber cr JOIN pagamentos p ON p.id = cr.pagamento_id WHERE p.comanda_id IN (SELECT id FROM co)) AS taxas_cartao,
         (SELECT COALESCE(SUM(cm.valor), 0) FROM comissoes cm JOIN profissionais pr ON pr.id = cm.profissional_id
            LEFT JOIN comanda_itens ci ON ci.id = cm.comanda_item_id LEFT JOIN comanda_produtos cp ON cp.id = cm.comanda_produto_id
            WHERE COALESCE(ci.comanda_id, cp.comanda_id) IN (SELECT id FROM co) AND pr.parceiro_cnpj IS NOT NULL) AS cota_parceiros,
         (SELECT COALESCE(SUM(cm.valor), 0) FROM comissoes cm JOIN profissionais pr ON pr.id = cm.profissional_id
            LEFT JOIN comanda_itens ci ON ci.id = cm.comanda_item_id LEFT JOIN comanda_produtos cp ON cp.id = cm.comanda_produto_id
            WHERE COALESCE(ci.comanda_id, cp.comanda_id) IN (SELECT id FROM co) AND pr.parceiro_cnpj IS NULL) AS comissoes,
         (SELECT COALESCE(SUM(cip.quantidade_consumida * p.custo_unitario), 0) FROM comanda_item_produtos cip
            JOIN comanda_itens ci ON ci.id = cip.comanda_item_id JOIN produtos p ON p.id = cip.produto_id
            WHERE ci.comanda_id IN (SELECT id FROM co)) AS custo_insumos,
         (SELECT COALESCE(SUM(cp.quantidade * p.custo_unitario), 0) FROM comanda_produtos cp JOIN produtos p ON p.id = cp.produto_id
            WHERE cp.comanda_id IN (SELECT id FROM co)) AS cmv_produtos,
         (SELECT COALESCE(json_object_agg(categoria, total), '{}'::json) FROM (
            SELECT categoria, SUM(valor) AS total FROM contas_pagar
            WHERE status <> 'cancelado' AND categoria <> 'compra_estoque' AND vencimento BETWEEN $1 AND $2 GROUP BY categoria) d) AS despesas`,
      [de, ate]
    );
    const receitaBruta = n(x.receita_servicos) + n(x.receita_produtos);
    const deducoes = n(x.descontos);
    const receitaLiquida = receitaBruta - deducoes;
    const custosVariaveis = n(x.taxas_cartao) + n(x.cota_parceiros) + n(x.comissoes) + n(x.custo_insumos) + n(x.cmv_produtos);
    const margem = receitaLiquida - custosVariaveis;
    const despesas = Object.fromEntries(Object.entries(x.despesas ?? {}).map(([k, v]) => [k, n(v)]));
    const totalDespesas = Object.values(despesas).reduce((t, v) => t + Number(v), 0);
    const arred = (v: number) => Math.round(v * 100) / 100;
    res.json({
      de,
      ate,
      regime: 'competencia',
      linhas: {
        receitaServicos: arred(n(x.receita_servicos)),
        receitaProdutos: arred(n(x.receita_produtos)),
        receitaBruta: arred(receitaBruta),
        descontos: arred(-deducoes),
        receitaLiquida: arred(receitaLiquida),
        taxasCartao: arred(-n(x.taxas_cartao)),
        cotaParteParceiros: arred(-n(x.cota_parceiros)),
        comissoes: arred(-n(x.comissoes)),
        custoInsumos: arred(-n(x.custo_insumos)),
        cmvProdutos: arred(-n(x.cmv_produtos)),
        margemContribuicao: arred(margem),
        despesas: Object.fromEntries(Object.entries(despesas).map(([k, v]) => [k, arred(-Number(v))])),
        totalDespesas: arred(-totalDespesas),
        resultadoOperacional: arred(margem - totalDespesas),
      },
    });
  } catch (e) {
    erro(res, e, 'Falha ao montar DRE');
  }
};

// ---------- Split e fidelidade (configuração) ----------

export const getConfigFinanceira = async (req: Request, res: Response) => {
  try {
    const { rows: [s] } = await queryWithTenant(
      req.user!.tenantId,
      `SELECT cashback_percentual, cashback_validade_dias, split_ativo, split_gateway FROM saloes WHERE id = $1`,
      [req.user!.tenantId]
    );
    res.json({
      cashbackPercentual: n(s.cashback_percentual),
      cashbackValidadeDias: s.cashback_validade_dias,
      splitAtivo: s.split_ativo,
      splitGateway: s.split_gateway,
    });
  } catch (e) {
    erro(res, e, 'Falha ao ler configuração financeira');
  }
};

export const setConfigFinanceira = async (req: Request, res: Response) => {
  const { cashbackPercentual, cashbackValidadeDias, splitAtivo, splitGateway } = req.body ?? {};
  if (cashbackPercentual !== undefined && !(Number(cashbackPercentual) >= 0 && Number(cashbackPercentual) <= 100)) {
    return res.status(400).json({ error: 'cashbackPercentual deve ser de 0 a 100.' });
  }
  if (cashbackValidadeDias !== undefined && !(Number.isInteger(Number(cashbackValidadeDias)) && Number(cashbackValidadeDias) > 0)) {
    return res.status(400).json({ error: 'cashbackValidadeDias deve ser um inteiro positivo.' });
  }
  if (splitGateway !== undefined && splitGateway !== 'simulado') {
    return res.status(400).json({ error: 'Gateway de split disponível: simulado (sandbox).' });
  }
  try {
    await queryWithTenant(
      req.user!.tenantId,
      `UPDATE saloes SET cashback_percentual = COALESCE($2, cashback_percentual),
         cashback_validade_dias = COALESCE($3, cashback_validade_dias),
         split_ativo = COALESCE($4, split_ativo), split_gateway = COALESCE($5, split_gateway)
       WHERE id = $1`,
      [req.user!.tenantId, cashbackPercentual ?? null, cashbackValidadeDias ?? null,
        typeof splitAtivo === 'boolean' ? splitAtivo : null, splitGateway ?? null]
    );
    await auditar(null, req, { acao: 'alterou_config_financeira', entidade: 'financeiro', detalhes: req.body });
    res.status(204).end();
  } catch (e) {
    erro(res, e, 'Falha ao salvar configuração financeira');
  }
};

// Conta de recebedor do profissional parceiro no gateway de split.
export const setRecebedorSplit = async (req: Request, res: Response) => {
  const recebedor = req.body?.recebedorId;
  if (recebedor !== null && (typeof recebedor !== 'string' || !recebedor.trim())) {
    return res.status(400).json({ error: 'recebedorId deve ser texto ou null.' });
  }
  try {
    const r = await queryWithTenant(
      req.user!.tenantId,
      `UPDATE profissionais SET split_recebedor_id = $2 WHERE id = $1 RETURNING id`,
      [req.params.profissionalId, recebedor ? recebedor.trim() : null]
    );
    if (!r.rows[0]) return res.status(404).json({ error: 'Profissional não encontrado.' });
    await auditar(null, req, { acao: 'alterou_recebedor_split', entidade: 'profissional', entidadeId: req.params.profissionalId });
    res.status(204).end();
  } catch (e) {
    erro(res, e, 'Falha ao salvar recebedor');
  }
};

export const listSplits = async (req: Request, res: Response) => {
  const { de, ate } = periodo(req);
  try {
    const r = await queryWithTenant(
      req.user!.tenantId,
      `SELECT sp.*, u.nome AS profissional_nome, p.forma, p.comanda_id FROM split_pagamentos sp
       JOIN pagamentos p ON p.id = sp.pagamento_id
       LEFT JOIN profissionais pr ON pr.id = sp.profissional_id LEFT JOIN usuarios u ON u.id = pr.usuario_id
       WHERE sp.criado_em::date BETWEEN $1 AND $2 ORDER BY sp.id DESC`,
      [de, ate]
    );
    res.json(
      r.rows.map((s) => ({
        id: s.id,
        pagamentoId: s.pagamento_id,
        comandaId: s.comanda_id,
        forma: s.forma,
        beneficiario: s.beneficiario,
        profissionalNome: s.profissional_nome,
        recebedorId: s.recebedor_id,
        valor: n(s.valor),
        status: s.status,
        gateway: s.gateway,
        gatewayRef: s.gateway_ref,
        criadoEm: s.criado_em,
      }))
    );
  } catch (e) {
    erro(res, e, 'Falha ao listar splits');
  }
};

// ---------- Gorjetas ----------
export const pagarGorjetas = async (req: Request, res: Response) => {
  try {
    const r = await queryWithTenant(
      req.user!.tenantId,
      `UPDATE gorjetas SET status = 'pago', pago_em = now() WHERE profissional_id = $1 AND status = 'pendente' RETURNING valor`,
      [req.params.profissionalId]
    );
    const total = r.rows.reduce((t, x) => t + n(x.valor), 0);
    await auditar(null, req, { acao: 'repassou_gorjetas', entidade: 'profissional', entidadeId: req.params.profissionalId, detalhes: { total } });
    res.json({ quantidade: r.rows.length, total });
  } catch (e) {
    erro(res, e, 'Falha ao repassar gorjetas');
  }
};

// ---------- Carteira de cashback da cliente ----------
export const getCarteira = async (req: Request, res: Response) => {
  try {
    const [saldo, extrato] = await Promise.all([
      queryWithTenant(
        req.user!.tenantId,
        `SELECT COALESCE(SUM(saldo_restante), 0) AS saldo, MIN(expira_em) FILTER (WHERE saldo_restante > 0) AS proxima_expiracao
         FROM carteira_movimentos WHERE cliente_id = $1 AND tipo = 'credito' AND saldo_restante > 0 AND expira_em > now()`,
        [req.params.clienteId]
      ),
      queryWithTenant(
        req.user!.tenantId,
        `SELECT id, tipo, valor, saldo_restante, expira_em, comanda_id, observacao, criado_em
         FROM carteira_movimentos WHERE cliente_id = $1 ORDER BY criado_em DESC, id DESC LIMIT 200`,
        [req.params.clienteId]
      ),
    ]);
    res.json({
      saldo: n(saldo.rows[0].saldo),
      proximaExpiracao: saldo.rows[0].proxima_expiracao,
      extrato: extrato.rows.map((m) => ({
        id: m.id,
        tipo: m.tipo,
        valor: n(m.valor),
        saldoRestante: m.saldo_restante === null ? null : n(m.saldo_restante),
        expiraEm: m.expira_em,
        comandaId: m.comanda_id,
        observacao: m.observacao,
        criadoEm: m.criado_em,
      })),
    });
  } catch (e) {
    erro(res, e, 'Falha ao ler carteira');
  }
};

// Expira os créditos vencidos (zera o saldo e lança 'expiracao'). Roda no
// worker diário e pode ser chamado à mão.
export const expirarCashbackDoSalao = async (tenantId: number) =>
  withTenantTransaction(tenantId, async (client) => {
    const { rows } = await client.query(
      `SELECT id, cliente_id, saldo_restante FROM carteira_movimentos
       WHERE tipo = 'credito' AND saldo_restante > 0 AND expira_em <= now() FOR UPDATE`
    );
    for (const r of rows) {
      await client.query(`UPDATE carteira_movimentos SET saldo_restante = 0 WHERE id = $1`, [r.id]);
      await client.query(
        `INSERT INTO carteira_movimentos (salao_id, cliente_id, tipo, valor, observacao) VALUES ($1, $2, 'expiracao', $3, 'Cashback expirado')`,
        [tenantId, r.cliente_id, (-n(r.saldo_restante)).toFixed(2)]
      );
    }
    return rows.length;
  });

export const expirarCashback = async (req: Request, res: Response) => {
  try {
    res.json({ expirados: await expirarCashbackDoSalao(req.user!.tenantId) });
  } catch (e) {
    erro(res, e, 'Falha ao expirar cashback');
  }
};
