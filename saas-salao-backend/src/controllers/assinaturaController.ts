import { Request, Response } from 'express';
import { queryWithTenant, withTenantTransaction } from '../config/db';
import { auditar } from '../auditoria/auditoria';
import { atualizarStatus, primeiraCobranca, processarAssinaturas, sessoesUsadasNoMes } from '../assinaturas/assinaturas';

const n = (v: unknown) => Number(v ?? 0);
const iso = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

class ErroAssinatura extends Error {
  constructor(public httpStatus: number, message: string) {
    super(message);
  }
}
const falha = (res: Response, e: any, msg: string) => {
  if (e instanceof ErroAssinatura) return res.status(e.httpStatus).json({ error: e.message });
  console.error(`[ERROR] ${msg}:`, e);
  res.status(500).json({ error: 'Erro interno no servidor.' });
};

export const listPlanos = async (req: Request, res: Response) => {
  try {
    const r = await queryWithTenant(
      req.user!.tenantId,
      `SELECT p.*, s.nome_mostra AS servico_nome,
         (SELECT count(*)::int FROM cliente_assinaturas a WHERE a.plano_id = p.id AND a.status <> 'cancelada') AS assinantes
       FROM planos_assinatura p JOIN servicos s ON s.id = p.servico_id ORDER BY p.ativo DESC, p.nome`
    );
    res.json(r.rows.map((p) => ({
      id: p.id, nome: p.nome, servicoId: p.servico_id, servicoNome: p.servico_nome, sessoesPorCiclo: p.sessoes_por_ciclo,
      valorMensal: n(p.valor_mensal), diasCarencia: p.dias_carencia, ativo: p.ativo, assinantes: p.assinantes,
    })));
  } catch (e) {
    falha(res, e, 'Falha ao listar planos');
  }
};

export const createPlano = async (req: Request, res: Response) => {
  const { nome, servicoId, sessoesPorCiclo, valorMensal, diasCarencia } = req.body ?? {};
  if (!nome || !Number.isInteger(Number(servicoId)) || !(Number(sessoesPorCiclo) >= 1) || !(Number(valorMensal) > 0)) {
    return res.status(400).json({ error: 'Informe nome, serviço, sessões por mês e valor mensal.' });
  }
  try {
    const r = await queryWithTenant(
      req.user!.tenantId,
      `INSERT INTO planos_assinatura (salao_id, nome, servico_id, sessoes_por_ciclo, valor_mensal, dias_carencia)
       VALUES ($1, $2, $3, $4, $5, COALESCE($6, 5)) RETURNING id`,
      [req.user!.tenantId, nome, Number(servicoId), Number(sessoesPorCiclo), Number(valorMensal), diasCarencia ?? null]
    );
    res.status(201).json({ id: r.rows[0].id });
  } catch (e: any) {
    if (e?.code === '23503') return res.status(400).json({ error: 'Serviço inválido.' });
    falha(res, e, 'Falha ao criar plano');
  }
};

export const updatePlano = async (req: Request, res: Response) => {
  const { nome, valorMensal, diasCarencia, ativo, sessoesPorCiclo } = req.body ?? {};
  try {
    const r = await queryWithTenant(
      req.user!.tenantId,
      `UPDATE planos_assinatura SET nome = COALESCE($2, nome), valor_mensal = COALESCE($3, valor_mensal),
         dias_carencia = COALESCE($4, dias_carencia), ativo = COALESCE($5, ativo), sessoes_por_ciclo = COALESCE($6, sessoes_por_ciclo)
       WHERE id = $1 RETURNING id`,
      [req.params.id, nome ?? null, valorMensal ?? null, diasCarencia ?? null, typeof ativo === 'boolean' ? ativo : null, sessoesPorCiclo ?? null]
    );
    if (!r.rows[0]) return res.status(404).json({ error: 'Plano não encontrado.' });
    await auditar(null, req, { acao: 'alterou_plano_assinatura', entidade: 'plano_assinatura', entidadeId: req.params.id, detalhes: req.body });
    res.status(204).end();
  } catch (e) {
    falha(res, e, 'Falha ao alterar plano');
  }
};

const shapeAssinatura = (a: any) => ({
  id: a.id, clienteId: a.cliente_id, clienteNome: a.cliente_nome, planoId: a.plano_id, planoNome: a.plano_nome,
  status: a.status, formaCobranca: a.forma_cobranca, diaVencimento: a.dia_vencimento, inicio: a.inicio,
  proximaCobranca: a.proxima_cobranca, sessoesPorCiclo: a.sessoes_por_ciclo, sessoesUsadasNoMes: a.usadas ?? 0,
  emAberto: n(a.em_aberto),
});

const ASSINATURAS_SQL = `SELECT a.*, c.nome AS cliente_nome, p.nome AS plano_nome, p.sessoes_por_ciclo,
    (SELECT count(*)::int FROM comanda_itens ci JOIN comandas co ON co.id = ci.comanda_id
      WHERE ci.cliente_assinatura_id = a.id AND date_trunc('month', COALESCE(co.fechada_em, co.aberta_em)) = date_trunc('month', now())) AS usadas,
    (SELECT COALESCE(SUM(valor), 0) FROM assinatura_cobrancas ac WHERE ac.assinatura_id = a.id AND ac.status = 'pendente') AS em_aberto
  FROM cliente_assinaturas a JOIN clientes c ON c.id = a.cliente_id JOIN planos_assinatura p ON p.id = a.plano_id`;

