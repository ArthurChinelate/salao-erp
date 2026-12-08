import { Request } from 'express';
import { PoolClient } from 'pg';
import { pool, queryWithTenant, setTenant } from '../config/db';
import { perfilDe } from '../auth/permissoes';

// Trilhas de auditoria das ações críticas (quem excluiu item da comanda,
// alterou preço, estornou pagamento, cancelou, mudou comissão...).
// A tabela é somente inserção (gatilho em 0032). Passe o client da
// transação da própria ação para o log entrar ou sair junto com ela.
export interface EventoAuditoria {
  acao: string;
  entidade: string;
  entidadeId?: unknown;
  detalhes?: Record<string, unknown>;
}

const ipDe = (req?: Request) =>
  (req?.headers['x-forwarded-for'] as string | undefined)?.split(',')[0]?.trim() || req?.ip || null;

export const auditar = async (client: PoolClient | null, req: Request, evento: EventoAuditoria) => {
  const user = req.user!;
  const sql = `INSERT INTO auditoria_logs (salao_id, usuario_id, usuario_nome, perfil, acao, entidade, entidade_id, detalhes, ip)
     VALUES ($1, $2, (SELECT nome FROM usuarios WHERE id = $2), $3, $4, $5, $6, $7, $8)`;
  const params = [
    user.tenantId,
    user.id,
    perfilDe(user),
    evento.acao,
    evento.entidade,
    evento.entidadeId == null ? null : String(evento.entidadeId),
    JSON.stringify(evento.detalhes ?? {}),
    ipDe(req),
  ];
  if (client) await client.query(sql, params);
  else await queryWithTenant(user.tenantId, sql, params);
};

// Eventos de segurança antes de existir req.user (login, troca de unidade).
export const auditarSeguranca = async (
  salaoId: number,
  usuarioId: number | null,
  req: Request,
  evento: EventoAuditoria
) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await setTenant(client, salaoId);
    await client.query(
      `INSERT INTO auditoria_logs (salao_id, usuario_id, usuario_nome, perfil, acao, entidade, entidade_id, detalhes, ip)
       VALUES ($1, $2, (SELECT nome FROM usuarios WHERE id = $2), (SELECT perfil FROM usuarios WHERE id = $2), $3, $4, $5, $6, $7)`,
      [salaoId, usuarioId, evento.acao, evento.entidade, evento.entidadeId == null ? null : String(evento.entidadeId),
        JSON.stringify(evento.detalhes ?? {}), ipDe(req)]
    );
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK');
    console.error('[WARN] auditoria de segurança falhou:', e);
  } finally {
    client.release();
  }
};
