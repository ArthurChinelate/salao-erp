import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { app } from '../src/app';
import { createTestSalao, destroyTestSalao, createTestUsuario, signTestToken } from './helpers/tenant';

const login = (email: string, senha: string) => request(app).post('/api/auth/login').send({ email, senha });

describe('troca de senha', () => {
  let salaoId: number;
  let outroSalaoId: number;
  let gestorToken: string;
  let profissional: Awaited<ReturnType<typeof createTestUsuario>>;
  let profissionalToken: string;
  let deOutroSalao: Awaited<ReturnType<typeof createTestUsuario>>;

  beforeAll(async () => {
    salaoId = await createTestSalao();
    outroSalaoId = await createTestSalao();
    const gestor = await createTestUsuario(salaoId, 'gestor');
    gestorToken = signTestToken({ id: gestor.id, tenantId: salaoId, papel: 'gestor' });
    profissional = await createTestUsuario(salaoId, 'profissional', { senha: 'senhaAntiga1' });
    profissionalToken = signTestToken({ id: profissional.id, tenantId: salaoId, papel: 'profissional' });
    deOutroSalao = await createTestUsuario(outroSalaoId, 'recepcao', { senha: 'naoMexer1' });
  });

  afterAll(async () => {
    await destroyTestSalao(salaoId);
    await destroyTestSalao(outroSalaoId);
  });

  it('requires authentication to change your own password', async () => {
    const res = await request(app).put('/api/auth/senha').send({ senhaAtual: 'x', novaSenha: 'qualquer1' });
    expect(res.status).toBe(401);
  });

  it('rejects a wrong current password and a too-short new one', async () => {
    const errada = await request(app)
      .put('/api/auth/senha')
      .set('Authorization', `Bearer ${profissionalToken}`)
      .send({ senhaAtual: 'errada', novaSenha: 'novaSenha1' });
    expect(errada.status).toBe(400);

    const curta = await request(app)
      .put('/api/auth/senha')
      .set('Authorization', `Bearer ${profissionalToken}`)
      .send({ senhaAtual: 'senhaAntiga1', novaSenha: '123' });
    expect(curta.status).toBe(400);

    expect((await login(profissional.email, 'senhaAntiga1')).status).toBe(200);
  });

  it('any papel can change its own password', async () => {
    const res = await request(app)
      .put('/api/auth/senha')
      .set('Authorization', `Bearer ${profissionalToken}`)
      .send({ senhaAtual: 'senhaAntiga1', novaSenha: 'senhaNova22' });
    expect(res.status).toBe(204);

    expect((await login(profissional.email, 'senhaAntiga1')).status).toBe(401);
    expect((await login(profissional.email, 'senhaNova22')).status).toBe(200);
  });

  it('gestor can set a chosen password for a member', async () => {
    const res = await request(app)
      .put(`/api/equipe/${profissional.id}/redefinir-senha`)
      .set('Authorization', `Bearer ${gestorToken}`)
      .send({ novaSenha: 'escolhida9' });
    expect(res.status).toBe(200);
    expect(res.body.senhaTemporaria).toBe('escolhida9');
    expect((await login(profissional.email, 'escolhida9')).status).toBe(200);
  });

  it('gestor cannot set a too-short password', async () => {
    const res = await request(app)
      .put(`/api/equipe/${profissional.id}/redefinir-senha`)
      .set('Authorization', `Bearer ${gestorToken}`)
      .send({ novaSenha: '12' });
    expect(res.status).toBe(400);
  });

  it('gestor cannot reset the password of another salão’s user', async () => {
    const res = await request(app)
      .put(`/api/equipe/${deOutroSalao.id}/redefinir-senha`)
      .set('Authorization', `Bearer ${gestorToken}`)
      .send({ novaSenha: 'invadida1' });
    expect(res.status).toBe(404);
    expect((await login(deOutroSalao.email, 'naoMexer1')).status).toBe(200);
  });

  it('only gestor can reset other members’ passwords', async () => {
    const res = await request(app)
      .put(`/api/equipe/${profissional.id}/redefinir-senha`)
      .set('Authorization', `Bearer ${profissionalToken}`)
      .send({ novaSenha: 'tentativa1' });
    expect(res.status).toBe(403);
  });
});
