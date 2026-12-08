import { Request, Response } from 'express';
import { auditar } from '../auditoria/auditoria';
import { queryWithTenant } from '../config/db';

// Same "receita" definition dashboardController uses: confirmado +
// concluído agendamentos count as real revenue, cancelado/nao_compareceu
// don't. Kept consistent so the two pages never disagree about a number.
const STATUS_COM_RECEITA = ['confirmado', 'concluido'];

const inicioDoMes = () => {
  const inicio = new Date();
  inicio.setDate(1);
  inicio.setHours(0, 0, 0, 0);
  return inicio;
};

// Financeiro's período for gestor/recepção: ?de=&ate= (ISO, [de, ate),
// either may be left open) or ?todo=1 for the whole history. With neither,
// "este mês" as it always was: from day 1, no upper bound.
type PeriodoQuery = { de: Date | null; ate: Date | null };
const periodoDaQuery = (query: Request['query']): PeriodoQuery | null => {
  if (query.todo === '1' || query.todo === 'true') return { de: null, ate: null };
  if (query.de === undefined && query.ate === undefined) return { de: inicioDoMes(), ate: null };
  const data = (v: unknown) => {
    if (v === undefined || v === '') return null;
    const d = new Date(String(v));
    return Number.isNaN(d.getTime()) ? undefined : d;
  };
  const de = data(query.de);
  const ate = data(query.ate);
  if (de === undefined || ate === undefined) return null;
  return { de, ate };
};
const PERIODO_INVALIDO = 'Período inválido: de/ate precisam ser datas.';

const getProfissionalIdDoUsuario = async (tenantId: number, usuarioId: number) => {
  const result = await queryWithTenant(tenantId, `SELECT id FROM profissionais WHERE usuario_id = $1`, [usuarioId]);
  return result.rows[0]?.id ?? null;
};

