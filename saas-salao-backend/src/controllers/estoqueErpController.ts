import { Request, Response } from 'express';
import { PoolClient } from 'pg';
import { queryWithTenant, withTenantTransaction } from '../config/db';
import { auditar } from '../auditoria/auditoria';
import { temPermissao } from '../auth/permissoes';
import { registrarMovimentacao } from './estoqueController';
import { custoMedio, paraUnidadeBase } from '../estoque/unidades';
import { ErroNfe, lerNfe, Nfe } from '../estoque/nfe';

// Estoque híbrido do ERP: insumos fracionados (ficha técnica com conversão
// de unidades e custo real do procedimento) + revenda (SKU, código de
// barras, mínimo, validade/lotes, inventário) + compras por XML de NF-e.

const n = (v: unknown) => Number(v ?? 0);
const DATA = /^\d{4}-\d{2}-\d{2}$/;
class ErroErp extends Error {
  constructor(public httpStatus: number, message: string) {
    super(message);
  }
}
const falha = (res: Response, e: any, msg: string) => {
  if (e instanceof ErroErp) return res.status(e.httpStatus).json({ error: e.message });
  if (e instanceof ErroNfe) return res.status(400).json({ error: e.message });
  if (e?.code === '23505') return res.status(409).json({ error: 'Já existe um registro com este SKU, código de barras ou chave.' });
  console.error(`[ERROR] ${msg}:`, e);
  res.status(500).json({ error: 'Erro interno no servidor.' });
};

const TIPOS = ['insumo', 'revenda', 'ambos'];

// Dados de ERP do produto (tipo, SKU, EAN, unidade de compra/fator, custo,
// preço, validade). Mudança de custo/preço exige permissão e fica auditada.
export const setDadosProduto = async (req: Request, res: Response) => {
  const b = req.body ?? {};
  if (b.tipo !== undefined && !TIPOS.includes(b.tipo)) return res.status(400).json({ error: 'tipo deve ser insumo, revenda ou ambos.' });
  if (b.fatorConversao !== undefined && !(Number(b.fatorConversao) > 0)) return res.status(400).json({ error: 'fatorConversao deve ser maior que zero.' });
  if ((b.precoVenda !== undefined || b.custoUnitario !== undefined) && !temPermissao(req.user, 'preco.editar')) {
    return res.status(403).json({ error: 'Seu perfil não altera preço nem custo.' });
  }
  try {
    const out = await withTenantTransaction(req.user!.tenantId, async (client) => {
      const { rows: [antes] } = await client.query(`SELECT preco_venda, custo_unitario FROM produtos WHERE id = $1`, [req.params.id]);
      if (!antes) throw new ErroErp(404, 'Produto não encontrado.');
      const { rows: [p] } = await client.query(
        `UPDATE produtos SET tipo = COALESCE($2, tipo), sku = CASE WHEN $3::boolean THEN $4 ELSE sku END,
           codigo_barras = CASE WHEN $5::boolean THEN $6 ELSE codigo_barras END,
           unidade_compra = COALESCE($7, unidade_compra), fator_conversao = COALESCE($8, fator_conversao),
           custo_unitario = COALESCE($9, custo_unitario), preco_venda = COALESCE($10, preco_venda),
           controla_validade = COALESCE($11, controla_validade), ncm = COALESCE($12, ncm)
         WHERE id = $1 RETURNING *`,
        [req.params.id, b.tipo ?? null, b.sku !== undefined, b.sku || null, b.codigoBarras !== undefined, b.codigoBarras || null,
          b.unidadeCompra ?? null, b.fatorConversao ?? null, b.custoUnitario ?? null, b.precoVenda ?? null,
          typeof b.controlaValidade === 'boolean' ? b.controlaValidade : null, b.ncm ?? null]
      );
      if ((b.precoVenda !== undefined && n(antes.preco_venda) !== n(b.precoVenda)) || (b.custoUnitario !== undefined && n(antes.custo_unitario) !== n(b.custoUnitario))) {
        await auditar(client, req, {
          acao: 'alterou_preco_produto',
          entidade: 'produto',
          entidadeId: req.params.id,
          detalhes: { precoVenda: { de: antes.preco_venda, para: b.precoVenda ?? antes.preco_venda }, custoUnitario: { de: antes.custo_unitario, para: b.custoUnitario ?? antes.custo_unitario } },
        });
      }
      return p;
    });
    res.json(out);
  } catch (e) {
    falha(res, e, 'Falha ao salvar dados do produto');
  }
};

