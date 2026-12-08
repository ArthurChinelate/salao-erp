import { describe, it, expect, afterAll } from 'vitest';
import { pool, queryWithTenant } from '../src/config/db';
import { createTestSalao, destroyTestSalao, createTestServico } from './helpers/tenant';

// Regression coverage for the exact mistake made twice while building
// the horários-de-funcionamento and seed.ts features: FORCE ROW LEVEL
// SECURITY applies even to the app's own db role, so a raw pool.query
// insert/select against a tenant-scoped table silently fails its
// WITH CHECK (insert) or returns nothing (select) unless
// app.current_tenant_id is set first via queryWithTenant.
describe('row-level security', () => {
  const cleanup: number[] = [];
  afterAll(async () => {
    for (const id of cleanup) await destroyTestSalao(id);
  });

  it('rejects an insert into a tenant-scoped table with no tenant context set', async () => {
    const salaoId = await createTestSalao();
    cleanup.push(salaoId);

    await expect(
      pool.query(`INSERT INTO servicos (salao_id, nome_mostra, nome_consulta, duracao_minutos, valor) VALUES ($1, $2, $2, $3, $4)`, [
        salaoId,
        'Corte sem contexto',
        30,
        50,
      ])
    ).rejects.toThrow(/row-level security/i);
  });

  it('succeeds and is visible when inserted via queryWithTenant', async () => {
    const salaoId = await createTestSalao();
    cleanup.push(salaoId);

    const servicoId = await createTestServico(salaoId, { nome: 'Corte com contexto' });
    const result = await queryWithTenant(salaoId, `SELECT nome_consulta AS nome FROM servicos WHERE id = $1`, [servicoId]);
    expect(result.rows[0].nome).toBe('Corte com contexto');
  });

  it('never returns another tenant’s rows even when both tenants are queried in the same test run', async () => {
    const salaoA = await createTestSalao('Tenant A');
    const salaoB = await createTestSalao('Tenant B');
    cleanup.push(salaoA, salaoB);

    await createTestServico(salaoA, { nome: 'Só de A' });
    await createTestServico(salaoB, { nome: 'Só de B' });

    const vistoPorA = await queryWithTenant(salaoA, `SELECT nome_consulta AS nome FROM servicos`, []);
    const vistoPorB = await queryWithTenant(salaoB, `SELECT nome_consulta AS nome FROM servicos`, []);

    expect(vistoPorA.rows.map((r) => r.nome)).toEqual(['Só de A']);
    expect(vistoPorB.rows.map((r) => r.nome)).toEqual(['Só de B']);
  });

  it('queryWithTenant rejects a non-positive-integer tenantId', async () => {
    await expect(queryWithTenant(0, 'SELECT 1', [])).rejects.toThrow(/tenantId inválido/);
    await expect(queryWithTenant(-1, 'SELECT 1', [])).rejects.toThrow(/tenantId inválido/);
    await expect(queryWithTenant(1.5, 'SELECT 1', [])).rejects.toThrow(/tenantId inválido/);
  });
});