export const listAssinaturas = async (req: Request, res: Response) => {
  const clienteId = req.query.clienteId ? Number(req.query.clienteId) : null;
  const status = typeof req.query.status === 'string' ? req.query.status : null;
  try {
    const r = await queryWithTenant(
      req.user!.tenantId,
      `${ASSINATURAS_SQL} WHERE ($1::int IS NULL OR a.cliente_id = $1) AND ($2::text IS NULL OR a.status = $2) ORDER BY c.nome, a.id`,
      [clienteId, status]
    );
    res.json(r.rows.map(shapeAssinatura));
  } catch (e) {
    falha(res, e, 'Falha ao listar assinaturas');
  }
};

// Assina um plano: a primeira cobrança já sai no próximo dia de vencimento
// (ou hoje, se for o dia), e o motor roda na hora.
export const assinar = async (req: Request, res: Response) => {
  const { clienteId, planoId, formaCobranca } = req.body ?? {};
  const dia = Number(req.body?.diaVencimento ?? Math.min(new Date().getDate(), 28));
  if (!Number.isInteger(Number(clienteId)) || !Number.isInteger(Number(planoId)) || !(dia >= 1 && dia <= 28)) {
    return res.status(400).json({ error: 'Informe clienteId, planoId e diaVencimento (1 a 28).' });
  }
  try {
    const id = await withTenantTransaction(req.user!.tenantId, async (client) => {
      const plano = await client.query(`SELECT id FROM planos_assinatura WHERE id = $1 AND ativo`, [planoId]);
      if (!plano.rows[0]) throw new ErroAssinatura(400, 'Plano inválido ou inativo.');
      const ja = await client.query(
        `SELECT 1 FROM cliente_assinaturas WHERE cliente_id = $1 AND plano_id = $2 AND status <> 'cancelada'`,
        [clienteId, planoId]
      );
      if (ja.rows[0]) throw new ErroAssinatura(409, 'A cliente já assina este plano.');
      const hoje = new Date();
      const r = await client.query(
        `INSERT INTO cliente_assinaturas (salao_id, cliente_id, plano_id, forma_cobranca, dia_vencimento, inicio, proxima_cobranca)
         VALUES ($1, $2, $3, COALESCE($4, 'pix'), $5, $6, $7) RETURNING id`,
        [req.user!.tenantId, clienteId, planoId, formaCobranca ?? null, dia, iso(hoje), iso(primeiraCobranca(hoje, dia))]
      );
      await processarAssinaturas(client, req.user!.tenantId);
      return r.rows[0].id;
    });
    res.status(201).json({ id });
  } catch (e: any) {
    if (e?.code === '23503') return res.status(400).json({ error: 'Cliente inválido.' });
    falha(res, e, 'Falha ao assinar plano');
  }
};

export const cancelarAssinatura = async (req: Request, res: Response) => {
  try {
    const r = await queryWithTenant(
      req.user!.tenantId,
      `UPDATE cliente_assinaturas SET status = 'cancelada', cancelada_em = now() WHERE id = $1 AND status <> 'cancelada' RETURNING id`,
      [req.params.id]
    );
    if (!r.rows[0]) return res.status(404).json({ error: 'Assinatura não encontrada.' });
    await queryWithTenant(
      req.user!.tenantId,
      `UPDATE contas_receber SET status = 'cancelado' WHERE id IN
         (SELECT conta_receber_id FROM assinatura_cobrancas WHERE assinatura_id = $1 AND status = 'pendente')`,
      [req.params.id]
    );
    await queryWithTenant(req.user!.tenantId, `UPDATE assinatura_cobrancas SET status = 'cancelada' WHERE assinatura_id = $1 AND status = 'pendente'`, [req.params.id]);
    await auditar(null, req, { acao: 'cancelou_assinatura', entidade: 'assinatura', entidadeId: req.params.id });
    res.status(204).end();
  } catch (e) {
    falha(res, e, 'Falha ao cancelar assinatura');
  }
};

export const listCobrancas = async (req: Request, res: Response) => {
  try {
    const r = await queryWithTenant(
      req.user!.tenantId,
      `SELECT * FROM assinatura_cobrancas WHERE assinatura_id = $1 ORDER BY competencia DESC`,
      [req.params.id]
    );
    res.json(r.rows.map((c) => ({ id: c.id, competencia: c.competencia, vencimento: c.vencimento, valor: n(c.valor), status: c.status, pagaEm: c.paga_em, forma: c.forma })));
  } catch (e) {
    falha(res, e, 'Falha ao listar cobranças');
  }
};

