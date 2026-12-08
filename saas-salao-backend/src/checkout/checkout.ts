import { PoolClient } from 'pg';
import { calcularComissao, escolherRegra, ratear, RegraComissao } from '../comissoes/motor';
import { carregarTaxas, parcelasDoRecebivel, taxaTotalDoPagamento, TaxaCartao } from '../financeiro/recebiveis';
import { gatewayDoSalao } from '../financeiro/split';

// Checkout da comanda: pagamentos mistos (parte no Pix, parte no crédito),
// divisão de conta entre pagadores, gorjetas e, no fechamento, as
// consequências financeiras (recebíveis com taxa/prazo, cashback, split).
// Valores em centavos dentro deste módulo.

export const FORMAS_CHECKOUT = ['dinheiro', 'cartao', 'credito', 'debito', 'pix', 'cashback'] as const;
export type FormaCheckout = (typeof FORMAS_CHECKOUT)[number];

export interface PagamentoEntrada {
  forma: FormaCheckout;
  valor: number; // centavos
  parcelas: number;
  bandeira: string | null;
  pagadorNome: string | null;
}
export interface GorjetaEntrada {
  profissionalId: number;
  valor: number; // centavos
}

const c = (v: unknown) => Math.round(Number(v) * 100);

// Lê o corpo do fechamento. Sem `pagamentos`, o formato antigo (`forma`)
// vira um pagamento único do total (valor null = "o que faltar").
export const lerCheckout = (
  body: any
): { pagamentos: (Omit<PagamentoEntrada, 'valor'> & { valor: number | null })[]; gorjetas: GorjetaEntrada[] } | string => {
  const lista = Array.isArray(body?.pagamentos)
    ? body.pagamentos
    : body?.forma
      ? [{ forma: body.forma, valor: null }]
      : null;
  if (!lista || lista.length === 0) return 'Informe a forma de pagamento (forma) ou os pagamentos.';
  if (lista.length > 10) return 'No máximo 10 pagamentos por comanda.';
  const pagamentos = [];
  for (const p of lista) {
    if (!FORMAS_CHECKOUT.includes(p?.forma)) {
      return 'forma deve ser dinheiro, cartao, credito, debito, pix ou cashback.';
    }
    const valor = p.valor === null || p.valor === undefined ? null : c(p.valor);
    if (valor !== null && (!Number.isFinite(valor) || valor <= 0)) return 'Cada pagamento deve ter valor maior que zero.';
    const parcelas = p.parcelas === undefined ? 1 : Number(p.parcelas);
    if (!Number.isInteger(parcelas) || parcelas < 1 || parcelas > 12 || (parcelas > 1 && p.forma !== 'credito')) {
      return 'Parcelamento (1 a 12) só no crédito.';
    }
    pagamentos.push({
      forma: p.forma as FormaCheckout,
      valor,
      parcelas,
      bandeira: typeof p.bandeira === 'string' ? p.bandeira.slice(0, 40) : null,
      pagadorNome: typeof p.pagadorNome === 'string' && p.pagadorNome.trim() ? p.pagadorNome.trim().slice(0, 120) : null,
    });
  }
  if (pagamentos.filter((p) => p.valor === null).length > 1) return 'Só um pagamento pode ficar sem valor (o restante).';
  const gorjetas: GorjetaEntrada[] = [];
  for (const g of Array.isArray(body?.gorjetas) ? body.gorjetas : []) {
    const profissionalId = Number(g?.profissionalId);
    const valor = c(g?.valor);
    if (!Number.isInteger(profissionalId) || !Number.isFinite(valor) || valor <= 0) {
      return 'Cada gorjeta precisa de profissionalId e valor maior que zero.';
    }
    gorjetas.push({ profissionalId, valor });
  }
  return { pagamentos, gorjetas };
};