const entradaNoEstoque = async (
  client: PoolClient,
  tenantId: number,
  usuarioId: number,
  produtoId: number,
  quantidadeBase: number,
  custoTotal: number,
  extra: { lote?: string | null; validade?: string | null; notaId?: number | null; tipo?: 'entrada' | 'compra'; observacao?: string }
) => {
  const { rows: [p] } = await client.query(`SELECT quantidade_atual, custo_unitario FROM produtos WHERE id = $1 FOR UPDATE`, [produtoId]);
  const novoCusto = custoMedio(n(p.quantidade_atual), n(p.custo_unitario), quantidadeBase, custoTotal);
  await client.query(`UPDATE produtos SET custo_unitario = $2 WHERE id = $1`, [produtoId, novoCusto.toFixed(4)]);
  await registrarMovimentacao(client, tenantId, {
    produtoId,
    tipo: extra.tipo ?? 'entrada',
    delta: quantidadeBase,
    usuarioId,
    observacao: extra.observacao ?? null,
  });
  if (extra.lote || extra.validade) {
    await client.query(
      `INSERT INTO estoque_lotes (salao_id, produto_id, lote, validade, quantidade, nota_entrada_id) VALUES ($1, $2, $3, $4, $5, $6)`,
      [tenantId, produtoId, extra.lote ?? null, extra.validade ?? null, quantidadeBase, extra.notaId ?? null]
    );
  }
};

// Entrada manual na unidade de compra (ou qualquer unidade conversível):
// ex.: 2 tubos de 60 g -> +120 g, com custo médio ponderado atualizado.
export const entradaProduto = async (req: Request, res: Response) => {
  const { quantidade, unidade, custoTotal, lote, validade } = req.body ?? {};
  if (!(Number(quantidade) > 0)) return res.status(400).json({ error: 'Informe a quantidade.' });
  if (validade && !DATA.test(String(validade))) return res.status(400).json({ error: 'validade deve ser YYYY-MM-DD.' });
  try {
    const r = await withTenantTransaction(req.user!.tenantId, async (client) => {
      const { rows: [p] } = await client.query(`SELECT * FROM produtos WHERE id = $1`, [req.params.id]);
      if (!p) throw new ErroErp(404, 'Produto não encontrado.');
      const base = paraUnidadeBase(Number(quantidade), unidade ?? p.unidade, p);
      if (base === null) throw new ErroErp(400, `Não sei converter ${unidade} para ${p.unidade}. Cadastre a unidade de compra e o fator.`);
      await entradaNoEstoque(client, req.user!.tenantId, req.user!.id, p.id, base, n(custoTotal), {
        lote, validade, observacao: `Entrada de ${quantidade} ${unidade ?? p.unidade}`,
      });
      return { quantidadeBase: base, unidade: p.unidade };
    });
    res.status(201).json(r);
  } catch (e) {
    falha(res, e, 'Falha na entrada de estoque');
  }
};

