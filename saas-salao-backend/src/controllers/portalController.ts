import { Request, Response } from 'express';
import { queryWithTenant, withTenantTransaction } from '../config/db';
import { getProfissionalIdDoUsuario } from './agendamentoController';
import { chavePublicaPush } from '../notificacoes/push';
import { auditar } from '../auditoria/auditoria';

// Portal do profissional (PWA mobile-first): agenda em tempo real (feed +
// push), lançamento dos produtos gastos no próprio atendimento e extrato
// auditável de comissões (com a memória de cálculo de cada uma) e gorjetas.

const n = (v: unknown) => Number(v ?? 0);
const DATA = /^\d{4}-\d{2}-\d{2}$/;
const falha = (res: Response, e: unknown, msg: string) => {
  console.error(`[ERROR] ${msg}:`, e);
  res.status(500).json({ error: 'Erro interno no servidor.' });
};

const meuProfissional = async (req: Request, res: Response) => {
  const id = await getProfissionalIdDoUsuario(req.user!.tenantId, req.user!.id);
  if (!id) res.status(403).json({ error: 'O portal é do profissional.' });
  return id;
};

export const chavePush = (_req: Request, res: Response) => res.json({ chavePublica: chavePublicaPush() });

export const inscreverPush = async (req: Request, res: Response) => {
  const { endpoint, keys } = req.body ?? {};
  if (typeof endpoint !== 'string' || !endpoint.startsWith('https://') || !keys?.p256dh || !keys?.auth) {
    return res.status(400).json({ error: 'Inscrição de push inválida.' });
  }
  try {
    await queryWithTenant(
      req.user!.tenantId,
      `INSERT INTO push_inscricoes (salao_id, usuario_id, endpoint, p256dh, auth) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (endpoint) DO UPDATE SET usuario_id = EXCLUDED.usuario_id, p256dh = EXCLUDED.p256dh, auth = EXCLUDED.auth`,
      [req.user!.tenantId, req.user!.id, endpoint, keys.p256dh, keys.auth]
    );
    res.status(204).end();
  } catch (e) {
    falha(res, e, 'Falha ao inscrever push');
  }
};

export const listNotificacoes = async (req: Request, res: Response) => {
  try {
    const r = await queryWithTenant(
      req.user!.tenantId,
      `SELECT id, titulo, corpo, url, lida, criado_em FROM notificacoes WHERE usuario_id = $1 ORDER BY criado_em DESC LIMIT 50`,
      [req.user!.id]
    );
    res.json(r.rows.map((x) => ({ id: x.id, titulo: x.titulo, corpo: x.corpo, url: x.url, lida: x.lida, criadoEm: x.criado_em })));
  } catch (e) {
    falha(res, e, 'Falha ao listar notificações');
  }
};

export const marcarLidas = async (req: Request, res: Response) => {
  try {
    await queryWithTenant(req.user!.tenantId, `UPDATE notificacoes SET lida = true WHERE usuario_id = $1 AND NOT lida`, [req.user!.id]);
    res.status(204).end();
  } catch (e) {
    falha(res, e, 'Falha ao marcar notificações');
  }
};

// Agenda do dia (ou de uma data) com o que dá para fazer no atendimento.
export const minhaAgenda = async (req: Request, res: Response) => {
  const profissionalId = await meuProfissional(req, res);
  if (!profissionalId) return;
  const data = typeof req.query.data === 'string' && DATA.test(req.query.data) ? req.query.data : null;
  try {
    const r = await queryWithTenant(
      req.user!.tenantId,
      `SELECT a.id, a.inicio, a.fim, a.status, a.pausa_inicio, a.pausa_fim, a.cliente_id, c.nome AS cliente, c.atencao_especial,
              s.nome_mostra AS servico, r.nome AS recurso,
              ci.id AS comanda_item_id, co.id AS comanda_id, co.status AS comanda_status
       FROM agendamentos a JOIN clientes c ON c.id = a.cliente_id JOIN servicos s ON s.id = a.servico_id
       LEFT JOIN recursos r ON r.id = a.recurso_id
       LEFT JOIN comandas co ON co.agendamento_id = COALESCE(a.grupo_id, a.id)
       LEFT JOIN comanda_itens ci ON ci.comanda_id = co.id AND ci.profissional_id = a.profissional_id AND ci.servico_id = a.servico_id
       WHERE a.profissional_id = $1 AND a.status <> 'cancelado'
         AND a.inicio::date = COALESCE($2::date, current_date)
       ORDER BY a.inicio`,
      [profissionalId, data]
    );
    res.json(
      r.rows.map((a) => ({
        id: a.id, inicio: a.inicio, fim: a.fim, status: a.status, pausaInicio: a.pausa_inicio, pausaFim: a.pausa_fim,
        clienteId: a.cliente_id, cliente: a.cliente, atencaoEspecial: a.atencao_especial, servico: a.servico, recurso: a.recurso,
        comanda: a.comanda_id ? { id: a.comanda_id, itemId: a.comanda_item_id, status: a.comanda_status } : null,
      }))
    );
  } catch (e) {
    falha(res, e, 'Falha ao ler agenda do profissional');
  }
};