// Baixa de uma mensalidade: a conta a receber vira recebida e a
// assinatura volta a ativa quando não sobra nada vencido.
export const pagarCobranca = async (req: Request, res: Response) => {
  const forma = req.body?.forma ?? 'pix';
  try {
    const status = await withTenantTransaction(req.user!.tenantId, async (client) => {
      const { rows: [c] } = await client.query(
        `SELECT ac.*, p.dias_carencia FROM assinatura_cobrancas ac
         JOIN cliente_assinaturas a ON a.id = ac.assinatura_id JOIN planos_assinatura p ON p.id = a.plano_id
         WHERE ac.id = $1 FOR UPDATE OF ac`,
        [req.params.cobrancaId]
      );
      if (!c || c.status !== 'pendente') throw new ErroAssinatura(404, 'Cobrança não encontrada ou já paga.');
      await client.query(`UPDATE assinatura_cobrancas SET status = 'paga', paga_em = now(), forma = $2 WHERE id = $1`, [c.id, forma]);
      if (c.conta_receber_id) {
        await client.query(
          `UPDATE contas_receber SET status = 'recebido', recebido_em = current_date, valor_recebido = valor_liquido WHERE id = $1`,
          [c.conta_receber_id]
        );
      }
      await auditar(client, req, { acao: 'recebeu_mensalidade', entidade: 'assinatura', entidadeId: c.assinatura_id, detalhes: { cobrancaId: c.id, valor: n(c.valor), forma } });
      return atualizarStatus(client, c.assinatura_id, c.dias_carencia);
    });
    res.json({ status });
  } catch (e) {
    falha(res, e, 'Falha ao pagar cobrança');
  }
};

export const processar = async (req: Request, res: Response) => {
  const hoje = typeof req.body?.hoje === 'string' && process.env.NODE_ENV !== 'production' ? new Date(`${req.body.hoje}T12:00:00`) : new Date();
  try {
    const r = await withTenantTransaction(req.user!.tenantId, (client) => processarAssinaturas(client, req.user!.tenantId, hoje));
    res.json(r);
  } catch (e) {
    falha(res, e, 'Falha ao processar assinaturas');
  }
};

// Usa (ou devolve) uma sessão da assinatura num item da comanda. Bloqueada
// por inadimplência não usa; nem passando das sessões do mês.
export const usarAssinaturaNoItem = async (req: Request, res: Response) => {
  const usar = req.body?.usar;
  if (typeof usar !== 'boolean') return res.status(400).json({ error: 'usar deve ser true ou false.' });
  try {
    await withTenantTransaction(req.user!.tenantId, async (client) => {
      const { rows: [co] } = await client.query(`SELECT status, cliente_id FROM comandas WHERE id = $1 FOR UPDATE`, [req.params.id]);
      if (!co) throw new ErroAssinatura(404, 'Comanda não encontrada.');
      if (co.status !== 'aberta') throw new ErroAssinatura(400, 'Esta comanda já está fechada.');
      const { rows: [item] } = await client.query(
        `SELECT ci.id, ci.servico_id, ci.usa_pacote, ci.cliente_assinatura_id, s.valor AS servico_valor
         FROM comanda_itens ci JOIN servicos s ON s.id = ci.servico_id WHERE ci.id = $1 AND ci.comanda_id = $2`,
        [req.params.itemId, req.params.id]
      );
      if (!item) throw new ErroAssinatura(404, 'Item não encontrado nesta comanda.');
      if (!usar) {
        await client.query(
          `UPDATE comanda_itens SET cliente_assinatura_id = NULL, valor = $2 WHERE id = $1 AND cliente_assinatura_id IS NOT NULL`,
          [item.id, item.servico_valor]
        );
      } else {
        if (item.usa_pacote) throw new ErroAssinatura(400, 'Este serviço já está sendo pago com pacote.');
        const { rows: [a] } = await client.query(
          `SELECT a.id, a.status, p.sessoes_por_ciclo FROM cliente_assinaturas a JOIN planos_assinatura p ON p.id = a.plano_id
           WHERE a.cliente_id = $1 AND p.servico_id = $2 AND a.status <> 'cancelada' ORDER BY a.id LIMIT 1 FOR UPDATE OF a`,
          [co.cliente_id, item.servico_id]
        );
        if (!a) throw new ErroAssinatura(400, 'A cliente não tem assinatura deste serviço.');
        if (a.status === 'bloqueada') throw new ErroAssinatura(403, 'Assinatura bloqueada por inadimplência. Regularize a mensalidade.');
        if ((await sessoesUsadasNoMes(client, a.id, item.id)) >= a.sessoes_por_ciclo) {
          throw new ErroAssinatura(400, `As ${a.sessoes_por_ciclo} sessões do mês já foram usadas.`);
        }
        await client.query(
          `UPDATE comanda_itens SET cliente_assinatura_id = $2, valor = 0, desconto_tipo = NULL, desconto_entrada = NULL WHERE id = $1`,
          [item.id, a.id]
        );
      }
      await client.query(
        `UPDATE comandas SET valor_total = (SELECT COALESCE(SUM(valor - desconto_proprio), 0) FROM comanda_itens WHERE comanda_id = $1) WHERE id = $1`,
        [req.params.id]
      );
    });
    res.json({ ok: true });
  } catch (e) {
    falha(res, e, 'Falha ao usar assinatura');
  }
};