// Alertas: abaixo do mínimo e lotes vencendo em N dias (ou vencidos).
export const alertasEstoque = async (req: Request, res: Response) => {
  const dias = Math.min(Math.max(Number(req.query.dias) || 30, 1), 365);
  try {
    const [minimo, validade] = await Promise.all([
      queryWithTenant(
        req.user!.tenantId,
        `SELECT id, nome, sku, unidade, quantidade_atual, quantidade_minima FROM produtos
         WHERE ativo AND quantidade_atual <= quantidade_minima ORDER BY nome`
      ),
      queryWithTenant(
        req.user!.tenantId,
        `SELECT l.id, l.lote, l.validade, l.quantidade, p.id AS produto_id, p.nome, p.unidade,
                (l.validade - current_date) AS dias_restantes
         FROM estoque_lotes l JOIN produtos p ON p.id = l.produto_id
         WHERE l.quantidade > 0 AND l.validade IS NOT NULL AND l.validade <= current_date + $1::int
         ORDER BY l.validade`,
        [dias]
      ),
    ]);
    res.json({
      abaixoDoMinimo: minimo.rows.map((p) => ({ id: p.id, nome: p.nome, sku: p.sku, unidade: p.unidade, quantidadeAtual: n(p.quantidade_atual), quantidadeMinima: n(p.quantidade_minima) })),
      validade: validade.rows.map((l) => ({
        loteId: l.id, produtoId: l.produto_id, produto: l.nome, lote: l.lote, validade: l.validade, quantidade: n(l.quantidade),
        unidade: l.unidade, diasRestantes: l.dias_restantes, vencido: l.dias_restantes < 0,
      })),
    });
  } catch (e) {
    falha(res, e, 'Falha ao montar alertas de estoque');
  }
};

// Ficha técnica: composição de insumos por serviço, custo real e alerta
// quando o custo passa do limite (% do preço) configurado na unidade.
export const listFichas = async (req: Request, res: Response) => {
  try {
    const { rows } = await queryWithTenant(
      req.user!.tenantId,
      `SELECT s.id, s.nome_mostra, s.valor,
         (SELECT alerta_custo_insumo_percentual FROM saloes WHERE id = s.salao_id) AS limite,
         COALESCE(json_agg(json_build_object('produtoId', p.id, 'produto', p.nome, 'quantidade', sp.quantidade_consumida,
           'unidade', p.unidade, 'custoUnitario', p.custo_unitario, 'custo', round(sp.quantidade_consumida * p.custo_unitario, 2))
           ORDER BY p.nome) FILTER (WHERE p.id IS NOT NULL), '[]') AS itens,
         COALESCE(SUM(sp.quantidade_consumida * p.custo_unitario), 0) AS custo
       FROM servicos s LEFT JOIN servico_produtos sp ON sp.servico_id = s.id LEFT JOIN produtos p ON p.id = sp.produto_id
       WHERE s.removido_em IS NULL AND s.tipo = 'servico'
       GROUP BY s.id ORDER BY s.nome_mostra`
    );
    res.json(
      rows.map((s) => {
        const custo = Math.round(n(s.custo) * 100) / 100;
        const pct = n(s.valor) > 0 ? (custo / n(s.valor)) * 100 : null;
        return {
          servicoId: s.id, servico: s.nome_mostra, preco: n(s.valor), custoInsumos: custo,
          percentualCusto: pct === null ? null : Math.round(pct * 10) / 10, margem: Math.round((n(s.valor) - custo) * 100) / 100,
          alerta: pct !== null && pct > n(s.limite), limitePercentual: n(s.limite),
          itens: s.itens.map((i: any) => ({ ...i, quantidade: n(i.quantidade), custoUnitario: n(i.custoUnitario), custo: n(i.custo) })),
        };
      })
    );
  } catch (e) {
    falha(res, e, 'Falha ao listar fichas técnicas');
  }
};