// Completa o pagamento "sem valor" e confere que a soma paga = total da
// comanda + gorjetas.
export const fecharValores = (
  pagamentos: (Omit<PagamentoEntrada, 'valor'> & { valor: number | null })[],
  devido: number
): PagamentoEntrada[] | string => {
  const informados = pagamentos.reduce((t, p) => t + (p.valor ?? 0), 0);
  const resto = devido - informados;
  const completos = pagamentos
    .map((p) => ({ ...p, valor: p.valor ?? resto }))
    .filter((p) => p.valor !== 0 || pagamentos.length === 1);
  if (completos.some((p) => p.valor < 0)) return 'Os pagamentos passam do total da comanda.';
  const soma = completos.reduce((t, p) => t + p.valor, 0);
  if (soma !== devido) {
    return `A soma dos pagamentos (R$ ${(soma / 100).toFixed(2)}) não confere com o total a pagar com gorjetas (R$ ${(devido / 100).toFixed(2)}).`;
  }
  return completos;
};

export const saldoCashback = async (client: PoolClient, clienteId: number) => {
  const r = await client.query(
    `SELECT COALESCE(SUM(saldo_restante), 0) AS saldo FROM carteira_movimentos
     WHERE cliente_id = $1 AND tipo = 'credito' AND saldo_restante > 0 AND expira_em > now()`,
    [clienteId]
  );
  return c(r.rows[0].saldo);
};

// Usa o cashback (primeiro o que vence antes), sob trava das linhas.
export const usarCashback = async (client: PoolClient, tenantId: number, clienteId: number, comandaId: number, valor: number) => {
  const { rows } = await client.query(
    `SELECT id, saldo_restante FROM carteira_movimentos
     WHERE cliente_id = $1 AND tipo = 'credito' AND saldo_restante > 0 AND expira_em > now()
     ORDER BY expira_em, id FOR UPDATE`,
    [clienteId]
  );
  const saldo = rows.reduce((t, r) => t + c(r.saldo_restante), 0);
  if (saldo < valor) {
    return `A cliente tem R$ ${(saldo / 100).toFixed(2)} de cashback, menos que os R$ ${(valor / 100).toFixed(2)} informados.`;
  }
  let falta = valor;
  for (const r of rows) {
    if (falta <= 0) break;
    const usa = Math.min(falta, c(r.saldo_restante));
    await client.query(`UPDATE carteira_movimentos SET saldo_restante = saldo_restante - $2 WHERE id = $1`, [r.id, (usa / 100).toFixed(2)]);
    falta -= usa;
  }
  await client.query(
    `INSERT INTO carteira_movimentos (salao_id, cliente_id, tipo, valor, comanda_id, observacao)
     VALUES ($1, $2, 'uso', $3, $4, 'Pagamento de comanda')`,
    [tenantId, clienteId, (-valor / 100).toFixed(2), comandaId]
  );
  return null;
};

export const carregarRegras = async (client: PoolClient): Promise<RegraComissao[]> => {
  const r = await client.query(`SELECT * FROM regras_comissao WHERE ativo`);
  return r.rows.map((x) => ({
    id: x.id,
    profissionalId: x.profissional_id,
    categoria: x.categoria,
    servicoId: x.servico_id,
    percentual: Number(x.percentual),
    descontarTaxaCartao: x.descontar_taxa_cartao,
    descontarInsumos: x.descontar_insumos,
  }));
};

export interface ItemParaComissao {
  itemId: number;
  profissionalId: number;
  servicoId: number;
  categoria: string | null;
  percentualPadrao: number;
  vendaDePacote: boolean;
  base: number; // centavos (líquido do item, ou valor da carga do pacote)
  pagoNaComanda: number; // centavos pagos nesta comanda por este item (0 se carga de pacote)
}

