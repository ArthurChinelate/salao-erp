import { Request, Response } from 'express';
import { auditar } from '../auditoria/auditoria';
import { PoolClient } from 'pg';
import { queryWithTenant, withTenantTransaction } from '../config/db';
import { registrarMovimentacao } from './estoqueController';
import { ratearDesconto } from '../comandas/desconto';
import { cargasDisponiveisNaComanda, desfazerPacotesDaComanda, PACOTES_COM_SALDO_SQL } from '../pacotes/pacotes';
import {
  carregarRegras,
  carregarTaxas,
  creditarCashback,
  desfazerFinanceiroDaComanda,
  fecharProdutosDaComanda,
  fecharValores,
  gerarComissoesDosItens,
  gerarRecebiveis,
  gerarSplit,
  lerCheckout,
  PagamentoInserido,
  taxaTotalDosPagamentos,
  usarCashback,
} from '../checkout/checkout';
import { ratear } from '../comissoes/motor';

const centavos = (valor: unknown) => Math.round(Number(valor) * 100);
const reais = (c: number) => (c / 100).toFixed(2);

// valor_total in the database is the sum of the itens, each net of its own
// desconto (subtotal); the client pays subtotal minus the comanda's desconto,
// and that's what valorTotal means here, so every screen that shows or sums a
// comanda's total reflects both descontos.
const shapeComanda = (row: any) => ({
  id: row.id,
  status: row.status,
  subtotal: row.valor_total,
  desconto: row.desconto_tipo
    ? { tipo: row.desconto_tipo, valor: row.desconto_entrada, total: row.desconto }
    : null,
  // Produtos de revenda vendidos na mesma visita (0034) somam ao total.
  valorProdutos: row.valor_produtos ?? '0.00',
  valorTotal: reais(centavos(row.valor_total) - centavos(row.desconto ?? 0) + centavos(row.valor_produtos ?? 0)),
  abertaEm: row.aberta_em,
  fechadaEm: row.fechada_em,
  cliente: { id: row.cliente_id, nome: row.cliente_nome },
  agendamentoId: row.agendamento_id,
});

// Shape of one entry of fecharComanda's `itens`: what staff confirmed was
// used on that comanda item.
interface DeclaracaoItem {
  itemId: number;
  semProdutos: boolean;
  produtos: { produtoId: number; quantidade: number }[];
}

const STATUS_AGENDAMENTO_LEGIVEL: Record<string, string> = {
  cancelado: 'cancelado',
  nao_compareceu: 'marcado como "não compareceu"',
  concluido: 'concluído',
};

// Ids of the agendamentos in the same atendimento as agendamento `param`:
// itself, plus the other serviços of its grupo when it has one.
export const DO_MESMO_ATENDIMENTO_SQL = (param: string) => `SELECT g.id FROM agendamentos g
  WHERE g.id = ${param}
     OR g.grupo_id = (SELECT grupo_id FROM agendamentos WHERE id = ${param} AND grupo_id IS NOT NULL)`;

const COLUNAS_DESCONTO = 'co.desconto_tipo, co.desconto_entrada, co.desconto, co.valor_produtos';

// valor_total = sum of the itens net of their own desconto (computed by the
// database in comanda_itens.desconto_proprio). Recomputed after every change
// to the itens instead of adjusted incrementally, since an item's % desconto
// moves with its valor.
const recalcularTotal = async (client: PoolClient, comandaId: unknown) => {
  await client.query(
    `UPDATE comandas SET valor_total =
       (SELECT COALESCE(SUM(valor - desconto_proprio), 0) FROM comanda_itens WHERE comanda_id = $1)
     WHERE id = $1`,
    [comandaId]
  );
};

// Reads a { tipo, valor } desconto body: 'percentual' (0 < valor <= 100),
// 'valor' (R$ > 0), or tipo null to remove it.
const lerDesconto = (body: any): { tipo: 'percentual' | 'valor' | null; valor: number } | string => {
  const tipo = body?.tipo ?? null;
  const valor = Number(body?.valor);
  if (tipo !== null && tipo !== 'percentual' && tipo !== 'valor') {
    return "tipo deve ser 'percentual', 'valor' ou null.";
  }
  if (tipo !== null && (!Number.isFinite(valor) || centavos(valor) <= 0)) {
    return 'Informe um desconto maior que zero.';
  }
  if (tipo === 'percentual' && valor > 100) {
    return 'O desconto não pode passar de 100%.';
  }
  return { tipo, valor };
};

// Snapshots the serviço's current servico_produtos into
// comanda_item_produtos for this comanda_item — same reasoning
// comanda_itens.valor already snapshots servicos.valor for: editing a
// serviço's estoque list later doesn't retroactively change what an
// already-open comanda will deduct at fechamento.
const snapshotProdutosDoItem = async (client: PoolClient, tenantId: number, comandaItemId: number, servicoId: number) => {
  await client.query(
    `INSERT INTO comanda_item_produtos (salao_id, comanda_item_id, produto_id, quantidade_consumida)
     SELECT $1, $2, produto_id, quantidade_consumida FROM servico_produtos WHERE servico_id = $3`,
    [tenantId, comandaItemId, servicoId]
  );
};

// Marks an item as paid with a carga of the cliente's pacote (valor 0, no
// desconto) or back to the serviço's price. The carga itself is only tied
// to a pacote at fechamento.
const marcarUsoDePacote = async (client: PoolClient, itemId: number, usar: boolean) => {
  if (usar) {
    await client.query(
      `UPDATE comanda_itens SET usa_pacote = true, valor = 0, desconto_tipo = NULL, desconto_entrada = NULL WHERE id = $1`,
      [itemId]
    );
  } else {
    await client.query(
      `UPDATE comanda_itens ci SET usa_pacote = false,
         valor = CASE WHEN s.sob_consulta THEN 0 ELSE s.valor END
       FROM servicos s WHERE s.id = ci.servico_id AND ci.id = $1`,
      [itemId]
    );
  }
};

// After an item is added to an open comanda: a serviço the cliente has a
// carga for is paid with it; a pacote being sold covers the first item of
// its serviço not yet using one (the client bought it at that atendimento).
const aplicarPacotesAoItem = async (client: PoolClient, comandaId: unknown, itemId: number) => {
  const { rows } = await client.query(
    `SELECT ci.servico_id, s.tipo, s.pacote_servico_id FROM comanda_itens ci JOIN servicos s ON s.id = ci.servico_id
     WHERE ci.id = $1`,
    [itemId]
  );
  const item = rows[0];
  if (item.tipo === 'servico') {
    if ((await cargasDisponiveisNaComanda(client, comandaId, item.servico_id)) > 0) {
      await marcarUsoDePacote(client, itemId, true);
    }
    return;
  }
  const outro = await client.query(
    `SELECT id FROM comanda_itens WHERE comanda_id = $1 AND servico_id = $2 AND NOT usa_pacote ORDER BY id`,
    [comandaId, item.pacote_servico_id]
  );
  for (const o of outro.rows) {
    if ((await cargasDisponiveisNaComanda(client, comandaId, item.pacote_servico_id)) <= 0) break;
    await marcarUsoDePacote(client, o.id, true);
  }
};

// Removing a pacote sold on this comanda can leave more itens marked
// usa_pacote than cargas: the last ones go back to the serviço's price.
const ajustarUsosDePacote = async (client: PoolClient, comandaId: unknown) => {
  const { rows } = await client.query(
    `SELECT id, servico_id FROM comanda_itens WHERE comanda_id = $1 AND usa_pacote ORDER BY id DESC`,
    [comandaId]
  );
  for (const item of rows) {
    if ((await cargasDisponiveisNaComanda(client, comandaId, item.servico_id, item.id)) <= 0) {
      await marcarUsoDePacote(client, item.id, false);
    }
  }
};

// Thrown inside a withTenantTransaction callback to roll back and answer
// with a 4xx instead of the generic 500.
export class ErroComanda extends Error {
  constructor(public httpStatus: number, message: string) {
    super(message);
  }
}