// Grava a ficha de um serviço aceitando qualquer unidade conversível
// (ex.: 30 g de coloração, 0,045 l de oxidante -> 45 ml).
export const setFicha = async (req: Request, res: Response) => {
  const itens = Array.isArray(req.body?.itens) ? req.body.itens : null;
  if (!itens) return res.status(400).json({ error: 'Envie itens: [{ produtoId, quantidade, unidade }].' });
  try {
    const out = await withTenantTransaction(req.user!.tenantId, async (client) => {
      const s = await client.query(`SELECT id FROM servicos WHERE id = $1 AND removido_em IS NULL`, [req.params.servicoId]);
      if (!s.rows[0]) throw new ErroErp(404, 'Serviço não encontrado.');
      await client.query(`DELETE FROM servico_produtos WHERE servico_id = $1`, [req.params.servicoId]);
      const gravados = [];
      for (const i of itens) {
        const { rows: [p] } = await client.query(`SELECT * FROM produtos WHERE id = $1 AND ativo`, [i?.produtoId]);
        if (!p) throw new ErroErp(400, 'Produto inválido na ficha.');
        const base = paraUnidadeBase(Number(i.quantidade), i.unidade ?? p.unidade, p);
        if (base === null || !(base > 0)) throw new ErroErp(400, `Quantidade/unidade inválida para ${p.nome} (baixa em ${p.unidade}).`);
        await client.query(
          `INSERT INTO servico_produtos (salao_id, servico_id, produto_id, quantidade_consumida) VALUES ($1, $2, $3, $4)`,
          [req.user!.tenantId, req.params.servicoId, p.id, base.toFixed(2)]
        );
        gravados.push({ produtoId: p.id, quantidade: Math.round(base * 100) / 100, unidade: p.unidade });
      }
      await auditar(client, req, { acao: 'alterou_ficha_tecnica', entidade: 'servico', entidadeId: req.params.servicoId, detalhes: { itens: gravados } });
      return gravados;
    });
    res.json({ itens: out });
  } catch (e: any) {
    if (e?.code === '23505') return res.status(400).json({ error: 'Produto repetido na ficha.' });
    falha(res, e, 'Falha ao salvar ficha técnica');
  }
};

// ---------- Inventário periódico ----------

export const abrirInventario = async (req: Request, res: Response) => {
  try {
    const id = await withTenantTransaction(req.user!.tenantId, async (client) => {
      const { rows: [inv] } = await client.query(
        `INSERT INTO inventarios (salao_id, observacao, criado_por) VALUES ($1, $2, $3) RETURNING id`,
        [req.user!.tenantId, req.body?.observacao ?? null, req.user!.id]
      );
      await client.query(
        `INSERT INTO inventario_itens (salao_id, inventario_id, produto_id, quantidade_sistema)
         SELECT $1, $2, id, quantidade_atual FROM produtos WHERE ativo`,
        [req.user!.tenantId, inv.id]
      );
      return inv.id;
    });
    res.status(201).json({ id });
  } catch (e: any) {
    if (e?.code === '23505') return res.status(409).json({ error: 'Já existe um inventário aberto.' });
    falha(res, e, 'Falha ao abrir inventário');
  }
};

export const getInventario = async (req: Request, res: Response) => {
  try {
    const [inv, itens] = await Promise.all([
      queryWithTenant(req.user!.tenantId, `SELECT * FROM inventarios WHERE id = $1`, [req.params.id]),
      queryWithTenant(
        req.user!.tenantId,
        `SELECT ii.produto_id, p.nome, p.sku, p.codigo_barras, p.unidade, ii.quantidade_sistema, ii.quantidade_contada, p.custo_unitario
         FROM inventario_itens ii JOIN produtos p ON p.id = ii.produto_id WHERE ii.inventario_id = $1 ORDER BY p.nome`,
        [req.params.id]
      ),
    ]);
    if (!inv.rows[0]) return res.status(404).json({ error: 'Inventário não encontrado.' });
    const linhas = itens.rows.map((i) => {
      const diferenca = i.quantidade_contada === null ? null : n(i.quantidade_contada) - n(i.quantidade_sistema);
      return {
        produtoId: i.produto_id, nome: i.nome, sku: i.sku, codigoBarras: i.codigo_barras, unidade: i.unidade,
        quantidadeSistema: n(i.quantidade_sistema), quantidadeContada: i.quantidade_contada === null ? null : n(i.quantidade_contada),
        diferenca, valorDiferenca: diferenca === null ? null : Math.round(diferenca * n(i.custo_unitario) * 100) / 100,
      };
    });
    res.json({ id: inv.rows[0].id, status: inv.rows[0].status, criadoEm: inv.rows[0].criado_em, fechadoEm: inv.rows[0].fechado_em, itens: linhas });
  } catch (e) {
    falha(res, e, 'Falha ao ler inventário');
  }
};

