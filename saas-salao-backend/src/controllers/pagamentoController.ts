import { Request, Response } from 'express';
import { auditar } from '../auditoria/auditoria';
import { queryWithTenant, withTenantTransaction } from '../config/db';

// Central da conferência manual (req. §3/§4): lista sinais e
// fechamentos que o cliente informou ter pago via PIX e que a
// recepção ainda precisa confirmar no extrato. Nenhum gateway é
// consultado — isto é só o "check" manual. Sem filtro de status é o
// livro de registros de pagamento do Financeiro (de/ate por registrado_em).
export const listPagamentos = async (req: Request, res: Response) => {
  try {
    const { status, tipo, forma, de, ate } = req.query;
    const result = await queryWithTenant(
      req.user!.tenantId,
      `SELECT pg.id, pg.tipo, pg.forma, pg.valor, pg.status, pg.registrado_em, pg.validado_em,
              a.id AS agendamento_id, ac.nome AS agendamento_cliente_nome,
              co.id AS comanda_id, cc.nome AS comanda_cliente_nome
       FROM pagamentos pg
       LEFT JOIN agendamentos a ON a.id = pg.agendamento_id
       LEFT JOIN clientes ac ON ac.id = a.cliente_id
       LEFT JOIN comandas co ON co.id = pg.comanda_id
       LEFT JOIN clientes cc ON cc.id = co.cliente_id
       WHERE ($1::text IS NULL OR pg.status = $1)
         AND ($2::text IS NULL OR pg.tipo = $2)
         AND ($3::text IS NULL OR pg.forma = $3)
         AND ($4::timestamptz IS NULL OR pg.registrado_em >= $4)
         AND ($5::timestamptz IS NULL OR pg.registrado_em < $5)
       ORDER BY pg.registrado_em ASC`,
      [status ?? null, tipo ?? null, forma ?? null, de ?? null, ate ?? null]
    );

    res.json(
      result.rows.map((r) => ({
        id: r.id,
        tipo: r.tipo,
        forma: r.forma,
        valor: r.valor,
        status: r.status,
        registradoEm: r.registrado_em,
        validadoEm: r.validado_em,
        cliente: r.agendamento_id
          ? { nome: r.agendamento_cliente_nome, origem: 'agendamento', id: r.agendamento_id }
          : { nome: r.comanda_cliente_nome, origem: 'comanda', id: r.comanda_id },
      }))
    );
  } catch (error) {
    console.error('[ERROR] Falha ao listar pagamentos:', error);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};

export const validarPagamento = async (req: Request, res: Response) => {
  try {
    const validado = await withTenantTransaction(req.user!.tenantId, async (client) => {
      const result = await client.query(
        `UPDATE pagamentos SET status = 'confirmado', validado_em = now()
         WHERE id = $1 AND status = 'aguardando_validacao'
         RETURNING id`,
        [req.params.id]
      );
      if (result.rows.length === 0) return false;
      // Conferir o Pix no extrato é o mesmo que conciliar o recebível dele
      // no Financeiro: as duas telas não podem discordar.
      await client.query(
        `UPDATE contas_receber SET status = 'recebido', recebido_em = current_date, valor_recebido = valor_liquido
         WHERE pagamento_id = $1 AND origem = 'pix' AND status = 'aberto'`,
        [req.params.id]
      );
      await auditar(client, req, { acao: 'validou_pagamento', entidade: 'pagamento', entidadeId: req.params.id });
      return true;
    });
    if (!validado) {
      return res.status(404).json({ error: 'Pagamento não encontrado ou já validado.' });
    }
    res.status(204).send();
  } catch (error) {
    console.error('[ERROR] Falha ao validar pagamento:', error);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};

const FORMAS_REGISTRADAS = ['dinheiro', 'cartao', 'pix'];
const STATUS_PAGAMENTO = ['confirmado', 'aguardando_validacao'];

// Correção de um registro pela gestão (forma, valor, status ou data e hora
// informados errado). Continua sendo só o registro do que a equipe informou — nenhum
// dinheiro se move. validado_em acompanha o status.
export const editarPagamento = async (req: Request, res: Response) => {
  const { forma, valor, status, registradoEm } = req.body;
  if (forma !== undefined && !FORMAS_REGISTRADAS.includes(forma)) {
    return res.status(400).json({ error: 'forma deve ser dinheiro, cartao ou pix.' });
  }
  if (valor !== undefined && (!Number.isFinite(Number(valor)) || Number(valor) < 0 || valor === null || valor === '')) {
    return res.status(400).json({ error: 'Informe um valor igual ou maior que zero.' });
  }
  if (status !== undefined && !STATUS_PAGAMENTO.includes(status)) {
    return res.status(400).json({ error: 'status deve ser confirmado ou aguardando_validacao.' });
  }
  if (registradoEm !== undefined && (typeof registradoEm !== 'string' || Number.isNaN(Date.parse(registradoEm)))) {
    return res.status(400).json({ error: 'registradoEm deve ser uma data e hora válida.' });
  }

  try {
    const antes = await queryWithTenant(req.user!.tenantId, `SELECT forma, valor, status, registrado_em FROM pagamentos WHERE id = $1`, [req.params.id]);
    const result = await queryWithTenant(
      req.user!.tenantId,
      `UPDATE pagamentos SET
         forma = COALESCE($2, forma),
         valor = COALESCE($3, valor),
         status = COALESCE($4, status),
         registrado_em = COALESCE($5::timestamptz, registrado_em),
         validado_em = CASE
           WHEN COALESCE($4, status) = 'aguardando_validacao' THEN NULL
           WHEN status = 'aguardando_validacao' THEN now()
           ELSE validado_em
         END
       WHERE id = $1
       RETURNING id`,
      [
        req.params.id,
        forma ?? null,
        valor !== undefined ? Number(valor) : null,
        status ?? null,
        registradoEm ?? null,
      ]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Pagamento não encontrado.' });
    }
    await auditar(null, req, {
      acao: 'alterou_pagamento',
      entidade: 'pagamento',
      entidadeId: req.params.id,
      detalhes: { antes: antes.rows[0], depois: { forma, valor, status, registradoEm } },
    });
    res.json({ ok: true });
  } catch (error) {
    console.error('[ERROR] Falha ao editar pagamento:', error);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};

// Apaga um registro, sinal ou fechamento. Só o registro: o atendimento e a
// comanda continuam como estão (uma comanda fechada fica "sem pagamento
// registrado"). Para desfazer um fechamento inteiro — comissões e baixa de
// estoque juntos — a gestão reabre ou exclui a comanda em Fechamentos.
export const excluirPagamento = async (req: Request, res: Response) => {
  try {
    // Recebíveis e ordens de split do pagamento saem junto (0034).
    await queryWithTenant(req.user!.tenantId, `DELETE FROM contas_receber WHERE pagamento_id = $1`, [req.params.id]);
    await queryWithTenant(req.user!.tenantId, `DELETE FROM split_pagamentos WHERE pagamento_id = $1`, [req.params.id]);
    const result = await queryWithTenant(
      req.user!.tenantId,
      `DELETE FROM pagamentos WHERE id = $1 RETURNING id, tipo, forma, valor, status, comanda_id, agendamento_id`,
      [req.params.id]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Pagamento não encontrado.' });
    }
    await auditar(null, req, { acao: 'estornou_pagamento', entidade: 'pagamento', entidadeId: req.params.id, detalhes: result.rows[0] });
    res.status(204).end();
  } catch (error) {
    console.error('[ERROR] Falha ao excluir pagamento:', error);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};
