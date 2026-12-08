import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { app } from '../src/app';
import { createTestSalao, destroyTestSalao, createTestUsuario, signTestToken } from './helpers/tenant';

describe('whatsapp (Saúde do bot → Configurar)', () => {
  let salaoId: number;
  let gestorToken: string;
  let recepcaoToken: string;
  let profissionalToken: string;

  beforeAll(async () => {
    salaoId = await createTestSalao();
    const gestor = await createTestUsuario(salaoId, 'gestor');
    gestorToken = signTestToken({ id: gestor.id, tenantId: salaoId, papel: 'gestor' });
    const recepcao = await createTestUsuario(salaoId, 'recepcao');
    recepcaoToken = signTestToken({ id: recepcao.id, tenantId: salaoId, papel: 'recepcao' });
    const prof = await createTestUsuario(salaoId, 'profissional');
    profissionalToken = signTestToken({ id: prof.id, tenantId: salaoId, papel: 'profissional' });
  });

  afterAll(async () => {
    await destroyTestSalao(salaoId);
  });

  const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

  it('reports desconectado with no number for a salão that never configured it', async () => {
    const res = await request(app).get('/api/whatsapp').set(auth(recepcaoToken));
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      telefone: null,
      conectado: false,
      atualizadoEm: null,
      botAtivo: false,
      phoneNumberId: null,
      tokenConfigurado: false,
    });
  });

  it('gestor records a connection (creating the row), and the dashboard reflects it', async () => {
    const res = await request(app)
      .put('/api/whatsapp')
      .set(auth(gestorToken))
      .send({ telefone: '+55 11 91234-5678', conectado: true });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ telefone: '+55 11 91234-5678', conectado: true });
    expect(res.body.atualizadoEm).toBeTruthy();

    const dash = await request(app).get('/api/dashboard').set(auth(gestorToken));
    expect(dash.body.saudeBot).toMatchObject({ conectado: true, telefone: '+55 11 91234-5678' });
    expect(dash.body.saudeBot.atualizadoEm).toBeTruthy();
  });

  it('updates the same row on later changes (one instance per salão)', async () => {
    await request(app).put('/api/whatsapp').set(auth(gestorToken)).send({ telefone: '+55 11 90000-0000', conectado: false });
    const res = await request(app).get('/api/whatsapp').set(auth(gestorToken));
    expect(res.body).toMatchObject({ telefone: '+55 11 90000-0000', conectado: false });
  });

  it('validates input', async () => {
    const semFlag = await request(app).put('/api/whatsapp').set(auth(gestorToken)).send({ telefone: '1199' });
    expect(semFlag.status).toBe(400);
    const conectadoSemNumero = await request(app).put('/api/whatsapp').set(auth(gestorToken)).send({ conectado: true });
    expect(conectadoSemNumero.status).toBe(400);
  });

  it('only gestor can change it; profissional cannot read it', async () => {
    const recepcao = await request(app).put('/api/whatsapp').set(auth(recepcaoToken)).send({ conectado: false });
    expect(recepcao.status).toBe(403);
    const prof = await request(app).get('/api/whatsapp').set(auth(profissionalToken));
    expect(prof.status).toBe(403);
  });
});