// Gera as comissões dos itens de serviço com o motor de regras. A taxa da
// maquininha da comanda é rateada entre os itens pelo que cada um pagou.
export const gerarComissoesDosItens = async (
  client: PoolClient,
  tenantId: number,
  itens: ItemParaComissao[],
  taxaTotalComanda: number,
  regras: RegraComissao[],
  pagoTotalComanda: number
) => {
  const taxasPorItem = ratear(
    taxaTotalComanda,
    itens.map((i) => (pagoTotalComanda > 0 ? i.pagoNaComanda : 0))
  );
  for (const [idx, item] of itens.entries()) {
    const insumos = await client.query(
      `SELECT COALESCE(SUM(cip.quantidade_consumida * p.custo_unitario), 0) AS custo
       FROM comanda_item_produtos cip JOIN produtos p ON p.id = cip.produto_id WHERE cip.comanda_item_id = $1`,
      [item.itemId]
    );
    const regra = item.vendaDePacote ? null : escolherRegra(regras, item);
    const calc = item.vendaDePacote
      ? calcularComissao(null, 0, { baseBruta: item.base, taxaDoItem: 0, insumosDoItem: 0 })
      : calcularComissao(regra, item.percentualPadrao, {
          baseBruta: item.base,
          taxaDoItem: taxasPorItem[idx],
          insumosDoItem: c(insumos.rows[0].custo),
        });
    await client.query(
      `INSERT INTO comissoes (salao_id, profissional_id, comanda_item_id, valor, percentual, regra_id,
         base_bruta, desconto_taxa, desconto_insumos, base_calculo)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [tenantId, item.profissionalId, item.itemId, (calc.valor / 100).toFixed(2), calc.percentual, calc.regraId,
        (calc.baseBruta / 100).toFixed(2), (calc.descontoTaxa / 100).toFixed(2), (calc.descontoInsumos / 100).toFixed(2),
        (calc.baseCalculo / 100).toFixed(2)]
    );
  }
};

// Produtos de revenda: baixa no estoque (tipo venda) e comissão de venda
// para quem indicou, pela regra de categoria 'revenda' (se houver).
export const fecharProdutosDaComanda = async (
  client: PoolClient,
  tenantId: number,
  comandaId: number,
  usuarioId: number,
  regras: RegraComissao[],
  registrarMovimentacao: (client: PoolClient, tenantId: number, m: any) => Promise<unknown>
) => {
  const { rows } = await client.query(
    `SELECT cp.id, cp.produto_id, cp.quantidade, cp.valor_unitario, cp.profissional_id, p.comissao_percentual
     FROM comanda_produtos cp LEFT JOIN profissionais p ON p.id = cp.profissional_id
     WHERE cp.comanda_id = $1 ORDER BY cp.produto_id`,
    [comandaId]
  );
  for (const r of rows) {
    await registrarMovimentacao(client, tenantId, {
      produtoId: r.produto_id,
      tipo: 'venda',
      delta: -Number(r.quantidade),
      usuarioId,
      comandaId,
    });
    if (r.profissional_id) {
      const regra = escolherRegra(regras, { profissionalId: r.profissional_id, servicoId: null, categoria: 'revenda' });
      if (regra && regra.categoria === 'revenda') {
        const base = Math.round(c(r.valor_unitario) * Number(r.quantidade));
        const calc = calcularComissao(regra, 0, { baseBruta: base, taxaDoItem: 0, insumosDoItem: 0 });
        await client.query(
          `INSERT INTO comissoes (salao_id, profissional_id, comanda_produto_id, valor, percentual, regra_id, base_bruta, base_calculo)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $7)`,
          [tenantId, r.profissional_id, r.id, (calc.valor / 100).toFixed(2), calc.percentual, regra.id, (base / 100).toFixed(2)]
        );
      }
    }
  }
};

export interface PagamentoInserido extends PagamentoEntrada {
  id: number;
}

// Recebíveis (contas a receber) de cada pagamento eletrônico, com a taxa
// e a data de liquidação de cada parcela.
export const gerarRecebiveis = async (
  client: PoolClient,
  tenantId: number,
  clienteId: number,
  comandaId: number,
  pagamentos: PagamentoInserido[],
  taxas: TaxaCartao[]
) => {
  const hoje = new Date();
  for (const p of pagamentos) {
    const forma = p.forma === 'cartao' ? 'credito' : p.forma;
    if (forma !== 'credito' && forma !== 'debito' && forma !== 'pix') continue;
    for (const parc of parcelasDoRecebivel(taxas, forma, p.parcelas, p.valor, hoje)) {
      await client.query(
        `INSERT INTO contas_receber (salao_id, descricao, origem, pagamento_id, parcela, cliente_id,
           valor_bruto, taxa, valor_liquido, vencimento)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [tenantId, `Comanda #${comandaId} · ${forma}${p.parcelas > 1 ? ` ${parc.parcela}/${p.parcelas}` : ''}`,
          forma === 'pix' ? 'pix' : 'cartao', p.id, parc.parcela, clienteId,
          (parc.bruto / 100).toFixed(2), (parc.taxa / 100).toFixed(2), (parc.liquido / 100).toFixed(2), parc.vencimento]
      );
    }
  }
};

