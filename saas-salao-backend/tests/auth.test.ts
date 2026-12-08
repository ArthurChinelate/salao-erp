import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { app } from '../src/app';
import { createTestSalao, destroyTestSalao, createTestUsuario, signTestToken } from './helpers/tenant';

describe('auth', () => {
  let salaoId: number;
  let usuario: Awaited<ReturnType<typeof createTestUsuario>>;

  beforeAll(async () => {
    salaoId = await createTestSalao();
    usuario = await createTestUsuario(salaoId, 'gestor', { senha: 'senhaCorreta123' });
  });

  afterAll(async () => {
    await destroyTestSalao(salaoId);
  });

  it('logs in with correct credentials and returns a usable token', async () => {
    const res = await request(app).post('/api/auth/login').send({ email: usuario.email, senha: 'senhaCorreta123' });

    expect(res.status).toBe(200);
    expect(res.body.token).toBeTypeOf('string');
    expect(res.body.usuario).toMatchObject({ id: usuario.id, papel: 'gestor' });

    const me = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${res.body.token}`);
    expect(me.status).toBe(200);
    expect(me.body).toMatchObject({ id: usuario.id, papel: 'gestor', salaoId });
  });

  it('rejects the wrong password', async () => {
    const res = await request(app).post('/api/auth/login').send({ email: usuario.email, senha: 'senhaErrada' });
    expect(res.status).toBe(401);
  });

  it('rejects an unknown email', async () => {
    const res = await request(app).post('/api/auth/login').send({ email: 'ninguem@teste.com', senha: 'x' });
    expect(res.status).toBe(401);
  });

  it('rejects requests to protected routes with no token', async () => {
    const res = await request(app).get('/api/auth/me');
    expect(res.status).toBe(401);
  });

  it('rejects a token signed for a user that no longer resolves (garbage id)', async () => {
    const token = signTestToken({ id: 999_999_999, tenantId: salaoId, papel: 'gestor' });
    const res = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(404);
  });

  it('rejects a malformed token', async () => {
    const res = await request(app).get('/api/auth/me').set('Authorization', 'Bearer not-a-real-jwt');
    expect(res.status).toBe(403);
  });
});