export const getReceita = async (req: Request, res: Response) => {
  try {
    const tenantId = req.user!.tenantId;
    const inicioMes = inicioDoMes();

    if (req.user!.papel === 'profissional') {
      const profissionalId = await getProfissionalIdDoUsuario(tenantId, req.user!.id);
      if (!profissionalId) {
        return res.json({ papel: 'profissional', pendente: 0, pagoNoMes: 0, historico: [] });
      }

      const [pendente, pagoNoMes, historico] = await Promise.all([
        queryWithTenant(
          tenantId,
          `SELECT COALESCE(SUM(valor), 0) AS total FROM comissoes WHERE profissional_id = $1 AND status = 'pendente'`,
          [profissionalId]
        ),
        queryWithTenant(
          tenantId,
          `SELECT COALESCE(SUM(valor), 0) AS total FROM comissoes
           WHERE profissional_id = $1 AND status = 'pago' AND pago_em >= $2`,
          [profissionalId, inicioMes]
        ),
        queryWithTenant(
          tenantId,
          `SELECT id, valor, status, criado_em, pago_em FROM comissoes
           WHERE profissional_id = $1 ORDER BY criado_em DESC LIMIT 20`,
          [profissionalId]
        ),
      ]);

      return res.json({
        papel: 'profissional',
        pendente: Number(pendente.rows[0].total),
        pagoNoMes: Number(pagoNoMes.rows[0].total),
        historico: historico.rows.map((r) => ({
          id: r.id,
          valor: r.valor,
          status: r.status,
          criadoEm: r.criado_em,
          pagoEm: r.pago_em,
        })),
      });
    }

    const periodo = periodoDaQuery(req.query);
    if (!periodo) return res.status(400).json({ error: PERIODO_INVALIDO });

    const [receita, comissoesPorProfissional] = await Promise.all([
      queryWithTenant(
        tenantId,
        // Minus the descontos given at fechamento (by the atendimento's booked
        // date, the same date the agendamento's valor counts on). Null bounds
        // are open ("Todo o período").
        `SELECT (SELECT COALESCE(SUM(valor), 0) FROM agendamentos
                 WHERE status = ANY($3)
                   AND ($1::timestamptz IS NULL OR inicio >= $1)
                   AND ($2::timestamptz IS NULL OR inicio < $2))
              - (SELECT COALESCE(SUM(desconto), 0) FROM comandas
                 WHERE status = 'fechada'
                   AND ($1::timestamptz IS NULL OR agendado_para >= $1)
                   AND ($2::timestamptz IS NULL OR agendado_para < $2)) AS total`,
        [periodo.de, periodo.ate, STATUS_COM_RECEITA]
      ),
      queryWithTenant(
        tenantId,
        // Removed profissionais are left out of Financeiro entirely (owner's
        // call, 2026-11-30), even with comissões still pendentes. Inactive
        // (not removed) ones stay listed while they still have comissões to
        // pay (or were paid in the período), since that pause is reversible.
        // Pendente is always the whole balance, whatever the período.
        `WITH somas AS (
           SELECT p.id, u.nome, p.ativo, p.removido_em IS NOT NULL AS removido,
                  COALESCE(SUM(c.valor) FILTER (WHERE c.status = 'pendente'), 0) AS pendente,
                  COALESCE(SUM(c.valor) FILTER (
                    WHERE c.status = 'pago'
                      AND ($1::timestamptz IS NULL OR c.pago_em >= $1)
                      AND ($2::timestamptz IS NULL OR c.pago_em < $2)
                  ), 0) AS pago_no_periodo
           FROM profissionais p
           JOIN usuarios u ON u.id = p.usuario_id
           LEFT JOIN comissoes c ON c.profissional_id = p.id
           WHERE p.removido_em IS NULL
           GROUP BY p.id, u.nome, p.ativo, p.removido_em
         )
         SELECT * FROM somas
         WHERE ativo OR pendente > 0 OR pago_no_periodo > 0
         ORDER BY nome`,
        [periodo.de, periodo.ate]
      ),
    ]);

    res.json({
      papel: req.user!.papel,
      receita: Number(receita.rows[0].total),
      comissoes: comissoesPorProfissional.rows.map((r) => ({
        profissionalId: r.id,
        nome: r.nome,
        ativo: r.ativo,
        removido: r.removido,
        pendente: Number(r.pendente),
        pagoNoPeriodo: Number(r.pago_no_periodo),
      })),
    });
  } catch (error) {
    console.error('[ERROR] Falha ao buscar receita:', error);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};

export const marcarComissoesPagas = async (req: Request, res: Response) => {
  try {
    const result = await queryWithTenant(
      req.user!.tenantId,
      `UPDATE comissoes SET status = 'pago', pago_em = now()
       WHERE profissional_id = $1 AND status = 'pendente'
       RETURNING id, valor`,
      [req.params.profissionalId]
    );
    await auditar(null, req, {
      acao: 'pagou_comissoes',
      entidade: 'profissional',
      entidadeId: req.params.profissionalId,
      detalhes: { quantidade: result.rows.length, total: result.rows.reduce((t, r) => t + Number(r.valor), 0) },
    });
    res.json({ ok: true, quantidade: result.rows.length });
  } catch (error) {
    console.error('[ERROR] Falha ao marcar comissões como pagas:', error);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};

// Os lançamentos de comissão de um profissional (Financeiro → Receita e
// comissões → "Ver lançamentos"): todos os pendentes e os pagos no período
// (de/ate ou todo=1, como em getReceita; sem nada, este mês), com o cliente e
// o serviço da comanda que os gerou.
export const listComissoes = async (req: Request, res: Response) => {
  const periodo = periodoDaQuery(req.query);
  if (!periodo) return res.status(400).json({ error: PERIODO_INVALIDO });
  try {
    const result = await queryWithTenant(
      req.user!.tenantId,
      `SELECT cm.id, cm.valor, cm.percentual, cm.status, cm.criado_em, cm.pago_em,
              s.nome_mostra AS servico_nome, c.nome AS cliente_nome
       FROM comissoes cm
       LEFT JOIN comanda_itens ci ON ci.id = cm.comanda_item_id
       LEFT JOIN servicos s ON s.id = ci.servico_id
       LEFT JOIN comandas co ON co.id = ci.comanda_id
       LEFT JOIN clientes c ON c.id = co.cliente_id
       WHERE cm.profissional_id = $1
         AND (cm.status = 'pendente'
              OR (($2::timestamptz IS NULL OR cm.pago_em >= $2) AND ($3::timestamptz IS NULL OR cm.pago_em < $3)))
       ORDER BY cm.criado_em DESC`,
      [req.params.profissionalId, periodo.de, periodo.ate]
    );
    res.json(
      result.rows.map((r) => ({
        id: r.id,
        valor: r.valor,
        percentual: r.percentual,
        status: r.status,
        criadoEm: r.criado_em,
        pagoEm: r.pago_em,
        servico: r.servico_nome,
        cliente: r.cliente_nome,
      }))
    );
  } catch (error) {
    console.error('[ERROR] Falha ao listar comissões:', error);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};

// Correção de um lançamento pela gestão: o valor, ou o status (pago ↔
// pendente, para desfazer um "Marcar como pago" feito por engano).
export const editarComissao = async (req: Request, res: Response) => {
  const { valor, status } = req.body;
  if (valor !== undefined && (valor === null || valor === '' || !Number.isFinite(Number(valor)) || Number(valor) < 0)) {
    return res.status(400).json({ error: 'Informe um valor igual ou maior que zero.' });
  }
  if (status !== undefined && !['pendente', 'pago'].includes(status)) {
    return res.status(400).json({ error: 'status deve ser pendente ou pago.' });
  }

  try {
    const antes = await queryWithTenant(req.user!.tenantId, `SELECT valor, status FROM comissoes WHERE id = $1`, [req.params.id]);
    const result = await queryWithTenant(
      req.user!.tenantId,
      `UPDATE comissoes SET
         valor = COALESCE($2, valor),
         status = COALESCE($3, status),
         pago_em = CASE
           WHEN COALESCE($3, status) = 'pendente' THEN NULL
           WHEN status = 'pendente' THEN now()
           ELSE pago_em
         END
       WHERE id = $1
       RETURNING id`,
      [req.params.id, valor !== undefined ? Number(valor) : null, status ?? null]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Comissão não encontrada.' });
    }
    await auditar(null, req, { acao: 'alterou_comissao', entidade: 'comissao', entidadeId: req.params.id, detalhes: { antes: antes.rows[0], depois: { valor, status } } });
    res.json({ ok: true });
  } catch (error) {
    console.error('[ERROR] Falha ao editar comissão:', error);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};

export const excluirComissao = async (req: Request, res: Response) => {
  try {
    const result = await queryWithTenant(req.user!.tenantId, `DELETE FROM comissoes WHERE id = $1 RETURNING id, profissional_id, valor, status`, [
      req.params.id,
    ]);
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Comissão não encontrada.' });
    }
    await auditar(null, req, { acao: 'excluiu_comissao', entidade: 'comissao', entidadeId: req.params.id, detalhes: result.rows[0] });
    res.status(204).end();
  } catch (error) {
    console.error('[ERROR] Falha ao excluir comissão:', error);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};