export const taxaTotalDosPagamentos = (taxas: TaxaCartao[], pagamentos: PagamentoEntrada[]) =>
  pagamentos.reduce((t, p) => t + taxaTotalDoPagamento(taxas, p.forma === 'cartao' ? 'credito' : p.forma, p.parcelas, p.valor), 0);

// Cashback: crédito de X% do que foi pago em dinheiro de verdade (o que foi
// pago com o próprio cashback não gera cashback), com validade.
export const creditarCashback = async (
  client: PoolClient,
  tenantId: number,
  clienteId: number,
  comandaId: number,
  baseCentavos: number
) => {
  const { rows: [s] } = await client.query(
    `SELECT cashback_percentual, cashback_validade_dias FROM saloes WHERE id = $1`,
    [tenantId]
  );
  const pct = Number(s?.cashback_percentual ?? 0);
  const valor = Math.round((baseCentavos * pct) / 100);
  if (valor <= 0) return 0;
  await client.query(
    `INSERT INTO carteira_movimentos (salao_id, cliente_id, tipo, valor, saldo_restante, expira_em, comanda_id, observacao)
     VALUES ($1, $2, 'credito', $3, $3, now() + make_interval(days => $4), $5, $6)`,
    [tenantId, clienteId, (valor / 100).toFixed(2), s.cashback_validade_dias, comandaId, `Cashback ${pct}% da comanda #${comandaId}`]
  );
  return valor;
};

