import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { app } from '../src/app';
import { createTestSalao, destroyTestSalao, createTestUsuario, signTestToken, createTestCliente } from './helpers/tenant';
import { queryWithTenant } from '../src/config/db';

describe('conversas resolver action', () => {
  let salaoId: number;
  let token: string;
  let clienteId: number;

  beforeAll(async () => {
    salaoId = await createTestSalao();
    const gestor = await createTestUsuario(salaoId, 'gestor');
    token = signTestToken({ id: gestor.id, tenantId: salaoId, papel: 'gestor' });
    clienteId = await createTestCliente(salaoId);
  });

  afterAll(async () => {
    await destroyTestSalao(salaoId);
  });

  async function criarConversaAguardandoHumano() {
    const {
      rows: [conversa],
    } = await queryWithTenant(
      salaoId,
      `INSERT INTO conversas (salao_id, cliente_id, status, natureza, gravidade, motivo)
       VALUES ($1, $2, 'aguardando_humano', 'impasse', 'medio', 'teste') RETURNING id`,
      [salaoId, clienteId]
    );
    return conversa.id as number;
  }

  it('PUT /:id/resolver sets status to resolvido', async () => {
    const conversaId = await criarConversaAguardandoHumano();

    const res = await request(app).put(`/api/conversas/${conversaId}/resolver`).set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(204);

    const check = await queryWithTenant(salaoId, `SELECT status FROM conversas WHERE id = $1`, [conversaId]);
    expect(check.rows[0].status).toBe('resolvido');
  });

  it('a resolved conversa no longer appears in the default (aguardando_humano) list', async () => {
    const conversaId = await criarConversaAguardandoHumano();
    await request(app).put(`/api/conversas/${conversaId}/resolver`).set('Authorization', `Bearer ${token}`);

    const list = await request(app).get('/api/conversas').set('Authorization', `Bearer ${token}`);
    expect(list.body.conversas.map((c: any) => c.id)).not.toContain(conversaId);
  });

  it('404s for a conversa id that does not exist', async () => {
    const res = await request(app).put('/api/conversas/999999999/resolver').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(404);
  });

  it('is blocked for a profissional (route-level RBAC: gestor/recepcao only)', async () => {
    const profissional = await createTestUsuario(salaoId, 'profissional');
    const profissionalToken = signTestToken({ id: profissional.id, tenantId: salaoId, papel: 'profissional' });
    const conversaId = await criarConversaAguardandoHumano();

    const res = await request(app)
      .put(`/api/conversas/${conversaId}/resolver`)
      .set('Authorization', `Bearer ${profissionalToken}`);
    expect(res.status).toBe(403);
  });
});