export const listComandas = async (req: Request, res: Response) => {
  try {
    // de/ate (Financeiro → Fechamentos): a fechada comanda counts on the day
    // it was closed, an aberta one on the day it was opened.
    const { status, agendamentoId, de, ate } = req.query;
    const result = await queryWithTenant(
      req.user!.tenantId,
      `SELECT co.id, co.status, co.valor_total, co.aberta_em, co.fechada_em, co.agendamento_id,
              ${COLUNAS_DESCONTO}, c.id AS cliente_id, c.nome AS cliente_nome,
              pg.forma AS pagamento_forma, pg.status AS pagamento_status
       FROM comandas co
       JOIN clientes c ON c.id = co.cliente_id
       LEFT JOIN pagamentos pg ON pg.comanda_id = co.id AND pg.tipo = 'fechamento'
       WHERE ($1::text IS NULL OR co.status = $1)
         AND ($2::int IS NULL OR co.agendamento_id IN (${DO_MESMO_ATENDIMENTO_SQL('$2')}))
         AND ($3::timestamptz IS NULL OR COALESCE(co.fechada_em, co.aberta_em) >= $3)
         AND ($4::timestamptz IS NULL OR COALESCE(co.fechada_em, co.aberta_em) < $4)
       ORDER BY COALESCE(co.fechada_em, co.aberta_em) DESC`,
      [status ?? null, agendamentoId ?? null, de ?? null, ate ?? null]
    );
    res.json(
      result.rows.map((r) => ({
        ...shapeComanda(r),
        pagamento: r.pagamento_forma ? { forma: r.pagamento_forma, status: r.pagamento_status } : null,
      }))
    );
  } catch (error) {
    console.error('[ERROR] Falha ao listar comandas:', error);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};

export const getComanda = async (req: Request, res: Response) => {
  try {
    const comandaResult = await queryWithTenant(
      req.user!.tenantId,
      `SELECT co.id, co.status, co.valor_total, co.aberta_em, co.fechada_em, co.agendamento_id,
              ${COLUNAS_DESCONTO}, co.agendado_para, c.id AS cliente_id, c.nome AS cliente_nome,
              a.inicio AS agendamento_inicio, a.fim AS agendamento_fim, a.status AS agendamento_status
       FROM comandas co
       JOIN clientes c ON c.id = co.cliente_id
       LEFT JOIN agendamentos a ON a.id = co.agendamento_id
       WHERE co.id = $1`,
      [req.params.id]
    );
    if (comandaResult.rows.length === 0) {
      return res.status(404).json({ error: 'Comanda não encontrada.' });
    }

    const itensResult = await queryWithTenant(
      req.user!.tenantId,
      `SELECT ci.id, ci.valor, ci.desconto, ci.desconto_tipo, ci.desconto_entrada, ci.desconto_proprio,
              ci.sem_produtos, ci.usa_pacote, ci.cliente_pacote_id,
              s.id AS servico_id, s.nome_mostra AS servico_nome, s.sob_consulta, s.a_partir_de, s.valor AS servico_valor,
              s.tipo AS servico_tipo, s.pacote_cargas, s.pacote_servico_id,
              p.id AS profissional_id, u.nome AS profissional_nome, p.comissao_percentual,
              cm.valor AS comissao_valor, cm.percentual AS comissao_percentual_aplicado
       FROM comanda_itens ci
       JOIN servicos s ON s.id = ci.servico_id
       JOIN profissionais p ON p.id = ci.profissional_id
       JOIN usuarios u ON u.id = p.usuario_id
       LEFT JOIN comissoes cm ON cm.comanda_item_id = ci.id
       WHERE ci.comanda_id = $1
       ORDER BY ci.id`,
      [req.params.id]
    );

    const itemIds = itensResult.rows.map((i) => i.id);
    const produtosResult = itemIds.length
      ? await queryWithTenant(
          req.user!.tenantId,
          `SELECT cip.comanda_item_id, pr.id, pr.nome, pr.unidade, cip.quantidade_consumida
           FROM comanda_item_produtos cip
           JOIN produtos pr ON pr.id = cip.produto_id
           WHERE cip.comanda_item_id = ANY($1::int[])
           ORDER BY pr.nome`,
          [itemIds]
        )
      : { rows: [] as any[] };
    const produtosPorItem = new Map<number, any[]>();
    for (const row of produtosResult.rows) {
      const lista = produtosPorItem.get(row.comanda_item_id) ?? [];
      lista.push({ id: row.id, nome: row.nome, unidade: row.unidade, quantidadeConsumida: row.quantidade_consumida });
      produtosPorItem.set(row.comanda_item_id, lista);
    }

    const pagamentoResult = await queryWithTenant(
      req.user!.tenantId,
      `SELECT id, forma, valor, status, registrado_em, validado_em, parcelas, bandeira, pagador_nome
       FROM pagamentos WHERE comanda_id = $1 ORDER BY id`,
      [req.params.id]
    );

    const comanda = comandaResult.rows[0];
    const [vendaResult, gorjetaResult, cashbackResult] = await Promise.all([
      queryWithTenant(
        req.user!.tenantId,
        `SELECT cp.id, cp.produto_id, pr.nome, pr.unidade, pr.sku, cp.quantidade, cp.valor_unitario, cp.profissional_id
         FROM comanda_produtos cp JOIN produtos pr ON pr.id = cp.produto_id WHERE cp.comanda_id = $1 ORDER BY cp.id`,
        [req.params.id]
      ),
      queryWithTenant(
        req.user!.tenantId,
        `SELECT g.profissional_id, u.nome, g.valor FROM gorjetas g
         JOIN profissionais p ON p.id = g.profissional_id JOIN usuarios u ON u.id = p.usuario_id WHERE g.comanda_id = $1`,
        [req.params.id]
      ),
      queryWithTenant(
        req.user!.tenantId,
        `SELECT COALESCE(SUM(saldo_restante), 0) AS saldo FROM carteira_movimentos
         WHERE cliente_id = $1 AND tipo = 'credito' AND saldo_restante > 0 AND expira_em > now()`,
        [comanda.cliente_id]
      ),
    ]);

    // Pacotes: the cliente's cargas left per serviço, and, while aberta,
    // whether each item could still be paid with one.
    const { pacotesCliente, podeUsarPacote } = await withTenantTransaction(req.user!.tenantId, async (client) => {
      const pacotes = await client.query(
        `SELECT p.servico_id, s.nome_mostra AS servico_nome, SUM(GREATEST(p.restantes, 0))::int AS restantes
         FROM (${PACOTES_COM_SALDO_SQL}) p JOIN servicos s ON s.id = p.servico_id
         WHERE p.cliente_id = $1 GROUP BY p.servico_id, s.nome_mostra HAVING SUM(GREATEST(p.restantes, 0)) > 0
         ORDER BY s.nome_mostra`,
        [comanda.cliente_id]
      );
      const pode = new Map<number, boolean>();
      if (comanda.status === 'aberta') {
        for (const i of itensResult.rows) {
          if (i.servico_tipo !== 'servico') continue;
          pode.set(i.id, i.usa_pacote || (await cargasDisponiveisNaComanda(client, comanda.id, i.servico_id, i.id)) > 0);
        }
      }
      return { pacotesCliente: pacotes.rows, podeUsarPacote: pode };
    });

    // Each item's share of the desconto: what fechamento stored once closed,
    // otherwise a preview of the same rateio (so the commission shown while
    // aberta is the one that will be generated).
    const descontosPrevistos = ratearDesconto(
      itensResult.rows.map((i) => centavos(i.valor) - centavos(i.desconto_proprio)),
      centavos(comanda.desconto)
    );
    // Comissão is the gestor's business: recepção runs the comanda but
    // never receives the profissionais' percentual or valor.
    const veComissao = req.user!.papel === 'gestor';
    res.json({
      ...shapeComanda(comanda),
      // Booked slot: the fechamento snapshot once closed, otherwise the
      // agendamento's current one.
      agendadoPara: comanda.agendado_para ?? comanda.agendamento_inicio ?? null,
      agendamento: comanda.agendamento_id
        ? { id: comanda.agendamento_id, inicio: comanda.agendamento_inicio, fim: comanda.agendamento_fim, status: comanda.agendamento_status }
        : null,
      itens: itensResult.rows.map((i, indice) => ({
        id: i.id,
        valor: i.valor,
        // Item's own desconto (this serviço only), as typed + in R$.
        descontoProprio: i.desconto_tipo
          ? { tipo: i.desconto_tipo, valor: i.desconto_entrada, total: i.desconto_proprio }
          : null,
        // Everything off this item: its own desconto + its share of the
        // comanda's. The commission is on valor - desconto.
        desconto:
          comanda.status === 'fechada'
            ? i.desconto
            : reais(centavos(i.desconto_proprio) + descontosPrevistos[indice]),
        semProdutos: i.sem_produtos,
        // Paid with a carga of a pacote (valor 0). podeUsarPacote: the
        // cliente has a carga for it (only while the comanda is aberta).
        usaPacote: i.usa_pacote,
        podeUsarPacote: podeUsarPacote.get(i.id) ?? false,
        servico: {
          id: i.servico_id,
          nome: i.servico_nome,
          tipo: i.servico_tipo,
          pacoteCargas: i.pacote_cargas,
          pacoteServicoId: i.pacote_servico_id,
          sobConsulta: i.sob_consulta,
          aPartirDe: i.a_partir_de,
          // The starting price an a partir de item can't go below.
          valorMinimo: i.a_partir_de ? i.servico_valor : null,
        },
        profissional: veComissao
          ? { id: i.profissional_id, nome: i.profissional_nome, comissaoPercentual: i.comissao_percentual }
          : { id: i.profissional_id, nome: i.profissional_nome },
        produtos: produtosPorItem.get(i.id) ?? [],
        // Generated at fechamento; null while the comanda is aberta. Left
        // out entirely for recepção.
        ...(veComissao && {
          comissao:
            i.comissao_valor != null
              ? { valor: i.comissao_valor, percentual: i.comissao_percentual_aplicado }
              : null,
        }),
      })),
      pagamento: pagamentoResult.rows[0] ?? null,
      // Checkout (0034): todos os pagamentos (mistos/divisão de conta),
      // produtos de revenda, gorjetas e o cashback disponível da cliente.
      pagamentos: pagamentoResult.rows.map((p) => ({
        id: p.id, forma: p.forma, valor: p.valor, status: p.status, parcelas: p.parcelas,
        bandeira: p.bandeira, pagadorNome: p.pagador_nome, registradoEm: p.registrado_em,
      })),
      produtosVenda: vendaResult.rows.map((v) => ({
        id: v.id, produtoId: v.produto_id, nome: v.nome, unidade: v.unidade, sku: v.sku,
        quantidade: Number(v.quantidade), valorUnitario: v.valor_unitario, profissionalId: v.profissional_id,
      })),
      gorjetas: gorjetaResult.rows.map((g) => ({ profissionalId: g.profissional_id, nome: g.nome, valor: g.valor })),
      saldoCashback: cashbackResult.rows[0].saldo,
      pacotesCliente: pacotesCliente.map((p) => ({ servicoId: p.servico_id, servicoNome: p.servico_nome, restantes: p.restantes })),
    });
  } catch (error) {
    console.error('[ERROR] Falha ao buscar comanda:', error);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};

// Abre uma comanda, opcionalmente a partir de um agendamento (nesse
// caso já entra com um item correspondente ao serviço agendado — ou um por
// serviço, quando o atendimento tem vários; a comanda fica ligada ao
// primeiro deles).
export const createComanda = async (req: Request, res: Response) => {
  const { clienteId, agendamentoId } = req.body;

  if (!clienteId && !agendamentoId) {
    return res.status(400).json({ error: 'clienteId ou agendamentoId é obrigatório.' });
  }

  try {
    const tenantId = req.user!.tenantId;
    // One transaction: a failure while pre-filling must not leave an empty
    // comanda behind for the agendamento.
    const comandaId = await withTenantTransaction(tenantId, async (client) => {
      let clienteFinalId = clienteId;
      let agendamentoFinalId = agendamentoId ?? null;
      let itensIniciais: { servicoId: number; profissionalId: number; valor: number }[] = [];

      if (agendamentoId) {
        // The agendamento asked for, plus the rest of its atendimento that
        // is still on (a cancelled serviço doesn't go on the bill).
        const agResult = await client.query(
          `SELECT id, cliente_id, servico_id, profissional_id, valor FROM agendamentos
           WHERE id IN (${DO_MESMO_ATENDIMENTO_SQL('$1')}) AND (id = $1 OR status != 'cancelado')
           ORDER BY inicio, id`,
          [agendamentoId]
        );
        if (agResult.rows.length === 0) {
          throw new ErroComanda(400, 'Agendamento inválido.');
        }
        clienteFinalId = agResult.rows[0].cliente_id;
        agendamentoFinalId = agResult.rows[0].id;
        itensIniciais = agResult.rows.map((ag) => ({
          servicoId: ag.servico_id,
          profissionalId: ag.profissional_id,
          valor: ag.valor,
        }));
      }

      const comandaResult = await client.query(
        `INSERT INTO comandas (salao_id, cliente_id, agendamento_id, valor_total)
         VALUES ($1, $2, $3, $4) RETURNING id`,
        [
          tenantId, clienteFinalId, agendamentoFinalId,
          itensIniciais.reduce((total, item) => total + Number(item.valor), 0),
        ]
      );
      const id = comandaResult.rows[0].id;

      for (const item of itensIniciais) {
        const itemResult = await client.query(
          `INSERT INTO comanda_itens (salao_id, comanda_id, servico_id, profissional_id, valor)
           VALUES ($1, $2, $3, $4, $5) RETURNING id`,
          [tenantId, id, item.servicoId, item.profissionalId, item.valor]
        );
        await snapshotProdutosDoItem(client, tenantId, itemResult.rows[0].id, item.servicoId);
        await aplicarPacotesAoItem(client, id, itemResult.rows[0].id);
      }
      await recalcularTotal(client, id);
      return id;
    });

    const detalhe = await queryWithTenant(
      req.user!.tenantId,
      `SELECT co.id, co.status, co.valor_total, co.aberta_em, co.fechada_em, co.agendamento_id,
              ${COLUNAS_DESCONTO}, c.id AS cliente_id, c.nome AS cliente_nome
       FROM comandas co JOIN clientes c ON c.id = co.cliente_id WHERE co.id = $1`,
      [comandaId]
    );
    res.status(201).json(shapeComanda(detalhe.rows[0]));
  } catch (error) {
    if (error instanceof ErroComanda) {
      return res.status(error.httpStatus).json({ error: error.message });
    }
    console.error('[ERROR] Falha ao abrir comanda:', error);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};

export const addItemComanda = async (req: Request, res: Response) => {
  const { servicoId, profissionalId, valor } = req.body;

  if (!servicoId || !profissionalId) {
    return res.status(400).json({ error: 'servicoId e profissionalId são obrigatórios.' });
  }

  try {
    const tenantId = req.user!.tenantId;
    await withTenantTransaction(tenantId, async (client) => {
      // FOR UPDATE: serializes with a concurrent fecharComanda, so an item
      // can never land on a comanda that closed after this status check.
      const comandaResult = await client.query(`SELECT status FROM comandas WHERE id = $1 FOR UPDATE`, [
        req.params.id,
      ]);
      if (comandaResult.rows.length === 0) {
        throw new ErroComanda(404, 'Comanda não encontrada.');
      }
      if (comandaResult.rows[0].status !== 'aberta') {
        throw new ErroComanda(400, 'Esta comanda já está fechada.');
      }

      let valorFinal = valor;
      if (valorFinal === undefined) {
        const servicoResult = await client.query(`SELECT valor FROM servicos WHERE id = $1`, [servicoId]);
        if (servicoResult.rows.length === 0) {
          throw new ErroComanda(400, 'Serviço inválido.');
        }
        valorFinal = servicoResult.rows[0].valor;
      }

      const itemResult = await client.query(
        `INSERT INTO comanda_itens (salao_id, comanda_id, servico_id, profissional_id, valor)
         VALUES ($1, $2, $3, $4, $5) RETURNING id`,
        [tenantId, req.params.id, servicoId, profissionalId, valorFinal]
      );
      await snapshotProdutosDoItem(client, tenantId, itemResult.rows[0].id, servicoId);
      await aplicarPacotesAoItem(client, req.params.id, itemResult.rows[0].id);
      await recalcularTotal(client, req.params.id);
    });

    res.status(201).json({ ok: true });
  } catch (error) {
    if (error instanceof ErroComanda) {
      return res.status(error.httpStatus).json({ error: error.message });
    }
    console.error('[ERROR] Falha ao adicionar item à comanda:', error);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};

// Sets the price of a sob consulta item, agreed with the client at the
// atendimento, or of an a partir de item (never below its starting price).
// Only those items: everything else keeps the serviço's price.
export const setValorItemComanda = async (req: Request, res: Response) => {
  const valor = Number(req.body.valor);
  if (!Number.isFinite(valor) || valor <= 0) {
    return res.status(400).json({ error: 'Informe um valor maior que zero.' });
  }

  try {
    const tenantId = req.user!.tenantId;
    await withTenantTransaction(tenantId, async (client) => {
      // Same lock as addItemComanda: never change a comanda that's closing.
      const comandaResult = await client.query(`SELECT status FROM comandas WHERE id = $1 FOR UPDATE`, [
        req.params.id,
      ]);
      if (comandaResult.rows.length === 0) {
        throw new ErroComanda(404, 'Comanda não encontrada.');
      }
      if (comandaResult.rows[0].status !== 'aberta') {
        throw new ErroComanda(400, 'Esta comanda já está fechada.');
      }
      const itemResult = await client.query(
        `SELECT ci.valor, ci.usa_pacote, s.sob_consulta, s.a_partir_de, s.valor AS servico_valor
         FROM comanda_itens ci JOIN servicos s ON s.id = ci.servico_id
         WHERE ci.id = $1 AND ci.comanda_id = $2`,
        [req.params.itemId, req.params.id]
      );
      const item = itemResult.rows[0];
      if (!item) {
        throw new ErroComanda(404, 'Item não encontrado nesta comanda.');
      }
      if (item.usa_pacote) {
        throw new ErroComanda(400, 'Este serviço está sendo pago com o pacote da cliente.');
      }
      if (!item.sob_consulta && !item.a_partir_de) {
        throw new ErroComanda(400, 'Só serviços com preço sob consulta ou a partir de têm o valor definido na comanda.');
      }
      if (item.a_partir_de && valor < Number(item.servico_valor)) {
        throw new ErroComanda(
          400,
          `O valor não pode ser menor que o preço inicial (a partir de R$ ${Number(item.servico_valor).toFixed(2).replace('.', ',')}).`
        );
      }
      await client.query(`UPDATE comanda_itens SET valor = $1 WHERE id = $2`, [valor, req.params.itemId]);
      await recalcularTotal(client, req.params.id);
      await auditar(client, req, {
        acao: 'alterou_preco_item',
        entidade: 'comanda',
        entidadeId: req.params.id,
        detalhes: { itemId: Number(req.params.itemId), de: Number(item.valor), para: valor },
      });
    });

    res.json({ ok: true });
  } catch (error) {
    if (error instanceof ErroComanda) {
      return res.status(error.httpStatus).json({ error: error.message });
    }
    console.error('[ERROR] Falha ao definir valor do item da comanda:', error);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};

// Tira um item de uma comanda aberta (lançado por engano, cliente desistiu).
// Comanda aberta ainda não gerou comissão nem baixa de estoque, então basta
// apagar o item e o snapshot de produtos dele e abater o valor do total.
export const removeItemComanda = async (req: Request, res: Response) => {
  try {
    const tenantId = req.user!.tenantId;
    await withTenantTransaction(tenantId, async (client) => {
      // Same lock as addItemComanda: never change a comanda that's closing.
      const comandaResult = await client.query(`SELECT status FROM comandas WHERE id = $1 FOR UPDATE`, [
        req.params.id,
      ]);
      if (comandaResult.rows.length === 0) {
        throw new ErroComanda(404, 'Comanda não encontrada.');
      }
      if (comandaResult.rows[0].status !== 'aberta') {
        throw new ErroComanda(400, 'Esta comanda já está fechada.');
      }
      const itemResult = await client.query(
        `SELECT ci.valor, ci.servico_id, ci.profissional_id, s.nome_mostra AS servico
         FROM comanda_itens ci JOIN servicos s ON s.id = ci.servico_id WHERE ci.id = $1 AND ci.comanda_id = $2`, [
        req.params.itemId,
        req.params.id,
      ]);
      const item = itemResult.rows[0];
      if (!item) {
        throw new ErroComanda(404, 'Item não encontrado nesta comanda.');
      }
      await client.query(`DELETE FROM comanda_item_produtos WHERE comanda_item_id = $1`, [req.params.itemId]);
      await client.query(`DELETE FROM comanda_itens WHERE id = $1`, [req.params.itemId]);
      await ajustarUsosDePacote(client, req.params.id);
      await recalcularTotal(client, req.params.id);
      await auditar(client, req, {
        acao: 'excluiu_item_comanda',
        entidade: 'comanda',
        entidadeId: req.params.id,
        detalhes: { itemId: Number(req.params.itemId), servico: item.servico, servicoId: item.servico_id,
          profissionalId: item.profissional_id, valor: Number(item.valor) },
      });
    });

    res.status(204).end();
  } catch (error) {
    if (error instanceof ErroComanda) {
      return res.status(error.httpStatus).json({ error: error.message });
    }
    console.error('[ERROR] Falha ao remover item da comanda:', error);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};

// Paga (ou deixa de pagar) um item com uma carga do pacote da cliente:
// { usar: true | false }. Só serviços (não a venda de um pacote), e só se a
// cliente tiver carga sobrando, contando um pacote vendido nesta comanda.
export const setPacoteItemComanda = async (req: Request, res: Response) => {
  if (typeof req.body?.usar !== 'boolean') {
    return res.status(400).json({ error: 'usar deve ser true ou false.' });
  }
  const usar: boolean = req.body.usar;
  try {
    const tenantId = req.user!.tenantId;
    await withTenantTransaction(tenantId, async (client) => {
      const comandaResult = await client.query(`SELECT status FROM comandas WHERE id = $1 FOR UPDATE`, [req.params.id]);
      if (comandaResult.rows.length === 0) {
        throw new ErroComanda(404, 'Comanda não encontrada.');
      }
      if (comandaResult.rows[0].status !== 'aberta') {
        throw new ErroComanda(400, 'Esta comanda já está fechada.');
      }
      const itemResult = await client.query(
        `SELECT ci.id, ci.servico_id, ci.usa_pacote, s.tipo FROM comanda_itens ci JOIN servicos s ON s.id = ci.servico_id
         WHERE ci.id = $1 AND ci.comanda_id = $2`,
        [req.params.itemId, req.params.id]
      );
      const item = itemResult.rows[0];
      if (!item) {
        throw new ErroComanda(404, 'Item não encontrado nesta comanda.');
      }
      if (item.tipo !== 'servico') {
        throw new ErroComanda(400, 'A venda de um pacote não pode ser paga com outro pacote.');
      }
      if (item.usa_pacote === usar) return;
      if (usar && (await cargasDisponiveisNaComanda(client, req.params.id, item.servico_id, item.id)) <= 0) {
        throw new ErroComanda(400, 'A cliente não tem carga de pacote para este serviço.');
      }
      await marcarUsoDePacote(client, item.id, usar);
      await recalcularTotal(client, req.params.id);
    });
    res.json({ ok: true });
  } catch (error) {
    if (error instanceof ErroComanda) {
      return res.status(error.httpStatus).json({ error: error.message });
    }
    console.error('[ERROR] Falha ao usar pacote no item da comanda:', error);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};

// Dá (ou tira) um desconto num item (serviço) de uma comanda aberta, em %
// ou R$ (até o valor do item). Vale só para aquele serviço: abate o total da
// comanda e a comissão daquele profissional.
export const setDescontoItemComanda = async (req: Request, res: Response) => {
  const lido = lerDesconto(req.body);
  if (typeof lido === 'string') {
    return res.status(400).json({ error: lido });
  }
  const { tipo, valor } = lido;

  try {
    const tenantId = req.user!.tenantId;
    await withTenantTransaction(tenantId, async (client) => {
      // Same lock as addItemComanda: never change a comanda that's closing.
      const comandaResult = await client.query(`SELECT status FROM comandas WHERE id = $1 FOR UPDATE`, [
        req.params.id,
      ]);
      if (comandaResult.rows.length === 0) {
        throw new ErroComanda(404, 'Comanda não encontrada.');
      }
      if (comandaResult.rows[0].status !== 'aberta') {
        throw new ErroComanda(400, 'Esta comanda já está fechada.');
      }
      const itemResult = await client.query(`SELECT valor, usa_pacote FROM comanda_itens WHERE id = $1 AND comanda_id = $2`, [
        req.params.itemId,
        req.params.id,
      ]);
      const item = itemResult.rows[0];
      if (!item) {
        throw new ErroComanda(404, 'Item não encontrado nesta comanda.');
      }
      if (item.usa_pacote && tipo !== null) {
        throw new ErroComanda(400, 'Este serviço está sendo pago com o pacote da cliente.');
      }
      if (tipo === 'valor' && centavos(valor) > centavos(item.valor)) {
        throw new ErroComanda(
          400,
          `O desconto não pode passar do valor do serviço (R$ ${Number(item.valor).toFixed(2)}).`
        );
      }
      await client.query(`UPDATE comanda_itens SET desconto_tipo = $1, desconto_entrada = $2 WHERE id = $3`, [
        tipo,
        tipo === null ? null : reais(centavos(valor)),
        req.params.itemId,
      ]);
      await recalcularTotal(client, req.params.id);
    });

    res.json({ ok: true });
  } catch (error) {
    if (error instanceof ErroComanda) {
      return res.status(error.httpStatus).json({ error: error.message });
    }
    console.error('[ERROR] Falha ao definir desconto do item da comanda:', error);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};

// Dá (ou tira) um desconto sobre a comanda inteira, enquanto aberta:
// `tipo` 'percentual' (0 < valor <= 100) ou 'valor' (R$, até o subtotal);
// `tipo` null remove. O valor em R$ é calculado pelo banco (comandas.desconto)
// e, no fechamento, rateado entre os itens para a comissão de cada
// profissional sair sobre o valor com desconto.
export const setDescontoComanda = async (req: Request, res: Response) => {
  const lido = lerDesconto(req.body);
  if (typeof lido === 'string') {
    return res.status(400).json({ error: lido });
  }
  const { tipo, valor } = lido;

  try {
    const tenantId = req.user!.tenantId;
    await withTenantTransaction(tenantId, async (client) => {
      // Same lock as addItemComanda: never change a comanda that's closing.
      const comandaResult = await client.query(`SELECT status, valor_total FROM comandas WHERE id = $1 FOR UPDATE`, [
        req.params.id,
      ]);
      if (comandaResult.rows.length === 0) {
        throw new ErroComanda(404, 'Comanda não encontrada.');
      }
      const comanda = comandaResult.rows[0];
      if (comanda.status !== 'aberta') {
        throw new ErroComanda(400, 'Esta comanda já está fechada.');
      }
      if (tipo === 'valor' && centavos(valor) > centavos(comanda.valor_total)) {
        throw new ErroComanda(
          400,
          `O desconto não pode passar do subtotal da comanda (R$ ${Number(comanda.valor_total).toFixed(2)}).`
        );
      }
      await client.query(`UPDATE comandas SET desconto_tipo = $1, desconto_entrada = $2 WHERE id = $3`, [
        tipo,
        tipo === null ? null : reais(centavos(valor)),
        req.params.id,
      ]);
    });

    res.json({ ok: true });
  } catch (error) {
    if (error instanceof ErroComanda) {
      return res.status(error.httpStatus).json({ error: error.message });
    }
    console.error('[ERROR] Falha ao definir desconto da comanda:', error);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};

// Fecha a comanda (conclui o atendimento) registrando a forma de
// pagamento informada pelo cliente (nenhum gateway é acionado), gera as
// comissões pendentes de cada profissional envolvido, e dá baixa no
// estoque dos produtos usados (módulo Estoque) — o único momento em que o
// estoque é tocado, mesmo instante em que as comissões nascem, de forma
// que uma comanda abandonada/nunca fechada nunca debita estoque.
//
// Nada fecha sem o registro completo do atendimento: um agendamento (data
// e horário marcados, cliente), o profissional de cada item (garantido
// pelo schema), o valor pago confirmado pela recepção (tem de bater com o
// total) e, por item, os produtos realmente usados — ou "nenhum produto
// usado" marcado explicitamente.
export const fecharComanda = async (req: Request, res: Response) => {
  const { valorConfirmado, itens } = req.body;
  // Pagamentos mistos / divisão de conta / gorjetas (checkout/checkout.ts);
  // o formato antigo { forma } continua valendo como pagamento único.
  const checkout = lerCheckout(req.body);
  if (typeof checkout === 'string') {
    return res.status(400).json({ error: checkout });
  }
  if (valorConfirmado === undefined || valorConfirmado === null || !Number.isFinite(Number(valorConfirmado))) {
    return res.status(400).json({ error: 'Confirme o valor pago pelo cliente (valorConfirmado).' });
  }
  if (!Array.isArray(itens)) {
    return res.status(400).json({ error: 'Informe os produtos usados em cada item (itens).' });
  }

  const declaracoes = new Map<number, DeclaracaoItem>();
  for (const d of itens) {
    const itemId = Number(d?.itemId);
    const produtos = Array.isArray(d?.produtos) ? d.produtos : [];
    if (!Number.isInteger(itemId) || declaracoes.has(itemId)) {
      return res.status(400).json({ error: 'itens contém um item inválido ou repetido.' });
    }
    const vistos = new Set<number>();
    for (const p of produtos) {
      const produtoId = Number(p?.produtoId);
      if (!Number.isInteger(produtoId) || vistos.has(produtoId)) {
        return res.status(400).json({ error: 'Produto inválido ou repetido no mesmo item.' });
      }
      if (!Number.isFinite(Number(p?.quantidade)) || Number(p.quantidade) <= 0) {
        return res.status(400).json({ error: 'A quantidade de cada produto usado deve ser maior que zero.' });
      }
      vistos.add(produtoId);
    }
    declaracoes.set(itemId, {
      itemId,
      semProdutos: d?.semProdutos === true,
      produtos: produtos.map((p: any) => ({ produtoId: Number(p.produtoId), quantidade: Number(p.quantidade) })),
    });
  }

  try {
    const tenantId = req.user!.tenantId;
    // Everything below commits or rolls back together, and the FOR UPDATE
    // row lock makes concurrent fechar/add-item requests on the same comanda
    // wait their turn — otherwise two simultaneous closes (double-click, two
    // recepção screens) each passed the status check and each recorded a
    // pagamento, generated comissões, and deducted estoque.
    await withTenantTransaction(tenantId, async (client) => {
      const comandaResult = await client.query(
        `SELECT status, valor_total, agendamento_id, desconto_tipo, desconto_entrada, desconto, valor_produtos, cliente_id
         FROM comandas WHERE id = $1 FOR UPDATE`,
        [req.params.id]
      );
      if (comandaResult.rows.length === 0) {
        throw new ErroComanda(404, 'Comanda não encontrada.');
      }
      const comanda = comandaResult.rows[0];
      if (comanda.status !== 'aberta') {
        throw new ErroComanda(400, 'Esta comanda já está fechada.');
      }

      if (!comanda.agendamento_id) {
        throw new ErroComanda(
          400,
          'Só é possível concluir um atendimento ligado a um agendamento (data e horário marcados).'
        );
      }
      const agResult = await client.query(`SELECT inicio, status FROM agendamentos WHERE id = $1 FOR UPDATE`, [
        comanda.agendamento_id,
      ]);
      const agendamento = agResult.rows[0];
      if (agendamento.status !== 'confirmado') {
        throw new ErroComanda(
          400,
          `O agendamento desta comanda está ${STATUS_AGENDAMENTO_LEGIVEL[agendamento.status] ?? agendamento.status}.`
        );
      }

      const itensResult = await client.query(
        `SELECT ci.id, ci.valor, ci.desconto_tipo, ci.desconto_entrada, ci.desconto_proprio, ci.usa_pacote, ci.servico_id, ci.cliente_assinatura_id,
                ci.profissional_id, p.comissao_percentual, s.nome_mostra AS servico_nome, s.sob_consulta, s.categoria,
                s.tipo AS servico_tipo, s.pacote_servico_id, s.pacote_cargas
         FROM comanda_itens ci
         JOIN profissionais p ON p.id = ci.profissional_id
         JOIN servicos s ON s.id = ci.servico_id
         WHERE ci.comanda_id = $1
         ORDER BY ci.id`,
        [req.params.id]
      );
      if (itensResult.rows.length === 0) {
        throw new ErroComanda(400, 'Não é possível fechar uma comanda sem itens.');
      }

      const semValor = itensResult.rows.find((i) => i.sob_consulta && Number(i.valor) <= 0);
      if (semValor) {
        throw new ErroComanda(400, `Defina o valor de "${semValor.servico_nome}" (preço sob consulta).`);
      }

      // Same for an item's R$ desconto whose (sob consulta) valor went down.
      const itemComDescontoDemais = itensResult.rows.find(
        (i) => i.desconto_tipo === 'valor' && centavos(i.desconto_entrada) > centavos(i.valor)
      );
      if (itemComDescontoDemais) {
        throw new ErroComanda(
          400,
          `O desconto de "${itemComDescontoDemais.servico_nome}" (R$ ${Number(itemComDescontoDemais.desconto_entrada).toFixed(2)}) é maior que o valor do serviço. Ajuste o desconto.`
        );
      }
      // A desconto em R$ given before an item was removed can end up bigger
      // than the bill; the database caps it, but closing like that would
      // hide the mistake.
      if (comanda.desconto_tipo === 'valor' && centavos(comanda.desconto_entrada) > centavos(comanda.valor_total)) {
        throw new ErroComanda(
          400,
          `O desconto (R$ ${Number(comanda.desconto_entrada).toFixed(2)}) é maior que o subtotal da comanda (R$ ${Number(comanda.valor_total).toFixed(2)}). Ajuste o desconto.`
        );
      }
      const valorServicos = centavos(comanda.valor_total) - centavos(comanda.desconto);
      const valorAPagar = valorServicos + centavos(comanda.valor_produtos);
      if (centavos(valorConfirmado) !== valorAPagar) {
        throw new ErroComanda(
          400,
          `O valor confirmado (R$ ${Number(valorConfirmado).toFixed(2)}) não confere com o total da comanda (R$ ${reais(valorAPagar)}). Recarregue a comanda e confira.`
        );
      }

      const idsDaComanda = new Set(itensResult.rows.map((i) => i.id));
      for (const itemId of declaracoes.keys()) {
        if (!idsDaComanda.has(itemId)) {
          throw new ErroComanda(400, 'itens contém um item que não pertence a esta comanda.');
        }
      }
      // Selling a pacote uses nothing from the estoque.
      for (const item of itensResult.rows) {
        if (item.servico_tipo === 'pacote' && !declaracoes.has(item.id)) {
          declaracoes.set(item.id, { itemId: item.id, semProdutos: true, produtos: [] });
        }
      }
      for (const item of itensResult.rows) {
        const d = declaracoes.get(item.id);
        if (!d || (!d.semProdutos && d.produtos.length === 0)) {
          throw new ErroComanda(
            400,
            `Informe os produtos usados em "${item.servico_nome}" ou marque "Nenhum produto usado".`
          );
        }
        if (d.semProdutos && d.produtos.length > 0) {
          throw new ErroComanda(400, `"${item.servico_nome}" não pode ter produtos e "Nenhum produto usado" ao mesmo tempo.`);
        }
      }

      const produtoIds = [...new Set([...declaracoes.values()].flatMap((d) => d.produtos.map((p) => p.produtoId)))];
      if (produtoIds.length) {
        const existentes = await client.query(`SELECT id FROM produtos WHERE id = ANY($1::int[])`, [produtoIds]);
        if (existentes.rows.length !== produtoIds.length) {
          throw new ErroComanda(400, 'Produto do estoque inválido.');
        }
      }

      // The confirmed list replaces the serviço's default snapshot, so what's
      // stored (and deducted below) is what was really used.
      for (const item of itensResult.rows) {
        const d = declaracoes.get(item.id)!;
        await client.query(`DELETE FROM comanda_item_produtos WHERE comanda_item_id = $1`, [item.id]);
        for (const p of d.produtos) {
          await client.query(
            `INSERT INTO comanda_item_produtos (salao_id, comanda_item_id, produto_id, quantidade_consumida)
             VALUES ($1, $2, $3, $4)`,
            [tenantId, item.id, p.produtoId, p.quantidade]
          );
        }
        await client.query(`UPDATE comanda_itens SET sem_produtos = $1 WHERE id = $2`, [d.semProdutos, item.id]);
      }

      // Gorjetas: só para profissionais desta unidade, ativos.
      const totalGorjetas = checkout.gorjetas.reduce((t, g) => t + g.valor, 0);
      for (const g of checkout.gorjetas) {
        const ok = await client.query(`SELECT 1 FROM profissionais WHERE id = $1 AND ativo`, [g.profissionalId]);
        if (!ok.rows[0]) throw new ErroComanda(400, 'Gorjeta para um profissional inválido.');
      }
      const pagamentos = fecharValores(checkout.pagamentos, valorAPagar + totalGorjetas);
      if (typeof pagamentos === 'string') throw new ErroComanda(400, pagamentos);

      // Pagamentos mistos: um registro por forma/pagador. Nothing to check in
      // the bank when nothing was paid (e.g. an atendimento paid entirely
      // with a pacote carga); Pix aguarda a conferência do extrato.
      const inseridos: PagamentoInserido[] = [];
      for (const p of pagamentos) {
        if (p.forma === 'cashback') {
          const erro = await usarCashback(client, tenantId, comanda.cliente_id, Number(req.params.id), p.valor);
          if (erro) throw new ErroComanda(400, erro);
        }
        const status = p.forma === 'pix' && p.valor > 0 ? 'aguardando_validacao' : 'confirmado';
        const { rows: [pg] } = await client.query(
          `INSERT INTO pagamentos (salao_id, tipo, comanda_id, forma, valor, status, validado_em, parcelas, bandeira, pagador_nome)
           VALUES ($1, 'fechamento', $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
          [tenantId, req.params.id, p.forma, reais(p.valor), status, status === 'confirmado' ? new Date() : null,
            p.parcelas, p.bandeira, p.pagadorNome]
        );
        inseridos.push({ ...p, id: pg.id });
      }
      for (const g of checkout.gorjetas) {
        await client.query(`INSERT INTO gorjetas (salao_id, comanda_id, profissional_id, valor) VALUES ($1, $2, $3, $4)`, [
          tenantId, req.params.id, g.profissionalId, reais(g.valor),
        ]);
      }
      const taxas = await carregarTaxas(client);
      const regras = await carregarRegras(client);
      const totalPago = pagamentos.reduce((t, p) => t + p.valor, 0);
      const taxaTotal = taxaTotalDosPagamentos(taxas, pagamentos);

      // The comanda's desconto is split across the itens in proportion to
      // their valor (net of each item's own desconto); each profissional's
      // commission is on their item net of both.
      const descontos = ratearDesconto(
        itensResult.rows.map((i) => centavos(i.valor) - centavos(i.desconto_proprio)),
        centavos(comanda.desconto)
      );
      const { rows: [{ cliente_id: clienteId }] } = await client.query(`SELECT cliente_id FROM comandas WHERE id = $1`, [
        req.params.id,
      ]);
      const liquidos = new Map<number, number>();
      for (const [indice, item] of itensResult.rows.entries()) {
        const descontoDoItem = centavos(item.desconto_proprio) + descontos[indice];
        liquidos.set(item.id, centavos(item.valor) - descontoDoItem);
        await client.query(`UPDATE comanda_itens SET desconto = $1 WHERE id = $2`, [reais(descontoDoItem), item.id]);
      }

      // Pacotes vendidos: viram saldo da cliente. valor_carga = o que ela
      // pagou pelo pacote (líquido) dividido pelas cargas.
      for (const item of itensResult.rows.filter((i) => i.servico_tipo === 'pacote')) {
        await client.query(
          `INSERT INTO cliente_pacotes (salao_id, cliente_id, pacote_id, servico_id, cargas_total, valor_carga, comanda_item_id)
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [tenantId, clienteId, item.servico_id, item.pacote_servico_id, item.pacote_cargas,
            reais(Math.round(liquidos.get(item.id)! / item.pacote_cargas)), item.id]
        );
      }

      // Itens pagos com pacote: cada um consome uma carga do pacote mais
      // antigo da cliente que ainda tem saldo para aquele serviço (FOR
      // UPDATE: dois fechamentos ao mesmo tempo não gastam a mesma carga).
      const valorCarga = new Map<number, number>();
      for (const item of itensResult.rows.filter((i) => i.usa_pacote)) {
        const pacote = await client.query(
          `SELECT cp.id, cp.valor_carga FROM cliente_pacotes cp
           WHERE cp.cliente_id = $1 AND cp.servico_id = $2
             AND cp.cargas_total > (SELECT count(*) FROM comanda_itens u WHERE u.cliente_pacote_id = cp.id)
           ORDER BY cp.criado_em, cp.id LIMIT 1 FOR UPDATE`,
          [clienteId, item.servico_id]
        );
        if (pacote.rows.length === 0) {
          throw new ErroComanda(400, `A cliente não tem mais cargas de pacote para "${item.servico_nome}". Cobre o serviço normalmente.`);
        }
        await client.query(`UPDATE comanda_itens SET cliente_pacote_id = $1 WHERE id = $2`, [pacote.rows[0].id, item.id]);
        valorCarga.set(item.id, centavos(pacote.rows[0].valor_carga));
      }

      // Comissões pelo motor de regras (comissoes/motor.ts): a venda do
      // pacote não gera comissão; cada atendimento pago com uma carga gera,
      // sobre o valor da carga, para quem atendeu. A parte da taxa da
      // maquininha que cabe aos serviços é rateada pelo que cada item pagou.
      // Sessão de assinatura: comissão sobre mensalidade / sessões do plano;
      // bloqueada por inadimplência não fecha.
      const valorSessao = new Map<number, number>();
      for (const item of itensResult.rows.filter((i) => i.cliente_assinatura_id)) {
        const { rows: [a] } = await client.query(
          `SELECT a.status, p.valor_mensal, p.sessoes_por_ciclo FROM cliente_assinaturas a
           JOIN planos_assinatura p ON p.id = a.plano_id WHERE a.id = $1`,
          [item.cliente_assinatura_id]
        );
        if (a.status === 'bloqueada') {
          throw new ErroComanda(403, 'A assinatura da cliente está bloqueada por inadimplência. Cobre o serviço normalmente ou regularize.');
        }
        valorSessao.set(item.id, Math.round(centavos(a.valor_mensal) / a.sessoes_por_ciclo));
      }
      const pagoServicos = Math.max(valorServicos, 0);
      const taxaDosServicos = totalPago > 0 ? Math.round((taxaTotal * pagoServicos) / totalPago) : 0;
      await gerarComissoesDosItens(
        client,
        tenantId,
        itensResult.rows.map((item) => ({
          itemId: item.id,
          profissionalId: item.profissional_id,
          servicoId: item.servico_id,
          categoria: item.categoria ?? null,
          percentualPadrao: Number(item.comissao_percentual),
          vendaDePacote: item.servico_tipo === 'pacote',
          base: item.usa_pacote
            ? valorCarga.get(item.id)!
            : item.cliente_assinatura_id
              ? valorSessao.get(item.id) ?? 0
              : liquidos.get(item.id)!,
          pagoNaComanda: item.usa_pacote || item.cliente_assinatura_id ? 0 : liquidos.get(item.id)!,
        })),
        taxaDosServicos,
        regras,
        pagoServicos
      );

      const itemIds = itensResult.rows.map((i) => i.id);
      // One consumo movimentação per produto (summed across itens), in
      // produto_id order so concurrent fechamentos lock produtos in the same
      // order. Saldo may go negative here on purpose: a fechamento records a
      // payment that already happened and must never be blocked by estoque.
      const consumoResult = await client.query(
        `SELECT produto_id, SUM(quantidade_consumida) AS quantidade
         FROM comanda_item_produtos WHERE comanda_item_id = ANY($1::int[])
         GROUP BY produto_id ORDER BY produto_id`,
        [itemIds]
      );
      for (const consumo of consumoResult.rows) {
        await registrarMovimentacao(client, tenantId, {
          produtoId: consumo.produto_id,
          tipo: 'consumo',
          delta: -Number(consumo.quantidade),
          usuarioId: req.user!.id,
          comandaId: Number(req.params.id),
        });
      }

      // Produtos de revenda (baixa tipo venda + comissão de venda), recebíveis
      // com taxa/prazo, cashback e split de pagamento.
      await fecharProdutosDaComanda(client, tenantId, Number(req.params.id), req.user!.id, regras, registrarMovimentacao);
      await gerarRecebiveis(client, tenantId, comanda.cliente_id, Number(req.params.id), inseridos, taxas);
      const pagoComCashback = pagamentos.filter((p) => p.forma === 'cashback').reduce((t, p) => t + p.valor, 0);
      await creditarCashback(client, tenantId, comanda.cliente_id, Number(req.params.id), Math.max(valorAPagar - pagoComCashback, 0));
      await gerarSplit(client, tenantId, Number(req.params.id), inseridos);

      await client.query(
        `UPDATE comandas SET status = 'fechada', fechada_em = now(), agendado_para = $2 WHERE id = $1`,
        [req.params.id, agendamento.inicio]
      );
      // Concludes every serviço of the atendimento, not just the first.
      await client.query(
        `UPDATE agendamentos SET status = 'concluido'
         WHERE id IN (${DO_MESMO_ATENDIMENTO_SQL('$1')}) AND status = 'confirmado'`,
        [comanda.agendamento_id]
      );
    });

    res.status(200).json({ ok: true });
  } catch (error) {
    if (error instanceof ErroComanda) {
      return res.status(error.httpStatus).json({ error: error.message });
    }
    console.error('[ERROR] Falha ao fechar comanda:', error);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};

const desfazerFinanceiro = async (client: PoolClient, tenantId: number, comandaId: number, acao: string) => {
  try {
    await desfazerFinanceiroDaComanda(client, tenantId, comandaId);
  } catch (e: any) {
    if (e?.message === 'GORJETA_PAGA') {
      throw new ErroComanda(400, `Uma gorjeta desta comanda já foi repassada. Desfaça o repasse antes de ${acao}.`);
    }
    throw e;
  }
};

// A comissão já paga de uma comanda bloqueia desfazer o fechamento dela: o
// gestor desfaz o pagamento em Receita e comissões antes, em vez de o
// repasse sumir em silêncio.
const garantirComissoesNaoPagas = async (client: PoolClient, comandaId: number, acao: string) => {
  const pagas = await client.query(
    `SELECT u.nome FROM comissoes cm
     JOIN comanda_itens ci ON ci.id = cm.comanda_item_id
     JOIN profissionais p ON p.id = cm.profissional_id
     JOIN usuarios u ON u.id = p.usuario_id
     WHERE ci.comanda_id = $1 AND cm.status = 'pago'`,
    [comandaId]
  );
  if (pagas.rows.length > 0) {
    throw new ErroComanda(
      400,
      `A comissão de ${pagas.rows[0].nome} desta comanda já foi paga. Desfaça o pagamento em Receita e comissões antes de ${acao}.`
    );
  }
};

// Uma NFS-e viva (na fila ou autorizada) amarra o fechamento: reabrir ou
// excluir mudaria valores que já foram (ou vão ser) declarados ao fisco.
// O gestor cancela a nota em Fiscal antes. Excluir exige que a comanda não
// tenha nota nenhuma, porque as canceladas/rejeitadas ficam guardadas como
// histórico fiscal ligadas a ela.
const garantirSemNotaFiscal = async (client: PoolClient, comandaId: number, acao: 'reabrir' | 'excluir') => {
  const { rows } = await client.query(
    `SELECT status FROM notas_fiscais WHERE comanda_id = $1 ${acao === 'reabrir' ? "AND status NOT IN ('rejeitada', 'erro', 'cancelada')" : ''}
     ORDER BY id LIMIT 1`,
    [comandaId]
  );
  if (!rows[0]) return;
  throw new ErroComanda(
    400,
    acao === 'reabrir'
      ? 'Esta comanda tem NFS-e emitida ou na fila. Cancele a nota em Fiscal antes de reabrir.'
      : 'Esta comanda tem nota fiscal registrada e fica guardada no histórico fiscal. Cancele a nota e reabra a comanda em vez de excluir.'
  );
};

// Devolve ao estoque o consumo líquido de uma comanda (lançado como ajuste,
// para o histórico continuar explicando o saldo). Líquido de tudo o que já
// foi lançado para ela, então uma comanda reaberta mais de uma vez nunca tem
// o consumo devolvido duas vezes.
const estornarEstoque = async (
  client: PoolClient,
  tenantId: number,
  comandaId: number,
  usuarioId: number,
  observacao: string
) => {
  const consumoResult = await client.query(
    `SELECT produto_id, SUM(quantidade) AS liquido FROM estoque_movimentacoes
     WHERE comanda_id = $1 GROUP BY produto_id HAVING SUM(quantidade) <> 0 ORDER BY produto_id`,
    [comandaId]
  );
  for (const consumo of consumoResult.rows) {
    await registrarMovimentacao(client, tenantId, {
      produtoId: consumo.produto_id,
      tipo: 'ajuste',
      delta: -Number(consumo.liquido),
      usuarioId,
      observacao,
      comandaId,
    });
  }
};

// Apaga uma comanda e tudo o que ela gerou, dentro da transação de quem
// chama (que já travou a comanda com FOR UPDATE): pagamentos dela, comissões,
// itens e o snapshot de produtos de cada item. Uma comanda fechada também
// devolve ao estoque o que consumiu; as movimentações (consumo e estorno,
// saldo líquido zero) ficam no histórico, só perdem o vínculo. Os
// agendamentos de origem não mudam aqui.
export const apagarComanda = async (
  client: PoolClient,
  tenantId: number,
  comandaId: number,
  usuarioId: number,
  observacaoEstorno: string
) => {
  await garantirComissoesNaoPagas(client, comandaId, 'excluir');
  await garantirSemNotaFiscal(client, comandaId, 'excluir');
  const bloqueioPacote = await desfazerPacotesDaComanda(client, comandaId);
  if (bloqueioPacote) throw new ErroComanda(400, bloqueioPacote);
  await desfazerFinanceiro(client, tenantId, comandaId, 'excluir');
  await client.query(`DELETE FROM comanda_produtos WHERE comanda_id = $1`, [comandaId]);
  await estornarEstoque(client, tenantId, comandaId, usuarioId, observacaoEstorno);
  await client.query(
    `DELETE FROM comissoes WHERE comanda_item_id IN (SELECT id FROM comanda_itens WHERE comanda_id = $1)
        OR comanda_produto_id IN (SELECT id FROM comanda_produtos WHERE comanda_id = $1)`,
    [comandaId]
  );
  await client.query(`DELETE FROM pagamentos WHERE comanda_id = $1`, [comandaId]);
  await client.query(
    `DELETE FROM comanda_item_produtos
     WHERE comanda_item_id IN (SELECT id FROM comanda_itens WHERE comanda_id = $1)`,
    [comandaId]
  );
  await client.query(`DELETE FROM comanda_itens WHERE comanda_id = $1`, [comandaId]);
  await client.query(`UPDATE estoque_movimentacoes SET comanda_id = NULL WHERE comanda_id = $1`, [comandaId]);
  await client.query(`DELETE FROM comandas WHERE id = $1`, [comandaId]);
};

// Exclui uma comanda (só gestão). Aberta: um fechamento pendente aberto por
// engano ou que nunca vai ser fechado; só tem itens, então é só apagar.
// Fechada: desfaz o fechamento inteiro (pagamento, comissões, baixa de
// estoque) e apaga a comanda; os agendamentos do atendimento voltam a
// confirmado, como num reabrir, porque concluído quer dizer "tem comanda
// fechada". Em ambos os casos o agendamento de origem pode ganhar uma
// comanda nova. Comissão já paga bloqueia, como no reabrir.
export const deleteComanda = async (req: Request, res: Response) => {
  try {
    const tenantId = req.user!.tenantId;
    const comandaId = Number(req.params.id);
    await withTenantTransaction(tenantId, async (client) => {
      // FOR UPDATE: serializes with a concurrent fecharComanda/addItemComanda,
      // so a comanda can't be closed (or gain an item) mid-delete.
      const comandaResult = await client.query(`SELECT status, agendamento_id FROM comandas WHERE id = $1 FOR UPDATE`, [
        comandaId,
      ]);
      if (comandaResult.rows.length === 0) {
        throw new ErroComanda(404, 'Comanda não encontrada.');
      }
      const comanda = comandaResult.rows[0];
      const { rows: pagos } = await client.query(`SELECT forma, valor, status FROM pagamentos WHERE comanda_id = $1`, [comandaId]);
      const { rows: itensApagados } = await client.query(`SELECT id, servico_id, profissional_id, valor FROM comanda_itens WHERE comanda_id = $1`, [comandaId]);
      await apagarComanda(client, tenantId, comandaId, req.user!.id, 'Estorno: fechamento excluído pela gestão');
      await auditar(client, req, {
        acao: comanda.status === 'fechada' ? 'excluiu_comanda_fechada_estorno' : 'excluiu_comanda',
        entidade: 'comanda',
        entidadeId: comandaId,
        detalhes: { status: comanda.status, pagamentos: pagos, itens: itensApagados },
      });
      if (comanda.status === 'fechada' && comanda.agendamento_id) {
        await client.query(
          `UPDATE agendamentos SET status = 'confirmado'
           WHERE id IN (${DO_MESMO_ATENDIMENTO_SQL('$1')}) AND status = 'concluido'`,
          [comanda.agendamento_id]
        );
      }
    });

    res.status(204).end();
  } catch (error) {
    if (error instanceof ErroComanda) {
      return res.status(error.httpStatus).json({ error: error.message });
    }
    console.error('[ERROR] Falha ao excluir comanda:', error);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};

// Reabre um fechamento (só gestão): desfaz tudo o que fecharComanda gravou,
// para a comanda poder ser corrigida e fechada de novo. Apaga o pagamento
// de fechamento e as comissões pendentes, devolve ao estoque o consumo
// líquido desta comanda (lançado como ajuste, para o histórico continuar
// explicando o saldo) e volta os agendamentos do atendimento a confirmado.
// Uma comissão já paga bloqueia: o gestor desfaz o pagamento dela antes,
// em Receita e comissões, em vez de o repasse sumir em silêncio.
export const reabrirComanda = async (req: Request, res: Response) => {
  try {
    const tenantId = req.user!.tenantId;
    await withTenantTransaction(tenantId, async (client) => {
      const comandaResult = await client.query(`SELECT status, agendamento_id FROM comandas WHERE id = $1 FOR UPDATE`, [
        req.params.id,
      ]);
      if (comandaResult.rows.length === 0) {
        throw new ErroComanda(404, 'Comanda não encontrada.');
      }
      const comanda = comandaResult.rows[0];
      if (comanda.status !== 'fechada') {
        throw new ErroComanda(400, 'Esta comanda já está aberta.');
      }
      // fecharComanda exige o agendamento; sem ele a comanda reaberta não
      // poderia mais ser fechada.
      if (!comanda.agendamento_id) {
        throw new ErroComanda(400, 'Esta comanda não está ligada a um agendamento e não poderia ser fechada de novo.');
      }

      await garantirComissoesNaoPagas(client, Number(req.params.id), 'reabrir');
      await garantirSemNotaFiscal(client, Number(req.params.id), 'reabrir');
      const bloqueioPacote = await desfazerPacotesDaComanda(client, req.params.id);
      if (bloqueioPacote) throw new ErroComanda(400, bloqueioPacote);

      await client.query(
        `DELETE FROM comissoes WHERE comanda_item_id IN (SELECT id FROM comanda_itens WHERE comanda_id = $1)
        OR comanda_produto_id IN (SELECT id FROM comanda_produtos WHERE comanda_id = $1)`,
        [req.params.id]
      );
      await desfazerFinanceiro(client, tenantId, Number(req.params.id), 'reabrir');
      const { rows: estornados } = await client.query(
        `SELECT forma, valor, status FROM pagamentos WHERE comanda_id = $1 AND tipo = 'fechamento'`, [req.params.id]);
      await client.query(`DELETE FROM pagamentos WHERE comanda_id = $1 AND tipo = 'fechamento'`, [req.params.id]);
      await auditar(client, req, {
        acao: 'estornou_pagamento_reabriu_comanda',
        entidade: 'comanda',
        entidadeId: req.params.id,
        detalhes: { pagamentosEstornados: estornados },
      });

      await estornarEstoque(client, tenantId, Number(req.params.id), req.user!.id, 'Estorno: comanda reaberta pela gestão');

      await client.query(
        `UPDATE comandas SET status = 'aberta', fechada_em = NULL, agendado_para = NULL WHERE id = $1`,
        [req.params.id]
      );
      await client.query(
        `UPDATE agendamentos SET status = 'confirmado'
         WHERE id IN (${DO_MESMO_ATENDIMENTO_SQL('$1')}) AND status = 'concluido'`,
        [comanda.agendamento_id]
      );
    });

    res.json({ ok: true });
  } catch (error) {
    if (error instanceof ErroComanda) {
      return res.status(error.httpStatus).json({ error: error.message });
    }
    console.error('[ERROR] Falha ao reabrir comanda:', error);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};

const recalcularProdutos = async (client: PoolClient, comandaId: unknown) => {
  await client.query(
    `UPDATE comandas SET valor_produtos =
       (SELECT COALESCE(SUM(round(quantidade * valor_unitario, 2)), 0) FROM comanda_produtos WHERE comanda_id = $1)
     WHERE id = $1`,
    [comandaId]
  );
};

// Produto de revenda na mesma comanda dos serviços: por id, SKU ou código
// de barras (leitor). Preço = preco_venda do produto, salvo se informado.
export const addProdutoComanda = async (req: Request, res: Response) => {
  const { produtoId, codigo, profissionalId } = req.body ?? {};
  const quantidade = Number(req.body?.quantidade ?? 1);
  if (!Number.isFinite(quantidade) || quantidade <= 0) {
    return res.status(400).json({ error: 'Informe uma quantidade maior que zero.' });
  }
  try {
    const id = await withTenantTransaction(req.user!.tenantId, async (client) => {
      const comanda = await client.query(`SELECT status FROM comandas WHERE id = $1 FOR UPDATE`, [req.params.id]);
      if (!comanda.rows[0]) throw new ErroComanda(404, 'Comanda não encontrada.');
      if (comanda.rows[0].status !== 'aberta') throw new ErroComanda(400, 'Esta comanda já está fechada.');
      const prod = await client.query(
        `SELECT id, preco_venda, tipo FROM produtos
         WHERE ativo AND (id = $1 OR ($2::text IS NOT NULL AND (sku = $2 OR codigo_barras = $2)))
         ORDER BY id LIMIT 1`,
        [Number.isInteger(Number(produtoId)) ? Number(produtoId) : null, codigo ? String(codigo) : null]
      );
      const p = prod.rows[0];
      if (!p) throw new ErroComanda(404, 'Produto não encontrado.');
      if (p.tipo === 'insumo') throw new ErroComanda(400, 'Este produto é só de uso interno (insumo), não é vendido.');
      const valorUnitario = req.body?.valorUnitario !== undefined ? Number(req.body.valorUnitario) : Number(p.preco_venda);
      if (!Number.isFinite(valorUnitario) || valorUnitario < 0) {
        throw new ErroComanda(400, 'Defina o preço de venda do produto no Estoque.');
      }
      const r = await client.query(
        `INSERT INTO comanda_produtos (salao_id, comanda_id, produto_id, quantidade, valor_unitario, profissional_id)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
        [req.user!.tenantId, req.params.id, p.id, quantidade, valorUnitario, profissionalId ?? null]
      );
      await recalcularProdutos(client, req.params.id);
      return r.rows[0].id;
    });
    res.status(201).json({ id });
  } catch (error) {
    if (error instanceof ErroComanda) return res.status(error.httpStatus).json({ error: error.message });
    console.error('[ERROR] Falha ao adicionar produto na comanda:', error);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};

export const removeProdutoComanda = async (req: Request, res: Response) => {
  try {
    await withTenantTransaction(req.user!.tenantId, async (client) => {
      const comanda = await client.query(`SELECT status FROM comandas WHERE id = $1 FOR UPDATE`, [req.params.id]);
      if (!comanda.rows[0]) throw new ErroComanda(404, 'Comanda não encontrada.');
      if (comanda.rows[0].status !== 'aberta') throw new ErroComanda(400, 'Esta comanda já está fechada.');
      const del = await client.query(
        `DELETE FROM comanda_produtos WHERE id = $1 AND comanda_id = $2 RETURNING produto_id, quantidade, valor_unitario`,
        [req.params.produtoVendaId, req.params.id]
      );
      if (!del.rows[0]) throw new ErroComanda(404, 'Produto não encontrado nesta comanda.');
      await recalcularProdutos(client, req.params.id);
      await auditar(client, req, { acao: 'excluiu_produto_comanda', entidade: 'comanda', entidadeId: req.params.id, detalhes: del.rows[0] });
    });
    res.status(204).end();
  } catch (error) {
    if (error instanceof ErroComanda) return res.status(error.httpStatus).json({ error: error.message });
    console.error('[ERROR] Falha ao remover produto da comanda:', error);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};