export const contarInventario = async (req: Request, res: Response) => {
  const contagens = Array.isArray(req.body?.contagens) ? req.body.contagens : null;
  if (!contagens || contagens.some((c: any) => !(Number(c?.quantidade) >= 0))) {
    return res.status(400).json({ error: 'Envie contagens: [{ produtoId, quantidade }].' });
  }
  try {
    await withTenantTransaction(req.user!.tenantId, async (client) => {
      const { rows: [inv] } = await client.query(`SELECT status FROM inventarios WHERE id = $1 FOR UPDATE`, [req.params.id]);
      if (!inv) throw new ErroErp(404, 'Inventário não encontrado.');
      if (inv.status !== 'aberto') throw new ErroErp(400, 'Inventário já fechado.');
      for (const c of contagens) {
        await client.query(
          `UPDATE inventario_itens SET quantidade_contada = $3 WHERE inventario_id = $1 AND produto_id = $2`,
          [req.params.id, c.produtoId, Number(c.quantidade)]
        );
      }
    });
    res.status(204).end();
  } catch (e) {
    falha(res, e, 'Falha ao registrar contagem');
  }
};

// Fecha: cada diferença vira movimentação 'inventario' (o saldo passa a ser
// o contado, somando o que se moveu desde a abertura). Itens não contados
// ficam como estão.
export const fecharInventario = async (req: Request, res: Response) => {
  try {
    const ajustes = await withTenantTransaction(req.user!.tenantId, async (client) => {
      const { rows: [inv] } = await client.query(`SELECT status FROM inventarios WHERE id = $1 FOR UPDATE`, [req.params.id]);
      if (!inv) throw new ErroErp(404, 'Inventário não encontrado.');
      if (inv.status !== 'aberto') throw new ErroErp(400, 'Inventário já fechado.');
      const { rows } = await client.query(
        `SELECT produto_id, quantidade_sistema, quantidade_contada FROM inventario_itens
         WHERE inventario_id = $1 AND quantidade_contada IS NOT NULL AND quantidade_contada <> quantidade_sistema ORDER BY produto_id`,
        [req.params.id]
      );
      for (const r of rows) {
        await registrarMovimentacao(client, req.user!.tenantId, {
          produtoId: r.produto_id,
          tipo: 'inventario',
          delta: n(r.quantidade_contada) - n(r.quantidade_sistema),
          usuarioId: req.user!.id,
          observacao: `Inventário #${req.params.id}`,
        });
      }
      await client.query(`UPDATE inventarios SET status = 'fechado', fechado_em = now() WHERE id = $1`, [req.params.id]);
      await auditar(client, req, { acao: 'fechou_inventario', entidade: 'inventario', entidadeId: req.params.id, detalhes: { ajustes: rows.length } });
      return rows.length;
    });
    res.json({ ajustes });
  } catch (e) {
    falha(res, e, 'Falha ao fechar inventário');
  }
};

// ---------- Compras: NF-e XML ----------

const sugestoes = async (client: PoolClient, nfe: Nfe) => {
  const { rows: [forn] } = await client.query(`SELECT id FROM fornecedores WHERE cnpj = $1`, [nfe.emitente.cnpj]);
  const out = [];
  for (const it of nfe.itens) {
    let sugestao: { produtoId: number; nome: string; fator: number; motivo: string } | null = null;
    if (forn) {
      const { rows: [m] } = await client.query(
        `SELECT pc.produto_id, pc.fator_conversao, p.nome FROM produto_codigos_fornecedor pc JOIN produtos p ON p.id = pc.produto_id
         WHERE pc.fornecedor_id = $1 AND pc.codigo = $2`,
        [forn.id, it.codigo]
      );
      if (m) sugestao = { produtoId: m.produto_id, nome: m.nome, fator: n(m.fator_conversao), motivo: 'código do fornecedor' };
    }
    if (!sugestao && it.ean) {
      const { rows: [p] } = await client.query(`SELECT id, nome, fator_conversao, unidade_compra FROM produtos WHERE codigo_barras = $1`, [it.ean]);
      if (p) sugestao = { produtoId: p.id, nome: p.nome, fator: n(p.fator_conversao), motivo: 'código de barras' };
    }
    if (!sugestao) {
      const { rows: [p] } = await client.query(
        `SELECT id, nome, fator_conversao FROM produtos WHERE ativo AND lower(nome) = lower($1) LIMIT 1`,
        [it.descricao]
      );
      if (p) sugestao = { produtoId: p.id, nome: p.nome, fator: n(p.fator_conversao), motivo: 'nome' };
    }
    out.push({ ...it, sugestao });
  }
  return { fornecedorId: forn?.id ?? null, itens: out };
};

