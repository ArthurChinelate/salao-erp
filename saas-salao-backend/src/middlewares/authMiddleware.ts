import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { AuthPayload, PAPEIS, Papel } from '../types/auth';
import { Permissao, temPermissao } from '../auth/permissoes';

// Estendendo o tipo Request do Express para aceitar o usuário
declare global {
  namespace Express {
    interface Request {
      user?: AuthPayload;
    }
  }
}

export const ehTokenDaEquipe = (decoded: unknown): decoded is AuthPayload =>
  typeof decoded === 'object' &&
  decoded !== null &&
  (PAPEIS as readonly unknown[]).includes((decoded as AuthPayload).papel) &&
  (decoded as { tipo?: unknown }).tipo === undefined;

export const authenticateToken = (req: Request, res: Response, next: NextFunction) => {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];

  if (!token) {
    return res.status(401).json({ error: 'Acesso negado. Token não fornecido.' });
  }

  jwt.verify(token, process.env.JWT_SECRET as string, (err, decoded) => {
    // A client account's token (contas/contaCliente.ts) is signed with the
    // same secret but carries no papel: it never opens a staff route.
    if (err || !ehTokenDaEquipe(decoded)) {
      return res.status(403).json({ error: 'Token inválido ou expirado.' });
    }
    req.user = decoded;
    next();
  });
};

// Deve ser usado depois de authenticateToken, que é quem popula req.user.
export const requireRole = (...papeisPermitidos: Papel[]) => {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.user) {
      return res.status(401).json({ error: 'Acesso negado. Token não fornecido.' });
    }
    if (!papeisPermitidos.includes(req.user.papel)) {
      return res.status(403).json({ error: 'Você não tem permissão para acessar este recurso.' });
    }
    next();
  };
};

// RBAC granular (src/auth/permissoes.ts): exige uma permissão do perfil.
export const requirePermissao = (...permissoes: Permissao[]) => {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.user) {
      return res.status(401).json({ error: 'Acesso negado. Token não fornecido.' });
    }
    if (!permissoes.every((p) => temPermissao(req.user, p))) {
      return res.status(403).json({ error: 'Seu perfil não tem permissão para esta ação.' });
    }
    next();
  };
};

// Papel técnico OU perfil com a permissão (ex.: contador lendo o financeiro).
export const requireRoleOuPermissao = (papeis: Papel[], permissao: Permissao) => {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.user) {
      return res.status(401).json({ error: 'Acesso negado. Token não fornecido.' });
    }
    if (papeis.includes(req.user.papel) || temPermissao(req.user, permissao)) return next();
    return res.status(403).json({ error: 'Você não tem permissão para acessar este recurso.' });
  };
};
