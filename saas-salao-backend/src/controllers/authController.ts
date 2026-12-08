import { Request, Response } from 'express';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import { pool, queryWithTenant } from '../config/db';
import { AuthPayload, Perfil } from '../types/auth';
import { PERMISSOES_DO_PERFIL } from '../auth/permissoes';
import { auditarSeguranca } from '../auditoria/auditoria';

const dadosDaUnidade = async (salaoId: number) => {
  const r = await pool.query(
    `SELECT s.id, s.nome, s.nome_unidade, e.id AS empresa_id, e.nome AS empresa_nome
     FROM saloes s JOIN empresas e ON e.id = s.empresa_id WHERE s.id = $1`,
    [salaoId]
  );
  const u = r.rows[0];
  return u
    ? { unidade: { id: u.id, nome: u.nome, nomeUnidade: u.nome_unidade, empresaId: u.empresa_id, empresaNome: u.empresa_nome } }
    : {};
};

// A profissional's own profissionais.id and whether the gestor lets them
// book in their own agenda (profissionais.pode_agendar). Read on every
// /auth/me, so a change in Equipe shows up on their next page load.
const dadosDoProfissional = async (tenantId: number, usuarioId: number, papel: string) => {
  if (papel !== 'profissional') return {};
  const result = await queryWithTenant(tenantId, `SELECT id, pode_agendar FROM profissionais WHERE usuario_id = $1`, [
    usuarioId,
  ]);
  const row = result.rows[0];
  return row ? { profissionalId: row.id, podeAgendar: row.pode_agendar === true } : {};
};

export const login = async (req: Request, res: Response) => {
  const { email, senha } = req.body;

  try {
    const result = await pool.query('SELECT * FROM usuarios WHERE email = $1 AND removido_em IS NULL', [email]);
    
    if (result.rows.length === 0) {
      return res.status(401).json({ error: 'Credenciais inválidas.' });
    }

    const usuario = result.rows[0];
    const senhaValida = await bcrypt.compare(senha, usuario.senha_hash);

    if (!senhaValida) {
      await auditarSeguranca(usuario.salao_id, usuario.id, req, { acao: 'login_falhou', entidade: 'usuario', entidadeId: usuario.id });
      return res.status(401).json({ error: 'Credenciais inválidas.' });
    }

    if (!usuario.ativo) {
      return res.status(401).json({ error: 'Esta conta foi desativada.' });
    }

    const payload: AuthPayload = { id: usuario.id, tenantId: usuario.salao_id, papel: usuario.papel, perfil: usuario.perfil };
    const token = jwt.sign(payload, process.env.JWT_SECRET as string, { expiresIn: '8h' });
    await auditarSeguranca(usuario.salao_id, usuario.id, req, { acao: 'login', entidade: 'usuario', entidadeId: usuario.id });

    res.json({
      token,
      usuario: {
        id: usuario.id,
        nome: usuario.nome,
        papel: usuario.papel,
        perfil: usuario.perfil,
        permissoes: PERMISSOES_DO_PERFIL[usuario.perfil as Perfil],
        ...(await dadosDaUnidade(usuario.salao_id)),
        ...(await dadosDoProfissional(usuario.salao_id, usuario.id, usuario.papel)),
      },
    });
  } catch (error) {
    console.error('[ERROR] Falha no login:', error);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};

export const me = async (req: Request, res: Response) => {
  try {
    const result = await pool.query(
      'SELECT id, nome, email, papel, perfil, salao_id FROM usuarios WHERE id = $1',
      [req.user!.id]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Usuário não encontrado.' });
    }

    const usuario = result.rows[0];
    // Em outra unidade (troca de unidade), papel/perfil e tenant vêm do token.
    const tenantId = req.user!.tenantId;
    const papel = req.user!.papel;
    const perfil = (req.user!.perfil ?? usuario.perfil) as Perfil;
    res.json({
      id: usuario.id,
      nome: usuario.nome,
      email: usuario.email,
      papel,
      perfil,
      permissoes: PERMISSOES_DO_PERFIL[perfil],
      salaoId: tenantId,
      ...(await dadosDaUnidade(tenantId)),
      ...(await dadosDoProfissional(tenantId, usuario.id, papel)),
    });
  } catch (error) {
    console.error('[ERROR] Falha ao buscar usuário autenticado:', error);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};

export const SENHA_MINIMA = 6;

export const alterarMinhaSenha = async (req: Request, res: Response) => {
  const { senhaAtual, novaSenha } = req.body;

  if (!senhaAtual || !novaSenha) {
    return res.status(400).json({ error: 'Informe a senha atual e a nova senha.' });
  }
  if (typeof novaSenha !== 'string' || novaSenha.length < SENHA_MINIMA) {
    return res.status(400).json({ error: `A nova senha deve ter pelo menos ${SENHA_MINIMA} caracteres.` });
  }

  try {
    const result = await pool.query('SELECT senha_hash FROM usuarios WHERE id = $1', [req.user!.id]);
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Usuário não encontrado.' });
    }

    const senhaValida = await bcrypt.compare(senhaAtual, result.rows[0].senha_hash);
    if (!senhaValida) {
      return res.status(400).json({ error: 'A senha atual está incorreta.' });
    }

    const senhaHash = await bcrypt.hash(novaSenha, 10);
    await pool.query('UPDATE usuarios SET senha_hash = $1 WHERE id = $2', [senhaHash, req.user!.id]);
    res.status(204).end();
  } catch (error) {
    console.error('[ERROR] Falha ao alterar a própria senha:', error);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};