// O profissional lança os produtos que gastou no próprio item, com a
// comanda ainda aberta. A recepção vê pré-preenchido ao fechar.
export const lancarProdutosGastos = async (req: Request, res: Response) => {
  const profissionalId = await meuProfissional(req, res);
  if (!profissionalId) return;
  const produtos = Array.isArray(req.body?.produtos) ? req.body.produtos : null;
  if (!produtos || produtos.some((p: any) => !Number.isInteger(Number(p?.produtoId)) || !(Number(p?.quantidade) > 0))) {
    return res.status(400).json({ error: 'Envie produtos: [{ produtoId, quantidade }].' });
  }
  try {
    const r = await withTenantTransaction(req.user!.tenantId, async (client) => {
      const { rows: [item] } = await client.query(
        `SELECT ci.id, co.status FROM comanda_itens ci JOIN comandas co ON co.id = ci.comanda_id
         WHERE ci.id = $1 AND ci.profissional_id = $2 FOR UPDATE OF co`,
        [req.params.itemId, profissionalId]
      );
      if (!item) return 404;
      if (item.status !== 'aberta') return 400;
      await client.query(`DELETE FROM comanda_item_produtos WHERE comanda_item_id = $1`, [item.id]);
      for (const p of produtos) {
        await client.query(
          `INSERT INTO comanda_item_produtos (salao_id, comanda_item_id, produto_id, quantidade_consumida) VALUES ($1, $2, $3, $4)
           ON CONFLICT (comanda_item_id, produto_id) DO UPDATE SET quantidade_consumida = EXCLUDED.quantidade_consumida`,
          [req.user!.tenantId, item.id, Number(p.produtoId), Number(p.quantidade)]
        );
      }
      await client.query(`UPDATE comanda_itens SET sem_produtos = $2 WHERE id = $1`, [item.id, produtos.length === 0]);
      await auditar(client, req, { acao: 'profissional_lancou_produtos', entidade: 'comanda_item', entidadeId: item.id, detalhes: { produtos } });
      return 204;
    });
    if (r === 404) return res.status(404).json({ error: 'Este atendimento não é seu.' });
    if (r === 400) return res.status(400).json({ error: 'A comanda já foi fechada.' });
    res.status(204).end();
  } catch (e: any) {
    if (e?.code === '23503') return res.status(400).json({ error: 'Produto inválido.' });
    falha(res, e, 'Falha ao lançar produtos');
  }
};

// Extrato auditável: cada comissão com a regra e a memória de cálculo
// (base, taxa de cartão e insumos descontados), mais as gorjetas.
export const meuExtrato = async (req: Request, res: Response) => {
  const profissionalId = await meuProfissional(req, res);
  if (!profissionalId) return;
  const hoje = new Date();
  const de = typeof req.query.de === 'string' && DATA.test(req.query.de) ? req.query.de : `${hoje.getFullYear()}-${String(hoje.getMonth() + 1).padStart(2, '0')}-01`;
  const ate = typeof req.query.ate === 'string' && DATA.test(req.query.ate) ? req.query.ate : hoje.toISOString().slice(0, 10);
  try {
    const [com, gor] = await Promise.all([
      queryWithTenant(
        req.user!.tenantId,
        `SELECT cm.id, cm.valor, cm.percentual, cm.status, cm.criado_em, cm.pago_em, cm.base_bruta, cm.desconto_taxa,
                cm.desconto_insumos, cm.base_calculo, cm.regra_id,
                COALESCE(s.nome_mostra, pr.nome) AS descricao, c.nome AS cliente,
                COALESCE(ci.comanda_id, cp.comanda_id) AS comanda_id
         FROM comissoes cm
         LEFT JOIN comanda_itens ci ON ci.id = cm.comanda_item_id LEFT JOIN servicos s ON s.id = ci.servico_id
         LEFT JOIN comanda_produtos cp ON cp.id = cm.comanda_produto_id LEFT JOIN produtos pr ON pr.id = cp.produto_id
         LEFT JOIN comandas co ON co.id = COALESCE(ci.comanda_id, cp.comanda_id) LEFT JOIN clientes c ON c.id = co.cliente_id
         WHERE cm.profissional_id = $1 AND cm.criado_em::date BETWEEN $2 AND $3 ORDER BY cm.criado_em DESC`,
        [profissionalId, de, ate]
      ),
      queryWithTenant(
        req.user!.tenantId,
        `SELECT g.id, g.valor, g.status, g.criado_em, g.comanda_id FROM gorjetas g
         WHERE g.profissional_id = $1 AND g.criado_em::date BETWEEN $2 AND $3 ORDER BY g.criado_em DESC`,
        [profissionalId, de, ate]
      ),
    ]);
    const comissoes = com.rows.map((x) => ({
      id: x.id, descricao: x.descricao, cliente: x.cliente, comandaId: x.comanda_id, criadoEm: x.criado_em, status: x.status,
      pagoEm: x.pago_em, valor: n(x.valor), percentual: n(x.percentual), regraId: x.regra_id,
      memoria: { baseBruta: n(x.base_bruta ?? x.valor), descontoTaxa: n(x.desconto_taxa), descontoInsumos: n(x.desconto_insumos), baseCalculo: n(x.base_calculo ?? x.base_bruta) },
    }));
    const gorjetas = gor.rows.map((g) => ({ id: g.id, valor: n(g.valor), status: g.status, criadoEm: g.criado_em, comandaId: g.comanda_id }));
    const soma = (l: { valor: number; status: string }[], st?: string) => l.filter((x) => !st || x.status === st).reduce((t, x) => t + x.valor, 0);
    res.json({
      de, ate, comissoes, gorjetas,
      totais: {
        comissoes: soma(comissoes), comissoesPendentes: soma(comissoes, 'pendente'),
        gorjetas: soma(gorjetas), gorjetasPendentes: soma(gorjetas, 'pendente'),
      },
    });
  } catch (e) {
    falha(res, e, 'Falha ao montar extrato');
  }
};