export const previsualizarNfe = async (req: Request, res: Response) => {
  try {
    const nfe = lerNfe(req.body?.xml);
    const r = await withTenantTransaction(req.user!.tenantId, async (client) => {
      const ja = await client.query(`SELECT id FROM notas_entrada WHERE chave = $1`, [nfe.chave]);
      return { jaImportada: !!ja.rows[0], ...(await sugestoes(client, nfe)) };
    });
    res.json({ chave: nfe.chave, numero: nfe.numero, serie: nfe.serie, dataEmissao: nfe.dataEmissao, emitente: nfe.emitente,
      valorTotal: nfe.valorTotal, duplicatas: nfe.duplicatas, ...r });
  } catch (e) {
    falha(res, e, 'Falha ao ler NF-e');
  }
};

// Importa: cadastra o fornecedor, dá entrada de cada item (convertido para a
// unidade de baixa, com lote/validade do <rastro>), atualiza o custo médio,
// lembra o de-para e gera o contas a pagar das duplicatas (ou uma conta
// única para 30 dias, sem duplicata) — tudo numa transação.
export const importarNfe = async (req: Request, res: Response) => {
  const mapa: { numeroItem: number; produtoId?: number; novoProduto?: { nome?: string; unidade?: string; tipo?: string }; fator?: number; ignorar?: boolean }[] =
    Array.isArray(req.body?.itens) ? req.body.itens : [];
  try {
    const nfe = lerNfe(req.body?.xml);
    const resultado = await withTenantTransaction(req.user!.tenantId, async (client) => {
      const tenantId = req.user!.tenantId;
      if ((await client.query(`SELECT 1 FROM notas_entrada WHERE chave = $1`, [nfe.chave])).rows[0]) {
        throw new ErroErp(409, 'Esta NF-e já foi importada.');
      }
      let { rows: [forn] } = await client.query(`SELECT id FROM fornecedores WHERE cnpj = $1`, [nfe.emitente.cnpj]);
      if (!forn) {
        forn = (await client.query(`INSERT INTO fornecedores (salao_id, nome, cnpj) VALUES ($1, $2, $3) RETURNING id`, [
          tenantId, nfe.emitente.nome, nfe.emitente.cnpj,
        ])).rows[0];
      }
      const { rows: [nota] } = await client.query(
        `INSERT INTO notas_entrada (salao_id, chave, numero, serie, data_emissao, fornecedor_id, emitente_cnpj, emitente_nome, valor_total, xml, importada_por)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id`,
        [tenantId, nfe.chave, nfe.numero, nfe.serie, nfe.dataEmissao, forn.id, nfe.emitente.cnpj, nfe.emitente.nome, nfe.valorTotal, req.body.xml, req.user!.id]
      );
      const auto = await sugestoes(client, nfe);
      let entradas = 0;
      for (const it of auto.itens) {
        const m = mapa.find((x) => Number(x.numeroItem) === it.numeroItem);
        if (m?.ignorar) continue;
        let produtoId = m?.produtoId ?? it.sugestao?.produtoId ?? null;
        let fator = Number(m?.fator ?? it.sugestao?.fator ?? 1);
        if (!produtoId) {
          const novo = m?.novoProduto ?? {};
          const { rows: [p] } = await client.query(
            `INSERT INTO produtos (salao_id, nome, unidade, tipo, codigo_barras, unidade_compra, fator_conversao, ncm)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
            [tenantId, novo.nome ?? it.descricao, novo.unidade ?? 'un', TIPOS.includes(novo.tipo ?? '') ? novo.tipo : 'insumo',
              it.ean, it.unidade, fator, it.ncm]
          );
          produtoId = p.id;
        }
        if (!(fator > 0)) throw new ErroErp(400, `Fator de conversão inválido no item ${it.numeroItem}.`);
        const quantidadeBase = it.quantidade * fator;
        await client.query(
          `INSERT INTO nota_entrada_itens (salao_id, nota_entrada_id, numero_item, codigo_fornecedor, ean, descricao, ncm,
             unidade_comercial, quantidade_comercial, valor_unitario, valor_total, produto_id, fator_conversao, quantidade_base)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
          [tenantId, nota.id, it.numeroItem, it.codigo, it.ean, it.descricao, it.ncm, it.unidade, it.quantidade, it.valorUnitario,
            it.valorTotal, produtoId, fator, quantidadeBase]
        );
        await client.query(
          `INSERT INTO produto_codigos_fornecedor (salao_id, fornecedor_id, codigo, produto_id, fator_conversao) VALUES ($1, $2, $3, $4, $5)
           ON CONFLICT (fornecedor_id, codigo) DO UPDATE SET produto_id = EXCLUDED.produto_id, fator_conversao = EXCLUDED.fator_conversao`,
          [tenantId, forn.id, it.codigo, produtoId, fator]
        );
        const lote = it.lotes[0];
        await entradaNoEstoque(client, tenantId, req.user!.id, produtoId!, quantidadeBase, it.valorTotal, {
          tipo: 'compra', notaId: nota.id, lote: lote?.lote ?? null, validade: lote?.validade ?? null,
          observacao: `NF-e ${nfe.numero}/${nfe.serie} · ${nfe.emitente.nome}`,
        });
        entradas++;
      }
      const duplicatas = nfe.duplicatas.length
        ? nfe.duplicatas
        : [{ numero: '1', vencimento: new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10), valor: nfe.valorTotal }];
      for (const d of duplicatas) {
        await client.query(
          `INSERT INTO contas_pagar (salao_id, descricao, categoria, fornecedor_id, nota_entrada_id, valor, vencimento)
           VALUES ($1, $2, 'compra_estoque', $3, $4, $5, $6)`,
          [tenantId, `NF-e ${nfe.numero} · ${nfe.emitente.nome} · dup ${d.numero}`, forn.id, nota.id, d.valor, d.vencimento]
        );
      }
      await auditar(client, req, { acao: 'importou_nfe', entidade: 'nota_entrada', entidadeId: nota.id, detalhes: { chave: nfe.chave, valor: nfe.valorTotal, itens: entradas } });
      return { notaId: nota.id, itens: entradas, contasPagar: duplicatas.length };
    });
    res.status(201).json(resultado);
  } catch (e) {
    falha(res, e, 'Falha ao importar NF-e');
  }
};

export const listNotasEntrada = async (req: Request, res: Response) => {
  try {
    const r = await queryWithTenant(
      req.user!.tenantId,
      `SELECT id, chave, numero, serie, data_emissao, emitente_nome, emitente_cnpj, valor_total, criado_em,
              (SELECT count(*)::int FROM nota_entrada_itens i WHERE i.nota_entrada_id = n.id) AS itens
       FROM notas_entrada n ORDER BY criado_em DESC LIMIT 200`
    );
    res.json(r.rows.map((x) => ({ id: x.id, chave: x.chave, numero: x.numero, serie: x.serie, dataEmissao: x.data_emissao,
      emitente: x.emitente_nome, cnpj: x.emitente_cnpj, valorTotal: n(x.valor_total), itens: x.itens, importadaEm: x.criado_em })));
  } catch (e) {
    falha(res, e, 'Falha ao listar notas de entrada');
  }
};
