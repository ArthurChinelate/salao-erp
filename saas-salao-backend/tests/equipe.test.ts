import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { app } from '../src/app';
import { createTestSalao, destroyTestSalao, createTestUsuario, signTestToken } from './helpers/tenant';

describe('equipe (staff account management)', () => {
  let salaoId: number;
  let gestorId: number;
  let gestorToken: string;
  let recepcaoToken: string;

  beforeAll(async () => {
    salaoId = await createTestSalao();
    const gestor = await createTestUsuario(salaoId, 'gestor');
    gestorId = gestor.id;
    gestorToken = signTestToken({ id: gestor.id, tenantId: salaoId, papel: 'gestor' });

    const recepcao = await createTestUsuario(salaoId, 'recepcao');
    recepcaoToken = signTestToken({ id: recepcao.id, tenantId: salaoId, papel: 'recepcao' });
  });

  afterAll(async () => {
    await destroyTestSalao(salaoId);
  });

  it('is gestor-only', async () => {
    const res = await request(app).get('/api/equipe').set('Authorization', `Bearer ${recepcaoToken}`);
    expect(res.status).toBe(403);
  });

  it('creates a profissional account with a temporary password and a linked profissionais row', async () => {
    const res = await request(app)
      .post('/api/equipe')
      .set('Authorization', `Bearer ${gestorToken}`)
      .send({ nome: 'Camila Souza', email: `camila.${Date.now()}@teste.com`, papel: 'profissional', comissaoPercentual: 40 });

    expect(res.status).toBe(201);
    expect(res.body.senhaTemporaria).toBeTruthy();
    expect(res.body.profissionalId).toBeTruthy();

    const lista = await request(app).get('/api/equipe').set('Authorization', `Bearer ${gestorToken}`);
    const membro = lista.body.find((m: any) => m.id === res.body.id);
    expect(membro.comissaoPercentual).toBe(40);
    expect(membro.ativo).toBe(true);
  });

  it('rejects duplicate email with 409', async () => {
    const email = `dup.${Date.now()}@teste.com`;
    await request(app)
      .post('/api/equipe')
      .set('Authorization', `Bearer ${gestorToken}`)
      .send({ nome: 'Primeira', email, papel: 'recepcao' });

    const res = await request(app)
      .post('/api/equipe')
      .set('Authorization', `Bearer ${gestorToken}`)
      .send({ nome: 'Segunda', email, papel: 'recepcao' });

    expect(res.status).toBe(409);
  });

  it('deactivating a profissional blocks login and hides them from listProfissionais', async () => {
    const criado = await request(app)
      .post('/api/equipe')
      .set('Authorization', `Bearer ${gestorToken}`)
      .send({ nome: 'Beatriz Lima', email: `beatriz.${Date.now()}@teste.com`, papel: 'profissional' });

    const loginOk = await request(app)
      .post('/api/auth/login')
      .send({ email: criado.body.email, senha: criado.body.senhaTemporaria });
    expect(loginOk.status).toBe(200);

    const desativado = await request(app)
      .put(`/api/equipe/${criado.body.id}`)
      .set('Authorization', `Bearer ${gestorToken}`)
      .send({ ativo: false });
    expect(desativado.status).toBe(200);
    expect(desativado.body.ativo).toBe(false);

    const loginBloqueado = await request(app)
      .post('/api/auth/login')
      .send({ email: criado.body.email, senha: criado.body.senhaTemporaria });
    expect(loginBloqueado.status).toBe(401);

    const ativos = await request(app).get('/api/profissionais').set('Authorization', `Bearer ${gestorToken}`);
    expect(ativos.body.find((p: any) => p.id === criado.body.profissionalId)).toBeUndefined();
  });

  it('a gestor cannot deactivate their own account', async () => {
    const res = await request(app)
      .put(`/api/equipe/${gestorId}`)
      .set('Authorization', `Bearer ${gestorToken}`)
      .send({ ativo: false });
    expect(res.status).toBe(400);
  });

  it('redefinir-senha issues a new temporary password that logs in', async () => {
    const criado = await request(app)
      .post('/api/equipe')
      .set('Authorization', `Bearer ${gestorToken}`)
      .send({ nome: 'Ana Ferreira', email: `ana.${Date.now()}@teste.com`, papel: 'recepcao' });

    const redefinido = await request(app)
      .put(`/api/equipe/${criado.body.id}/redefinir-senha`)
      .set('Authorization', `Bearer ${gestorToken}`);
    expect(redefinido.status).toBe(200);
    expect(redefinido.body.senhaTemporaria).toBeTruthy();

    const login = await request(app)
      .post('/api/auth/login')
      .send({ email: criado.body.email, senha: redefinido.body.senhaTemporaria });
    expect(login.status).toBe(200);
  });
  it('a failure creating the profissionais row leaves no half-created usuario behind', async () => {
    const email = `atomico.${Date.now()}@teste.com`;
    const falha = await request(app)
      .post('/api/equipe')
      .set('Authorization', `Bearer ${gestorToken}`)
      .send({ nome: 'Fulana', email, papel: 'profissional', comissaoPercentual: 'quarenta' });
    expect(falha.status).toBeGreaterThanOrEqual(400);

    // The retry with a corrected value must work — not 409 on a ghost account.
    const retry = await request(app)
      .post('/api/equipe')
      .set('Authorization', `Bearer ${gestorToken}`)
      .send({ nome: 'Fulana', email, papel: 'profissional', comissaoPercentual: 40 });
    expect(retry.status).toBe(201);
  });
});
