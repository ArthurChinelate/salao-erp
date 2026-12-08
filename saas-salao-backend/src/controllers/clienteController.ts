import { Request, Response } from 'express';
import bcrypt from 'bcrypt';
import { queryWithTenant, withTenantTransaction } from '../config/db';
import {
  EMAIL_RE,
  SENHA_MINIMA_CLIENTE,
  anonimizarCliente,
  cpfValido,
  inserirConta,
  mascararCpf,
  mensagemDeConflito,
  somenteDigitos,
} from '../contas/contaCliente';

// Every papel that can open Clientes (profissional included) sees the CPF
// only masked; the full number is on GET /:id/conta, gestor/recepção only.
const comCpfMascarado = ({ cpf, ...cliente }: Record<string, any>) => ({ ...cliente, cpf_mascarado: mascararCpf(cpf) });

export const listClientes = async (req: Request, res: Response) => {
  try {
    const busca = typeof req.query.busca === 'string' ? req.query.busca.trim() : '';
    // ?exclusao=pendente: only clients who asked for their data to be deleted.
    const soExclusaoPendente = req.query.exclusao === 'pendente';

    const result = await queryWithTenant(
      req.user!.tenantId,
      `SELECT c.id, c.nome, c.telefone, c.email, c.observacoes, c.atencao_especial, c.cpf,
              cc.id IS NOT NULL AS tem_conta, cc.exclusao_solicitada_em IS NOT NULL AS exclusao_solicitada,
              -- Cargas de pacote que a cliente ainda tem (todos os serviços).
              (SELECT COALESCE(SUM(GREATEST(cp.cargas_total
                        - (SELECT count(*) FROM comanda_itens u WHERE u.cliente_pacote_id = cp.id), 0)), 0)::int
               FROM cliente_pacotes cp WHERE cp.cliente_id = c.id) AS cargas_pacote
       FROM clientes c
       LEFT JOIN contas_clientes cc ON cc.cliente_id = c.id
       WHERE ($1 = '' OR c.nome ILIKE '%' || $1 || '%' OR c.telefone ILIKE '%' || $1 || '%')
         AND (NOT $2 OR cc.exclusao_solicitada_em IS NOT NULL)
       ORDER BY c.nome
       LIMIT 50`,
      [busca, soExclusaoPendente]
    );
    res.json(result.rows.map(comCpfMascarado));
  } catch (error) {
    console.error('[ERROR] Falha ao listar clientes:', error);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};

export const getCliente = async (req: Request, res: Response) => {
  try {
    const result = await queryWithTenant(
      req.user!.tenantId,
      `SELECT c.id, c.nome, c.telefone, c.email, c.observacoes, c.atencao_especial, c.criado_em, c.cpf,
              cc.id IS NOT NULL AS tem_conta, cc.exclusao_solicitada_em IS NOT NULL AS exclusao_solicitada
       FROM clientes c
       LEFT JOIN contas_clientes cc ON cc.cliente_id = c.id
       WHERE c.id = $1`,
      [req.params.id]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Cliente não encontrado.' });
    }
    res.json(comCpfMascarado(result.rows[0]));
  } catch (error) {
    console.error('[ERROR] Falha ao buscar cliente:', error);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};

export const createCliente = async (req: Request, res: Response) => {
  const { nome, telefone, email, observacoes } = req.body;

  if (!nome || !telefone) {
    return res.status(400).json({ error: 'nome e telefone são obrigatórios.' });
  }

  try {
    const result = await queryWithTenant(
      req.user!.tenantId,
      `INSERT INTO clientes (salao_id, nome, telefone, email, observacoes)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, nome, telefone, email, observacoes, atencao_especial`,
      [req.user!.tenantId, nome, telefone, email ?? null, observacoes ?? null]
    );
    res.status(201).json(result.rows[0]);
  } catch (error: any) {
    if (error.code === '23505') {
      return res.status(409).json({ error: 'Já existe um cliente com este telefone.' });
    }
    console.error('[ERROR] Falha ao criar cliente:', error);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};

export const updateCliente = async (req: Request, res: Response) => {
  const { nome, telefone, email, observacoes, atencaoEspecial } = req.body;

  try {
    const result = await withTenantTransaction(req.user!.tenantId, async (client) => {
      const atualizado = await client.query(
        `UPDATE clientes SET
           nome = COALESCE($1, nome),
           telefone = COALESCE($2, telefone),
           email = COALESCE($3, email),
           observacoes = COALESCE($4, observacoes),
           atencao_especial = COALESCE($5, atencao_especial)
         WHERE id = $6
         RETURNING id, nome, telefone, email, observacoes, atencao_especial`,
        [nome, telefone, email, observacoes, atencaoEspecial, req.params.id]
      );
      // A client account logs in with the cliente's e-mail: keep them equal.
      if (atualizado.rows.length > 0 && typeof email === 'string' && email.trim()) {
        await client.query(`UPDATE contas_clientes SET email = lower(trim($1)) WHERE cliente_id = $2`, [
          email,
          atualizado.rows[0].id,
        ]);
      }
      return atualizado;
    });

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Cliente não encontrado.' });
    }
    res.json(result.rows[0]);
  } catch (error: any) {
    if (error.constraint === 'contas_clientes_salao_id_email_key') {
      return res.status(409).json({ error: mensagemDeConflito(error) });
    }
    if (error.code === '23505') {
      return res.status(409).json({ error: 'Já existe um cliente com este telefone.' });
    }
    console.error('[ERROR] Falha ao atualizar cliente:', error);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};

// ---------- Conta online do cliente (gestor/recepção) ----------
// The login a client uses on the salão's public page. The recepção can
// create one for any cliente, edit it, reset its password or remove it,
// and complete a client's LGPD deletion request.

// GET /api/clientes/:id/conta — includes the full CPF.
export const getContaCliente = async (req: Request, res: Response) => {
  try {
    const result = await queryWithTenant(
      req.user!.tenantId,
      `SELECT c.cpf, cc.id AS conta_id, cc.email, cc.consentimento_em, cc.consentimento_versao,
              u.nome AS consentimento_registrado_por, cc.exclusao_solicitada_em, cc.criado_em
       FROM clientes c
       LEFT JOIN contas_clientes cc ON cc.cliente_id = c.id
       LEFT JOIN usuarios u ON u.id = cc.consentimento_registrado_por
       WHERE c.id = $1`,
      [req.params.id]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Cliente não encontrado.' });
    }
    const r = result.rows[0];
    res.json({
      cpf: r.cpf,
      conta: r.conta_id
        ? {
            email: r.email,
            consentimentoEm: r.consentimento_em,
            consentimentoVersao: r.consentimento_versao,
            // null = the client accepted it on the page themself.
            consentimentoRegistradoPor: r.consentimento_registrado_por,
            exclusaoSolicitadaEm: r.exclusao_solicitada_em,
            criadoEm: r.criado_em,
          }
        : null,
    });
  } catch (error) {
    console.error('[ERROR] Falha ao buscar conta do cliente:', error);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};

// PUT /api/clientes/:id/conta  { email, cpf, senha?, consentimento? }
// Creates the account (senha and consentimento: true required — the
// recepção confirms the client agreed to the privacy notice, and is
// recorded as who registered it) or updates it (senha optional = reset).
// Nome and telefone stay on PUT /api/clientes/:id.
export const salvarContaCliente = async (req: Request, res: Response) => {
  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  const cpf = somenteDigitos(req.body?.cpf);
  const { senha, consentimento } = req.body ?? {};
  if (!EMAIL_RE.test(email)) return res.status(400).json({ error: 'Informe um e-mail válido.' });
  if (!cpfValido(cpf)) return res.status(400).json({ error: 'Informe um CPF válido.' });
  if (senha !== undefined && senha !== '' && (typeof senha !== 'string' || senha.length < SENHA_MINIMA_CLIENTE)) {
    return res.status(400).json({ error: `A senha deve ter pelo menos ${SENHA_MINIMA_CLIENTE} caracteres.` });
  }
  const senhaHash = typeof senha === 'string' && senha !== '' ? await bcrypt.hash(senha, 10) : null;
  const { tenantId, id: usuarioId } = req.user!;

  try {
    const resultado = await withTenantTransaction(tenantId, async (client) => {
      const cliente = await client.query(`SELECT id FROM clientes WHERE id = $1 FOR UPDATE`, [req.params.id]);
      if (cliente.rows.length === 0) return { status: 404, error: 'Cliente não encontrado.' };
      const clienteId = cliente.rows[0].id as number;
      const existente = await client.query(`SELECT id FROM contas_clientes WHERE cliente_id = $1`, [clienteId]);

      if (existente.rows.length === 0) {
        if (!senhaHash) return { status: 400, error: 'Defina uma senha inicial para a conta.' };
        if (consentimento !== true) {
          return { status: 400, error: 'Confirme que o cliente concordou com o aviso de privacidade.' };
        }
      }
      await client.query(`UPDATE clientes SET email = $1, cpf = $2 WHERE id = $3`, [email, cpf, clienteId]);
      if (existente.rows.length === 0) {
        await inserirConta(client, tenantId, clienteId, email, senhaHash!, usuarioId);
        return { status: 201 };
      }
      await client.query(
        `UPDATE contas_clientes SET email = $1, senha_hash = COALESCE($2, senha_hash) WHERE cliente_id = $3`,
        [email, senhaHash, clienteId]
      );
      return { status: 200 };
    });
    if (resultado.error) return res.status(resultado.status).json({ error: resultado.error });
    res.status(resultado.status).json({ ok: true });
  } catch (error) {
    const mensagem = mensagemDeConflito(error);
    if (mensagem) return res.status(409).json({ error: mensagem });
    console.error('[ERROR] Falha ao salvar conta do cliente:', error);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};

// DELETE /api/clientes/:id/conta — removes the login; the cliente record
// and its history stay.
export const removerContaCliente = async (req: Request, res: Response) => {
  try {
    const result = await queryWithTenant(req.user!.tenantId, `DELETE FROM contas_clientes WHERE cliente_id = $1`, [
      req.params.id,
    ]);
    if (!result.rowCount) return res.status(404).json({ error: 'Esse cliente não tem conta.' });
    res.status(204).end();
  } catch (error) {
    console.error('[ERROR] Falha ao remover conta do cliente:', error);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};

// POST /api/clientes/:id/excluir-dados — completes an LGPD deletion
// (requested on the page, or in person): anonymizes the record and
// removes the account. Agendamentos and comandas keep pointing at the
// anonymized record so the salão's receita stays whole.
export const excluirDadosCliente = async (req: Request, res: Response) => {
  try {
    const clienteId = Number(req.params.id);
    if (!Number.isInteger(clienteId)) return res.status(404).json({ error: 'Cliente não encontrado.' });
    const ok = await anonimizarCliente(req.user!.tenantId, clienteId);
    if (!ok) return res.status(404).json({ error: 'Cliente não encontrado.' });
    res.status(204).end();
  } catch (error) {
    console.error('[ERROR] Falha ao excluir dados do cliente:', error);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};

// Pacotes da cliente (perfil): cada pacote comprado, com as cargas usadas e
// restantes e o histórico de atendimentos que consumiram uma carga. Uma
// carga conta como usada quando a comanda do atendimento foi fechada
// (agendamento concluído); reabrir a comanda devolve a carga.
export const listPacotesCliente = async (req: Request, res: Response) => {
  try {
    const tenantId = req.user!.tenantId;
    const pacotes = await queryWithTenant(
      tenantId,
      `SELECT cp.id, cp.cargas_total, cp.criado_em, cp.servico_id,
              pac.nome_mostra AS pacote_nome, s.nome_mostra AS servico_nome,
              (SELECT count(*) FROM comanda_itens u WHERE u.cliente_pacote_id = cp.id)::int AS cargas_usadas
       FROM cliente_pacotes cp
       JOIN servicos pac ON pac.id = cp.pacote_id
       JOIN servicos s ON s.id = cp.servico_id
       WHERE cp.cliente_id = $1
       ORDER BY cp.criado_em DESC, cp.id DESC`,
      [req.params.id]
    );
    const ids = pacotes.rows.map((p) => p.id);
    const usos = ids.length
      ? await queryWithTenant(
          tenantId,
          `SELECT ci.cliente_pacote_id, co.id AS comanda_id, COALESCE(co.agendado_para, co.fechada_em) AS data,
                  u.nome AS profissional_nome
           FROM comanda_itens ci
           JOIN comandas co ON co.id = ci.comanda_id
           JOIN profissionais p ON p.id = ci.profissional_id
           JOIN usuarios u ON u.id = p.usuario_id
           WHERE ci.cliente_pacote_id = ANY($1::int[])
           ORDER BY data, ci.id`,
          [ids]
        )
      : { rows: [] as any[] };
    res.json(
      pacotes.rows.map((p) => ({
        id: p.id,
        pacoteNome: p.pacote_nome,
        servico: { id: p.servico_id, nome: p.servico_nome },
        cargasTotal: p.cargas_total,
        cargasUsadas: p.cargas_usadas,
        cargasRestantes: Math.max(p.cargas_total - p.cargas_usadas, 0),
        compradoEm: p.criado_em,
        usos: usos.rows
          .filter((u) => u.cliente_pacote_id === p.id)
          .map((u) => ({ comandaId: u.comanda_id, data: u.data, profissional: u.profissional_nome })),
      }))
    );
  } catch (error) {
    console.error('[ERROR] Falha ao listar pacotes da cliente:', error);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};
