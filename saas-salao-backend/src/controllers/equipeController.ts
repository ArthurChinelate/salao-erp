import { Request, Response } from 'express';
import crypto from 'crypto';
import bcrypt from 'bcrypt';
import { pool, queryWithTenant, withTenantTransaction } from '../config/db';
import { PAPEIS, PERFIS, PAPEL_DO_PERFIL, Papel, Perfil } from '../types/auth';
import { perfilDe, temPermissao } from '../auth/permissoes';
import { auditar } from '../auditoria/auditoria';

// Perfil (RBAC do ERP) manda no papel técnico; quem manda só papel (telas
// antigas) recebe o perfil padrão dele. Só o dono cria/promove outro dono,
// e só quem pode editar comissões mexe no percentual.
const resolverPerfil = (req: Request, perfil: unknown, papel: unknown): { perfil?: Perfil; papel?: Papel; erro?: string } => {
  if (perfil !== undefined && perfil !== null) {
    if (!(PERFIS as readonly unknown[]).includes(perfil)) return { erro: 'perfil inválido.' };
    if (perfil === 'dono' && perfilDe(req.user!) !== 'dono') return { erro: 'Só o dono pode dar o perfil de dono.' };
    return { perfil: perfil as Perfil, papel: PAPEL_DO_PERFIL[perfil as Perfil] };
  }
  if (papel !== undefined && papel !== null) {
    if (!(PAPEIS as readonly unknown[]).includes(papel)) return { erro: 'papel inválido.' };
    return { papel: papel as Papel };
  }
  return {};
};
import { SENHA_MINIMA } from './authController';

// usuarios has no RLS (see 0001_init.sql), so every query here must
// filter by salao_id itself instead of relying on queryWithTenant's
// session GUC — that GUC still gets set (harmless) since we join
// against profissionais, which IS RLS-scoped.

function gerarSenhaTemporaria() {
  return crypto.randomBytes(6).toString('base64url'); // 8 chars, url-safe
}

