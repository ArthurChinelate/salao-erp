import { Pool, PoolClient } from 'pg';
import dotenv from 'dotenv';

dotenv.config();

// Hosted Postgres (Render, Neon, ...) is reached via DATABASE_URL and requires
// SSL; local dev keeps using discrete DB_* vars with no SSL.
export const pool = process.env.DATABASE_URL
  ? new Pool({
      connectionString: process.env.DATABASE_URL,
      ssl: { rejectUnauthorized: false },
    })
  : new Pool({
      user: process.env.DB_USER,
      host: process.env.DB_HOST,
      database: process.env.DB_NAME,
      password: process.env.DB_PASSWORD,
      port: Number(process.env.DB_PORT),
    });

// Runs fn inside one transaction on one pooled client, rolling back on any
// throw. No tenant context is set — use withTenantTransaction for RLS tables,
// or call setTenant(client, id) once the tenant is known (criarSalao.ts creates it
// mid-transaction).
export const withTransaction = async <T>(fn: (client: PoolClient) => Promise<T>) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const res = await fn(client);
    await client.query('COMMIT');
    return res;
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }
};

export const setTenant = async (client: PoolClient, tenantId: number) => {
  if (!Number.isInteger(tenantId) || tenantId <= 0) {
    throw new Error(`queryWithTenant: tenantId inválido: ${tenantId}`);
  }
  // set_config (not string-interpolated SET LOCAL) so tenantId goes
  // through the parameterized query protocol, not SQL text.
  await client.query('SELECT set_config($1, $2, true)', ['app.current_tenant_id', String(tenantId)]);
};

// Runs several statements in one tenant-scoped transaction — for writes that
// must succeed or fail together (e.g. a DELETE+reinsert "replace the list"),
// where separate queryWithTenant calls would each commit on their own.
export const withTenantTransaction = async <T>(tenantId: number, fn: (client: PoolClient) => Promise<T>) => {
  if (!Number.isInteger(tenantId) || tenantId <= 0) {
    throw new Error(`queryWithTenant: tenantId inválido: ${tenantId}`);
  }
  return withTransaction(async (client) => {
    await setTenant(client, tenantId);
    return fn(client);
  });
};

export const queryWithTenant = (tenantId: number, queryText: string, params: any[] = []) =>
  withTenantTransaction(tenantId, (client) => client.query(queryText, params));
