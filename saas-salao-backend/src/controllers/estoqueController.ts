import { Request, Response } from 'express';
import { PoolClient } from 'pg';
import { queryWithTenant, withTenantTransaction } from '../config/db';

const COLUNAS_PRODUTO = `id, nome, unidade, quantidade_atual, quantidade_minima, ativo, tipo, sku, codigo_barras,
  unidade_compra, fator_conversao, custo_unitario, preco_venda, controla_validade, ncm`;

// Thrown inside a withTenantTransaction callback to roll back and answer
// with a 4xx instead of the generic 500.
class ErroEstoque extends Error {
  constructor(public httpStatus: number, message: string) {
    super(message);
  }
}

export type TipoMovimentacao = 'entrada' | 'saida' | 'ajuste' | 'consumo' | 'venda' | 'inventario' | 'compra';

// Every change to produtos.quantidade_atual goes through here (or through
// fecharComanda's consumo, which calls it too), so estoque_movimentacoes
// always explains the current saldo. The caller must already hold the
// produto row lock (SELECT … FOR UPDATE) or be applying a delta in one
// UPDATE, so saldo_apos matches what was actually written.
export const registrarMovimentacao = async (
  client: PoolClient,
  tenantId: number,
  mov: {
    produtoId: number;
    tipo: TipoMovimentacao;
    delta: number;
    usuarioId: number | null;
    observacao?: string | null;
    comandaId?: number | null;
  }
) => {
  const atualizado = await client.query(
    `UPDATE produtos SET quantidade_atual = quantidade_atual + $1 WHERE id = $2 RETURNING ${COLUNAS_PRODUTO}`,
    [mov.delta, mov.produtoId]
  );
  const produto = atualizado.rows[0];
  // Saída de produto com validade: consome os lotes que vencem antes (FEFO).
  if (mov.delta < 0 && produto.controla_validade) {
    let falta = -mov.delta;
    const { rows: lotes } = await client.query(
      `SELECT id, quantidade FROM estoque_lotes WHERE produto_id = $1 AND quantidade > 0
       ORDER BY validade NULLS LAST, id FOR UPDATE`,
      [mov.produtoId]
    );
    for (const l of lotes) {
      if (falta <= 0) break;
      const usa = Math.min(falta, Number(l.quantidade));
      await client.query(`UPDATE estoque_lotes SET quantidade = quantidade - $2 WHERE id = $1`, [l.id, usa]);
      falta -= usa;
    }
  }
  await client.query(
    `INSERT INTO estoque_movimentacoes (salao_id, produto_id, tipo, quantidade, saldo_apos, observacao, comanda_id, usuario_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [
      tenantId,
      mov.produtoId,
      mov.tipo,
      mov.delta,
      produto.quantidade_atual,
      mov.observacao ?? null,
      mov.comandaId ?? null,
      mov.usuarioId,
    ]
  );
  return produto;
};

const numeroValido = (valor: unknown) =>
  valor !== null && valor !== undefined && valor !== '' && Number.isFinite(Number(valor));

export const listProdutos = async (req: Request, res: Response) => {
  try {
    const incluirInativos = req.query.incluirInativos === 'true';
    const result = await queryWithTenant(
      req.user!.tenantId,
      `SELECT ${COLUNAS_PRODUTO}
       FROM produtos
       WHERE ativo = true OR $1 = true
       ORDER BY nome`,
      [incluirInativos]
    );
    res.json(result.rows);
  } catch (error) {
    console.error('[ERROR] Falha ao listar produtos:', error);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};

export const createProduto = async (req: Request, res: Response) => {
  const { nome, unidade, quantidadeAtual, quantidadeMinima } = req.body;

  if (!nome?.trim()) {
    return res.status(400).json({ error: 'nome é obrigatório.' });
  }
  if ((quantidadeAtual != null && !numeroValido(quantidadeAtual)) || Number(quantidadeAtual ?? 0) < 0) {
    return res.status(400).json({ error: 'quantidadeAtual deve ser um número maior ou igual a zero.' });
  }

  try {
    const tenantId = req.user!.tenantId;
    const inicial = Number(quantidadeAtual ?? 0);
    const produto = await withTenantTransaction(tenantId, async (client) => {
      const result = await client.query(
        `INSERT INTO produtos (salao_id, nome, unidade, quantidade_atual, quantidade_minima)
         VALUES ($1, $2, $3, 0, $4)
         RETURNING ${COLUNAS_PRODUTO}`,
        [tenantId, nome.trim(), unidade?.trim() || 'un', quantidadeMinima ?? 0]
      );
      if (inicial === 0) return result.rows[0];
      return registrarMovimentacao(client, tenantId, {
        produtoId: result.rows[0].id,
        tipo: 'entrada',
        delta: inicial,
        usuarioId: req.user!.id,
        observacao: 'Estoque inicial',
      });
    });
    res.status(201).json(produto);
  } catch (error) {
    console.error('[ERROR] Falha ao criar produto:', error);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};

// quantidadeAtual is still accepted here for compatibility, but a change to
// it is logged as an 'ajuste' movimentação like any other — the Estoque
// screen itself moves stock only through POST /:id/movimentacoes.
export const updateProduto = async (req: Request, res: Response) => {
  const { nome, unidade, quantidadeAtual, quantidadeMinima, ativo } = req.body;

  if (quantidadeAtual != null && (!numeroValido(quantidadeAtual) || Number(quantidadeAtual) < 0)) {
    return res.status(400).json({ error: 'quantidadeAtual deve ser um número maior ou igual a zero.' });
  }

  try {
    const tenantId = req.user!.tenantId;
    const produto = await withTenantTransaction(tenantId, async (client) => {
      const result = await client.query(
        `UPDATE produtos SET
           nome = COALESCE($1, nome),
           unidade = COALESCE($2, unidade),
           quantidade_minima = COALESCE($3, quantidade_minima),
           ativo = COALESCE($4, ativo)
         WHERE id = $5
         RETURNING ${COLUNAS_PRODUTO}`,
        [nome, unidade, quantidadeMinima, ativo, req.params.id]
      );
      if (result.rows.length === 0) {
        throw new ErroEstoque(404, 'Produto não encontrado.');
      }
      const atual = result.rows[0];
      if (quantidadeAtual == null) return atual;

      const delta = Number(quantidadeAtual) - Number(atual.quantidade_atual);
      if (delta === 0) return atual;
      return registrarMovimentacao(client, tenantId, {
        produtoId: atual.id,
        tipo: 'ajuste',
        delta,
        usuarioId: req.user!.id,
        observacao: 'Ajuste na edição do produto',
      });
    });
    res.json(produto);
  } catch (error) {
    if (error instanceof ErroEstoque) {
      return res.status(error.httpStatus).json({ error: error.message });
    }
    console.error('[ERROR] Falha ao atualizar produto:', error);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};

export const deactivateProduto = async (req: Request, res: Response) => {
  try {
    const result = await queryWithTenant(
      req.user!.tenantId,
      `UPDATE produtos SET ativo = false WHERE id = $1 RETURNING id`,
      [req.params.id]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Produto não encontrado.' });
    }
    res.status(204).send();
  } catch (error) {
    console.error('[ERROR] Falha ao desativar produto:', error);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};

// Registra uma movimentação manual:
// - entrada: compra/recebimento, soma `quantidade` ao saldo
// - saida: perda, uso interno, vencido — subtrai `quantidade` (não pode
//   deixar o saldo negativo)
// - ajuste: contagem física — `quantidade` é o novo saldo contado
// 'consumo' é exclusivo do fechamento de comanda e não pode ser lançado à mão.
export const createMovimentacao = async (req: Request, res: Response) => {
  const { tipo, quantidade, observacao } = req.body;

  if (!['entrada', 'saida', 'ajuste'].includes(tipo)) {
    return res.status(400).json({ error: 'tipo deve ser entrada, saida ou ajuste.' });
  }
  if (!numeroValido(quantidade)) {
    return res.status(400).json({ error: 'quantidade é obrigatória.' });
  }
  const qtd = Number(quantidade);
  if (tipo === 'ajuste' ? qtd < 0 : qtd <= 0) {
    return res.status(400).json({
      error: tipo === 'ajuste' ? 'A quantidade contada não pode ser negativa.' : 'A quantidade deve ser maior que zero.',
    });
  }

  try {
    const tenantId = req.user!.tenantId;
    const resultado = await withTenantTransaction(tenantId, async (client) => {
      // Row lock: concurrent movimentações on the same produto queue up, so a
      // saída's saldo check and an ajuste's delta use the saldo they'll write over.
      const atualResult = await client.query(
        `SELECT quantidade_atual, unidade FROM produtos WHERE id = $1 FOR UPDATE`,
        [req.params.id]
      );
      if (atualResult.rows.length === 0) {
        throw new ErroEstoque(404, 'Produto não encontrado.');
      }
      const saldo = Number(atualResult.rows[0].quantidade_atual);

      let delta: number;
      if (tipo === 'entrada') {
        delta = qtd;
      } else if (tipo === 'saida') {
        if (qtd > saldo) {
          throw new ErroEstoque(
            400,
            `Saída maior que o estoque atual (${saldo} ${atualResult.rows[0].unidade}).`
          );
        }
        delta = -qtd;
      } else {
        delta = qtd - saldo;
        if (delta === 0) {
          throw new ErroEstoque(400, 'A contagem é igual ao saldo atual; nada a ajustar.');
        }
      }

      return registrarMovimentacao(client, tenantId, {
        produtoId: Number(req.params.id),
        tipo,
        delta,
        usuarioId: req.user!.id,
        observacao: typeof observacao === 'string' && observacao.trim() ? observacao.trim() : null,
      });
    });
    res.status(201).json(resultado);
  } catch (error) {
    if (error instanceof ErroEstoque) {
      return res.status(error.httpStatus).json({ error: error.message });
    }
    console.error('[ERROR] Falha ao registrar movimentação de estoque:', error);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};

export const listMovimentacoes = async (req: Request, res: Response) => {
  const produtoId = req.query.produtoId ? Number(req.query.produtoId) : null;
  if (produtoId !== null && !Number.isInteger(produtoId)) {
    return res.status(400).json({ error: 'produtoId inválido.' });
  }
  const limite = Math.min(Math.max(Number(req.query.limite) || 50, 1), 200);

  try {
    const result = await queryWithTenant(
      req.user!.tenantId,
      `SELECT m.id, m.tipo, m.quantidade, m.saldo_apos, m.observacao, m.comanda_id, m.criado_em,
              p.id AS produto_id, p.nome AS produto_nome, p.unidade,
              u.nome AS usuario_nome,
              c.nome AS cliente_nome
       FROM estoque_movimentacoes m
       JOIN produtos p ON p.id = m.produto_id
       LEFT JOIN usuarios u ON u.id = m.usuario_id
       LEFT JOIN comandas co ON co.id = m.comanda_id
       LEFT JOIN clientes c ON c.id = co.cliente_id
       WHERE ($1::int IS NULL OR m.produto_id = $1)
       ORDER BY m.criado_em DESC, m.id DESC
       LIMIT $2`,
      [produtoId, limite]
    );
    res.json(
      result.rows.map((r) => ({
        id: r.id,
        tipo: r.tipo,
        quantidade: Number(r.quantidade),
        saldoApos: Number(r.saldo_apos),
        observacao: r.observacao,
        criadoEm: r.criado_em,
        produto: { id: r.produto_id, nome: r.produto_nome, unidade: r.unidade },
        usuarioNome: r.usuario_nome,
        comanda: r.comanda_id ? { id: r.comanda_id, clienteNome: r.cliente_nome } : null,
      }))
    );
  } catch (error) {
    console.error('[ERROR] Falha ao listar movimentações de estoque:', error);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};