export const listEquipe = async (req: Request, res: Response) => {
  try {
    const result = await queryWithTenant(
      req.user!.tenantId,
      `SELECT u.id, u.nome, u.email, u.papel, u.perfil, u.ativo,
              p.id AS profissional_id, p.cor, p.comissao_percentual, p.ativo AS profissional_ativo,
              p.pode_editar_duracoes, p.pode_agendar
       FROM usuarios u
       LEFT JOIN profissionais p ON p.usuario_id = u.id
       WHERE u.salao_id = $1 AND u.removido_em IS NULL
       ORDER BY u.nome`,
      [req.user!.tenantId]
    );
    res.json(
      result.rows.map((r) => ({
        id: r.id,
        nome: r.nome,
        email: r.email,
        papel: r.papel,
        perfil: r.perfil,
        ativo: r.ativo,
        profissionalId: r.profissional_id,
        cor: r.cor,
        comissaoPercentual: r.comissao_percentual !== null ? Number(r.comissao_percentual) : null,
        podeEditarDuracoes: r.pode_editar_duracoes ?? false,
        podeAgendar: r.pode_agendar ?? false,
      }))
    );
  } catch (error) {
    console.error('[ERROR] Falha ao listar equipe:', error);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};

export const createMembro = async (req: Request, res: Response) => {
  const { nome, email, cor, comissaoPercentual, podeEditarDuracoes, podeAgendar } = req.body;
  const resolvido = resolverPerfil(req, req.body.perfil, req.body.papel);
  if (resolvido.erro) return res.status(resolvido.erro.startsWith('Só') ? 403 : 400).json({ error: resolvido.erro });
  const { papel, perfil } = resolvido;

  if (!nome || !email || !papel) {
    return res.status(400).json({ error: 'nome, email e perfil são obrigatórios.' });
  }
  if (comissaoPercentual != null && Number(comissaoPercentual) !== 0 && !temPermissao(req.user, 'comissao.editar')) {
    return res.status(403).json({ error: 'Seu perfil não pode definir comissões.' });
  }

  const senhaTemporaria = gerarSenhaTemporaria();
  const senhaHash = await bcrypt.hash(senhaTemporaria, 10);

  try {
    // usuario + profissionais commit together: a failed profissionais insert
    // must not leave a usuario behind whose email then 409s every retry.
    const { usuario, profissionalId } = await withTenantTransaction(req.user!.tenantId, async (client) => {
      const {
        rows: [usuario],
      } = await client.query(
        `INSERT INTO usuarios (salao_id, nome, email, senha_hash, papel, perfil) VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING id, nome, email, papel, perfil, ativo`,
        [req.user!.tenantId, nome, email, senhaHash, papel, perfil ?? null]
      );
      await auditar(client, req, {
        acao: 'criou_usuario',
        entidade: 'usuario',
        entidadeId: usuario.id,
        detalhes: { nome, email, perfil: usuario.perfil, comissaoPercentual: comissaoPercentual ?? null },
      });

      let profissionalId: number | null = null;
      if (papel === 'profissional') {
        const {
          rows: [p],
        } = await client.query(
          `INSERT INTO profissionais (salao_id, usuario_id, cor, comissao_percentual, pode_editar_duracoes, pode_agendar)
           VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
          [req.user!.tenantId, usuario.id, cor ?? '#64748B', comissaoPercentual ?? 0, podeEditarDuracoes === true, podeAgendar === true]
        );
        profissionalId = p.id;
      }
      return { usuario, profissionalId };
    });

    res.status(201).json({ ...usuario, profissionalId, senhaTemporaria });
  } catch (error: any) {
    if (error?.code === '23505') {
      return res.status(409).json({ error: 'Já existe uma conta com este e-mail.' });
    }
    console.error('[ERROR] Falha ao criar membro da equipe:', error);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};

export const updateMembro = async (req: Request, res: Response) => {
  const { nome, email, ativo, cor, comissaoPercentual, podeEditarDuracoes, podeAgendar } = req.body;
  const usuarioId = Number(req.params.id);
  const resolvido = resolverPerfil(req, req.body.perfil, req.body.papel);
  if (resolvido.erro) return res.status(resolvido.erro.startsWith('Só') ? 403 : 400).json({ error: resolvido.erro });
  const { papel, perfil } = resolvido;
  if (comissaoPercentual !== undefined && comissaoPercentual !== null && !temPermissao(req.user, 'comissao.editar')) {
    return res.status(403).json({ error: 'Seu perfil não pode alterar comissões.' });
  }
  if (ativo === false && usuarioId === req.user!.id) {
    return res.status(400).json({ error: 'Você não pode desativar sua própria conta.' });
  }

  try {
    const resultado = await withTenantTransaction(req.user!.tenantId, async (client) => {
      const {
        rows: [usuarioAtual],
      } = await client.query(`SELECT id, papel, perfil FROM usuarios WHERE id = $1 AND salao_id = $2 AND removido_em IS NULL`, [
        usuarioId,
        req.user!.tenantId,
      ]);
      if (!usuarioAtual) return null;

      const {
        rows: [usuario],
      } = await client.query(
        `UPDATE usuarios SET
           nome = COALESCE($1, nome),
           email = COALESCE($2, email),
           papel = COALESCE($3, papel),
           ativo = COALESCE($4, ativo),
           perfil = COALESCE($7, CASE WHEN $3::text IS NOT NULL AND $3::text <> papel THEN NULL ELSE perfil END)
         WHERE id = $5 AND salao_id = $6
         RETURNING id, nome, email, papel, perfil, ativo`,
        [nome, email, papel, ativo, usuarioId, req.user!.tenantId, perfil ?? null]
      );
      if (usuarioAtual.perfil === 'dono' && usuario.perfil !== 'dono' && perfilDe(req.user!) !== 'dono') {
        throw Object.assign(new Error('dono'), { httpStatus: 403 });
      }
      const { rows: [antes] } = await client.query(`SELECT comissao_percentual FROM profissionais WHERE usuario_id = $1`, [usuarioId]);
      const mudancas: Record<string, unknown> = {};
      if (usuarioAtual.perfil !== usuario.perfil) mudancas.perfil = { de: usuarioAtual.perfil, para: usuario.perfil };
      if (comissaoPercentual != null && antes && Number(antes.comissao_percentual) !== Number(comissaoPercentual)) {
        mudancas.comissaoPercentual = { de: Number(antes.comissao_percentual), para: Number(comissaoPercentual) };
      }
      if (ativo !== undefined && ativo !== null) mudancas.ativo = ativo;
      if (Object.keys(mudancas).length) {
        await auditar(client, req, { acao: 'alterou_usuario', entidade: 'usuario', entidadeId: usuarioId, detalhes: mudancas });
      }

      const papelFinal = usuario.papel;
      const { rows: profRows } = await client.query(`SELECT id FROM profissionais WHERE usuario_id = $1`, [usuarioId]);
      let profissionalId: number | null = profRows[0]?.id ?? null;

      if (papelFinal === 'profissional' && !profissionalId) {
        const {
          rows: [p],
        } = await client.query(
          `INSERT INTO profissionais (salao_id, usuario_id, cor, comissao_percentual, pode_editar_duracoes, pode_agendar)
           VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
          [req.user!.tenantId, usuarioId, cor ?? '#64748B', comissaoPercentual ?? 0, podeEditarDuracoes === true, podeAgendar === true]
        );
        profissionalId = p.id;
      } else if (profissionalId) {
        await client.query(
          `UPDATE profissionais SET
             cor = COALESCE($1, cor),
             comissao_percentual = COALESCE($2, comissao_percentual),
             ativo = $3,
             pode_editar_duracoes = COALESCE($5, pode_editar_duracoes),
             pode_agendar = COALESCE($6, pode_agendar)
           WHERE id = $4`,
          [
            cor, comissaoPercentual, papelFinal === 'profissional' ? usuario.ativo : false, profissionalId,
            typeof podeEditarDuracoes === 'boolean' ? podeEditarDuracoes : null,
            typeof podeAgendar === 'boolean' ? podeAgendar : null,
          ]
        );
      }
      return { usuario, profissionalId };
    });

    if (!resultado) {
      return res.status(404).json({ error: 'Membro não encontrado.' });
    }
    const { usuario, profissionalId } = resultado;
    res.json({ ...usuario, profissionalId });
  } catch (error: any) {
    if (error?.httpStatus === 403) {
      return res.status(403).json({ error: 'Só o dono pode alterar o perfil de outro dono.' });
    }
    if (error?.code === '23505') {
      return res.status(409).json({ error: 'Já existe uma conta com este e-mail.' });
    }
    console.error('[ERROR] Falha ao atualizar membro da equipe:', error);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};

// Passwords are stored as bcrypt hashes, so the gestor can never read a
// member's current one — only replace it, either with one they choose
// (novaSenha) or a generated temporary one, returned once in the response.
export const redefinirSenha = async (req: Request, res: Response) => {
  const usuarioId = Number(req.params.id);
  const novaSenha = req.body?.novaSenha;

  if (novaSenha !== undefined && novaSenha !== null && novaSenha !== '') {
    if (typeof novaSenha !== 'string' || novaSenha.length < SENHA_MINIMA) {
      return res.status(400).json({ error: `A senha deve ter pelo menos ${SENHA_MINIMA} caracteres.` });
    }
  }
  const senhaTemporaria = novaSenha || gerarSenhaTemporaria();
  const senhaHash = await bcrypt.hash(senhaTemporaria, 10);

  try {
    const { rows } = await pool.query(
      `UPDATE usuarios SET senha_hash = $1 WHERE id = $2 AND salao_id = $3 AND removido_em IS NULL RETURNING id`,
      [senhaHash, usuarioId, req.user!.tenantId]
    );
    if (rows.length === 0) {
      return res.status(404).json({ error: 'Membro não encontrado.' });
    }
    res.json({ senhaTemporaria });
  } catch (error) {
    console.error('[ERROR] Falha ao redefinir senha:', error);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};

type ResultadoRemocao =
  | { status: 404 | 400; error: string }
  | { status: 409; error: string; agendamentosFuturos?: { id: number; inicio: string; cliente: string }[] }
  | { status: 200; resultado: 'excluido' | 'arquivado'; comissoesPendentes: number };

// DELETE /api/equipe/:id — "Remover profissional" (gestor only, like the rest
// of this router). Same idea as Remover serviço (servicoController):
// - refused while the profissional still has upcoming agendamentos (the
//   gestor moves them to someone else or cancels them first, so no cliente is
//   left booked with nobody) or an aberta comanda with an item of theirs
//   (fechar it first: that's what writes their comissão);
// - with any history (agendamentos, comanda itens, comissões, alertas) they
//   are archived: usuario + profissional get removido_em and ativo = false,
//   so login, Equipe, the Agenda and every booking path drop them, while
//   past agendamentos, comandas, receita and comissões still show their name.
//   They leave Financeiro too, comissões pendentes included (the modal
//   warns the gestor to settle them first);
// - with no history they are deleted for real.
// Their horários, horários fechados and serviço links go either way.
export const removerProfissional = async (req: Request, res: Response) => {
  const usuarioId = Number(req.params.id);
  if (!Number.isInteger(usuarioId)) {
    return res.status(404).json({ error: 'Membro não encontrado.' });
  }
  if (usuarioId === req.user!.id) {
    return res.status(400).json({ error: 'Você não pode remover sua própria conta.' });
  }

  try {
    const r = await withTenantTransaction<ResultadoRemocao>(req.user!.tenantId, async (client) => {
      const {
        rows: [membro],
      } = await client.query(
        `SELECT u.id, p.id AS profissional_id
         FROM usuarios u LEFT JOIN profissionais p ON p.usuario_id = u.id
         WHERE u.id = $1 AND u.salao_id = $2 AND u.removido_em IS NULL`,
        [usuarioId, req.user!.tenantId]
      );
      if (!membro) return { status: 404, error: 'Membro não encontrado.' };
      if (!membro.profissional_id) {
        return { status: 400, error: 'Só profissionais podem ser removidos. Para os demais, desative a conta.' };
      }
      const profissionalId: number = membro.profissional_id;

      // Same row lock every new agendamento takes (conflitos.ts and
      // autoatendimento.ts), so none can be booked while this runs.
      await client.query(`SELECT id FROM profissionais WHERE id = $1 FOR UPDATE`, [profissionalId]);

      const { rows: futuros } = await client.query(
        `SELECT a.id, a.inicio, c.nome AS cliente
         FROM agendamentos a JOIN clientes c ON c.id = a.cliente_id
         WHERE a.profissional_id = $1 AND a.status = 'confirmado' AND a.fim > now()
         ORDER BY a.inicio`,
        [profissionalId]
      );
      if (futuros.length > 0) {
        return {
          status: 409,
          error:
            futuros.length === 1
              ? 'Este profissional ainda tem 1 agendamento marcado. Passe-o para outro profissional ou cancele antes de remover.'
              : `Este profissional ainda tem ${futuros.length} agendamentos marcados. Passe-os para outro profissional ou cancele antes de remover.`,
          agendamentosFuturos: futuros.map((f) => ({ id: f.id, inicio: f.inicio, cliente: f.cliente })),
        };
      }

      const {
        rows: [abertas],
      } = await client.query(
        `SELECT COUNT(DISTINCT ci.comanda_id)::int AS n
         FROM comanda_itens ci JOIN comandas co ON co.id = ci.comanda_id
         WHERE ci.profissional_id = $1 AND co.status = 'aberta'`,
        [profissionalId]
      );
      if (abertas.n > 0) {
        return {
          status: 409,
          error: `Este profissional tem ${abertas.n === 1 ? '1 comanda aberta' : `${abertas.n} comandas abertas`} com atendimentos dele. Feche ou exclua antes de remover.`,
        };
      }

      const {
        rows: [hist],
      } = await client.query(
        `SELECT EXISTS (SELECT 1 FROM agendamentos WHERE profissional_id = $1)
             OR EXISTS (SELECT 1 FROM comanda_itens WHERE profissional_id = $1)
             OR EXISTS (SELECT 1 FROM comissoes WHERE profissional_id = $1)
             OR EXISTS (SELECT 1 FROM alertas WHERE profissional_id = $1) AS tem,
                (SELECT COALESCE(SUM(valor), 0) FROM comissoes WHERE profissional_id = $1 AND status = 'pendente')
                  AS comissoes_pendentes`,
        [profissionalId]
      );
      const comissoesPendentes = Number(hist.comissoes_pendentes);

      await client.query(`DELETE FROM servicos_profissionais WHERE profissional_id = $1`, [profissionalId]);
      await client.query(`DELETE FROM horarios_profissionais WHERE profissional_id = $1`, [profissionalId]);
      await client.query(`DELETE FROM bloqueios_profissionais WHERE profissional_id = $1`, [profissionalId]);

      const arquivar = async () => {
        await client.query(`UPDATE profissionais SET ativo = false, removido_em = now() WHERE id = $1`, [
          profissionalId,
        ]);
        await client.query(`UPDATE usuarios SET ativo = false, removido_em = now() WHERE id = $1 AND salao_id = $2`, [
          usuarioId,
          req.user!.tenantId,
        ]);
        return { status: 200 as const, resultado: 'arquivado' as const, comissoesPendentes };
      };

      if (hist.tem) return arquivar();

      // No history of their own — but the usuario may still be referenced
      // elsewhere (a reengajamento they sent, a conversa they assumed…).
      // Try the real delete and fall back to archiving if anything points at it.
      await client.query('SAVEPOINT remover_profissional');
      try {
        await client.query(`DELETE FROM profissionais WHERE id = $1`, [profissionalId]);
        await client.query(`DELETE FROM usuarios WHERE id = $1 AND salao_id = $2`, [usuarioId, req.user!.tenantId]);
        return { status: 200, resultado: 'excluido', comissoesPendentes: 0 };
      } catch (error: any) {
        if (error?.code !== '23503') throw error;
        await client.query('ROLLBACK TO SAVEPOINT remover_profissional');
        return arquivar();
      }
    });

    if (r.status !== 200) {
      const { status, ...corpo } = r;
      return res.status(status).json(corpo);
    }
    res.json({ resultado: r.resultado, comissoesPendentes: r.comissoesPendentes });
  } catch (error) {
    console.error('[ERROR] Falha ao remover profissional:', error);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};
