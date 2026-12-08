import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { app } from '../src/app';
import { createTestSalao, destroyTestSalao, createTestUsuario, signTestToken, seedHorarioPadrao } from './helpers/tenant';

describe('GET/PUT /api/horarios', () => {
  let salaoId: number;
  let gestorToken: string;
  let profissionalToken: string;

  beforeAll(async () => {
    salaoId = await createTestSalao();
    await seedHorarioPadrao(salaoId);
    const gestor = await createTestUsuario(salaoId, 'gestor');
    const profissional = await createTestUsuario(salaoId, 'profissional');
    gestorToken = signTestToken({ id: gestor.id, tenantId: salaoId, papel: 'gestor' });
    profissionalToken = signTestToken({ id: profissional.id, tenantId: salaoId, papel: 'profissional' });
  });

  afterAll(async () => {
    await destroyTestSalao(salaoId);
  });

  it('GET is readable by any authenticated role, 7 days, domingo fechado', async () => {
    const res = await request(app).get('/api/horarios').set('Authorization', `Bearer ${profissionalToken}`);
    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(7);
    const domingo = res.body.find((h: any) => h.diaSemana === 0);
    expect(domingo.aberto).toBe(false);
    const segunda = res.body.find((h: any) => h.diaSemana === 1);
    expect(segunda.aberto).toBe(true);
    expect(segunda.abertura.slice(0, 5)).toBe('09:00');
  });

  it('PUT is rejected for a profissional (RBAC)', async () => {
    const res = await request(app)
      .put('/api/horarios')
      .set('Authorization', `Bearer ${profissionalToken}`)
      .send({ horarios: [] });
    expect(res.status).toBe(403);
  });

  it('PUT rejects a payload that is not all 7 days', async () => {
    const res = await request(app)
      .put('/api/horarios')
      .set('Authorization', `Bearer ${gestorToken}`)
      .send({ horarios: [{ diaSemana: 0, aberto: false, abertura: null, fechamento: null }] });
    expect(res.status).toBe(400);
  });

  it('PUT by gestor updates and GET reflects it', async () => {
    const horarios = Array.from({ length: 7 }, (_, dia) => ({
      diaSemana: dia,
      aberto: true,
      abertura: '10:00',
      fechamento: '18:00',
    }));

    const put = await request(app).put('/api/horarios').set('Authorization', `Bearer ${gestorToken}`).send({ horarios });
    expect(put.status).toBe(200);

    const get = await request(app).get('/api/horarios').set('Authorization', `Bearer ${gestorToken}`);
    const domingo = get.body.find((h: any) => h.diaSemana === 0);
    expect(domingo.aberto).toBe(true);
    expect(domingo.abertura.slice(0, 5)).toBe('10:00');
  });
});