// Split: para cada pagamento eletrônico, a parte dos profissionais parceiros
// com conta de recebedor (comissão + gorjeta, na proporção do pagamento) e o
// restante do salão; a ordem vai ao gateway configurado.
export const gerarSplit = async (
  client: PoolClient,
  tenantId: number,
  comandaId: number,
  pagamentos: PagamentoInserido[]
) => {
  const { rows: [salao] } = await client.query(`SELECT split_ativo, split_gateway FROM saloes WHERE id = $1`, [tenantId]);
  if (!salao?.split_ativo) return;
  const eletronicos = pagamentos.filter((p) => ['credito', 'debito', 'pix', 'cartao'].includes(p.forma));
  if (eletronicos.length === 0) return;
  const totalPago = pagamentos.reduce((t, p) => t + p.valor, 0);
  const { rows: cotas } = await client.query(
    `SELECT p.id AS profissional_id, p.split_recebedor_id,
            COALESCE((SELECT SUM(cm.valor) FROM comissoes cm
                      LEFT JOIN comanda_itens ci ON ci.id = cm.comanda_item_id
                      LEFT JOIN comanda_produtos cp ON cp.id = cm.comanda_produto_id
                      WHERE cm.profissional_id = p.id AND (ci.comanda_id = $1 OR cp.comanda_id = $1)), 0)
          + COALESCE((SELECT SUM(g.valor) FROM gorjetas g WHERE g.comanda_id = $1 AND g.profissional_id = p.id), 0) AS cota
     FROM profissionais p WHERE p.split_recebedor_id IS NOT NULL`,
    [comandaId]
  );
  const parceiros = cotas.filter((x) => c(x.cota) > 0);
  const gateway = gatewayDoSalao(salao.split_gateway);
  for (const p of eletronicos) {
    const partes = parceiros.map((x) => Math.round((c(x.cota) * p.valor) / Math.max(totalPago, 1)));
    const doSalao = p.valor - partes.reduce((a, b) => a + b, 0);
    const recebedores = [
      { beneficiario: 'salao' as const, recebedorId: null, valor: doSalao, profissionalId: null },
      ...parceiros.map((x, i) => ({
        beneficiario: 'profissional' as const,
        recebedorId: x.split_recebedor_id as string,
        valor: partes[i],
        profissionalId: x.profissional_id as number,
      })),
    ];
    const resposta = await gateway.enviar({ pagamentoId: p.id, valorTotal: p.valor, recebedores });
    for (const r of recebedores) {
      await client.query(
        `INSERT INTO split_pagamentos (salao_id, pagamento_id, beneficiario, profissional_id, recebedor_id, valor, status, gateway, gateway_ref)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [tenantId, p.id, r.beneficiario, r.profissionalId, r.recebedorId, (r.valor / 100).toFixed(2), resposta.status,
          gateway.nome, resposta.referencia]
      );
    }
  }
};

// Desfaz o financeiro do fechamento (reabrir/excluir comanda): recebíveis e
// splits dos pagamentos, gorjetas, cashback creditado (o que sobrou dele) e
// devolve como novo crédito o cashback que a cliente usou.
export const desfazerFinanceiroDaComanda = async (client: PoolClient, tenantId: number, comandaId: number) => {
  await client.query(
    `DELETE FROM contas_receber WHERE pagamento_id IN (SELECT id FROM pagamentos WHERE comanda_id = $1)`,
    [comandaId]
  );
  await client.query(
    `DELETE FROM split_pagamentos WHERE pagamento_id IN (SELECT id FROM pagamentos WHERE comanda_id = $1)`,
    [comandaId]
  );
  const pagas = await client.query(`SELECT 1 FROM gorjetas WHERE comanda_id = $1 AND status = 'pago'`, [comandaId]);
  if (pagas.rows.length) throw new Error('GORJETA_PAGA');
  await client.query(`DELETE FROM gorjetas WHERE comanda_id = $1`, [comandaId]);
  const { rows: movs } = await client.query(
    `SELECT id, cliente_id, tipo, valor, saldo_restante FROM carteira_movimentos WHERE comanda_id = $1 AND tipo IN ('credito', 'uso')`,
    [comandaId]
  );
  for (const m of movs) {
    if (m.tipo === 'credito' && c(m.saldo_restante) > 0) {
      await client.query(`UPDATE carteira_movimentos SET saldo_restante = 0 WHERE id = $1`, [m.id]);
      await client.query(
        `INSERT INTO carteira_movimentos (salao_id, cliente_id, tipo, valor, observacao)
         VALUES ($1, $2, 'estorno', $3, $4)`,
        [tenantId, m.cliente_id, (-c(m.saldo_restante) / 100).toFixed(2), `Estorno do cashback da comanda #${comandaId}`]
      );
    }
    if (m.tipo === 'uso') {
      const { rows: [s] } = await client.query(`SELECT cashback_validade_dias FROM saloes WHERE id = $1`, [tenantId]);
      await client.query(
        `INSERT INTO carteira_movimentos (salao_id, cliente_id, tipo, valor, saldo_restante, expira_em, observacao)
         VALUES ($1, $2, 'credito', $3, $3, now() + make_interval(days => $4), $5)`,
        [tenantId, m.cliente_id, (-c(m.valor) / 100).toFixed(2), s.cashback_validade_dias,
          `Devolução do cashback usado na comanda #${comandaId}`]
      );
    }
  }
  await client.query(`UPDATE carteira_movimentos SET comanda_id = NULL WHERE comanda_id = $1`, [comandaId]);
};

export { carregarTaxas };
