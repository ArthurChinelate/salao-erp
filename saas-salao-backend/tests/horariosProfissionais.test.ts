import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { app } from '../src/app';
import {
  createTestSalao,
  destroyTestSalao,
  createTestUsuario,
  createTestProfissional,
  createTestServico,
  signTestToken,
  seedHorarioPadrao,
} from './helpers/tenant';

// Next date (YYYY-MM-DD, local) falling on the given weekday (0 = domingo).
function proximaDataComDiaSemana(diaSemana: number) {
  const d = new Date();
  d.setDate(d.getDate() + ((diaSemana - d.getDay() + 7) % 7 || 7));
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// Mon–Fri 10:00–16:00, Saturday off, Sunday 08:00–20:00. The salão is
// closed on Sunday and opens 09:00–19:00, but a profissional's own hours win.
const SEMANA = [
  { diaSemana: 0, trabalha: true, inicio: '08:00', fim: '20:00' },
  ...[1, 2, 3, 4, 5].map((d) => ({ diaSemana: d, trabalha: true, inicio: '10:00', fim: '16:00' })),
  { diaSemana: 6, trabalha: false, inicio: null, fim: null },
];

describe('/api/profissionais/:id/horarios', () => {
  let salaoId: number;
  let gestorToken: string;
  let recepcaoToken: string;
  let anaToken: string;
  let anaId: number;
  let biaId: number;
  let servicoId: number;

  beforeAll(async () => {
    salaoId = await createTestSalao();
    await seedHorarioPadrao(salaoId); // 09:00-19:00, domingo fechado
    const gestor = await createTestUsuario(salaoId, 'gestor');
    const recepcao = await createTestUsuario(salaoId, 'recepcao');
    const ana = await createTestUsuario(salaoId, 'profissional');
    const bia = await createTestUsuario(salaoId, 'profissional');
    anaId = await createTestProfissional(salaoId, ana.id);
    biaId = await createTestProfissional(salaoId, bia.id);
    servicoId = await createTestServico(salaoId, { duracaoMinutos: 30 });
    gestorToken = signTestToken({ id: gestor.id, tenantId: salaoId, papel: 'gestor' });
    recepcaoToken = signTestToken({ id: recepcao.id, tenantId: salaoId, papel: 'recepcao' });
    anaToken = signTestToken({ id: ana.id, tenantId: salaoId, papel: 'profissional' });
  });

  afterAll(async () => {
    await destroyTestSalao(salaoId);
  });

  it('defaults to the salão hours until the profissional saves their own', async () => {
    const res = await request(app).get('/api/profissionais/me/horarios').set('Authorization', `Bearer ${anaToken}`);
    expect(res.status).toBe(200);
    expect(res.body.profissionalId).toBe(anaId);
    expect(res.body.personalizado).toBe(false);
    expect(res.body.horarios).toHaveLength(7);
    expect(res.body.horarios.find((h: any) => h.diaSemana === 0).trabalha).toBe(false);
  });

  it('lets a profissional save their own week via "me"', async () => {
    const put = await request(app)
      .put('/api/profissionais/me/horarios')
      .set('Authorization', `Bearer ${anaToken}`)
      .send({ horarios: SEMANA });
    expect(put.status).toBe(200);

    const res = await request(app).get(`/api/profissionais/${anaId}/horarios`).set('Authorization', `Bearer ${recepcaoToken}`);
    expect(res.body.personalizado).toBe(true);
    const sabado = res.body.horarios.find((h: any) => h.diaSemana === 6);
    expect(sabado.trabalha).toBe(false);
    const segunda = res.body.horarios.find((h: any) => h.diaSemana === 1);
    expect(segunda.inicio.slice(0, 5)).toBe('10:00');
  });

  it("forbids a profissional from reading or editing someone else's schedule", async () => {
    const get = await request(app).get(`/api/profissionais/${biaId}/horarios`).set('Authorization', `Bearer ${anaToken}`);
    expect(get.status).toBe(403);
    const put = await request(app)
      .put(`/api/profissionais/${biaId}/horarios`)
      .set('Authorization', `Bearer ${anaToken}`)
      .send({ horarios: SEMANA });
    expect(put.status).toBe(403);
  });

  it('recepção can read but not edit', async () => {
    const put = await request(app)
      .put(`/api/profissionais/${biaId}/horarios`)
      .set('Authorization', `Bearer ${recepcaoToken}`)
      .send({ horarios: SEMANA });
    expect(put.status).toBe(403);
  });

  it('rejects an inverted or incomplete day', async () => {
    const invertido = SEMANA.map((h) => (h.diaSemana === 1 ? { ...h, inicio: '16:00', fim: '10:00' } : h));
    const res = await request(app)
      .put(`/api/profissionais/${biaId}/horarios`)
      .set('Authorization', `Bearer ${gestorToken}`)
      .send({ horarios: invertido });
    expect(res.status).toBe(400);

    const incompleto = await request(app)
      .put(`/api/profissionais/${biaId}/horarios`)
      .set('Authorization', `Bearer ${gestorToken}`)
      .send({ horarios: SEMANA.slice(0, 6) });
    expect(incompleto.status).toBe(400);
  });

  it('disponibilidade offers slots inside the profissional window, even outside the salão hours', async () => {
    const segunda = await request(app)
      .get('/api/agendamentos/disponibilidade')
      .set('Authorization', `Bearer ${gestorToken}`)
      .query({ servicoId, profissionalId: anaId, data: proximaDataComDiaSemana(1) });
    expect(segunda.body.slots[0]).toBe('10:00');
    expect(segunda.body.slots.at(-1)).toBe('15:30');

    const sabado = await request(app)
      .get('/api/agendamentos/disponibilidade')
      .set('Authorization', `Bearer ${gestorToken}`)
      .query({ servicoId, profissionalId: anaId, data: proximaDataComDiaSemana(6) });
    expect(sabado.body.slots).toEqual([]);
    expect(sabado.body.motivo).toMatch(/folga/i);

    // The salão is closed on Sunday, but Ana works 08:00–20:00 — her hours
    // are bookable, including before the salão's usual 09:00 opening.
    const domingo = await request(app)
      .get('/api/agendamentos/disponibilidade')
      .set('Authorization', `Bearer ${gestorToken}`)
      .query({ servicoId, profissionalId: anaId, data: proximaDataComDiaSemana(0) });
    expect(domingo.body.motivo).toBeUndefined();
    expect(domingo.body.slots[0]).toBe('08:00');
    expect(domingo.body.slots.at(-1)).toBe('19:30');

    // Bia follows the salão, so she isn't bookable on its closed Sunday.
    const biaDomingo = await request(app)
      .get('/api/agendamentos/disponibilidade')
      .set('Authorization', `Bearer ${gestorToken}`)
      .query({ servicoId, profissionalId: biaId, data: proximaDataComDiaSemana(0) });
    expect(biaDomingo.body.slots).toEqual([]);
    expect(biaDomingo.body.motivo).toBe('Fechado.');

    // Bia never set hours, so she still follows the salão (09:00-19:00).
    const bia = await request(app)
      .get('/api/agendamentos/disponibilidade')
      .set('Authorization', `Bearer ${gestorToken}`)
      .query({ servicoId, profissionalId: biaId, data: proximaDataComDiaSemana(1) });
    expect(bia.body.slots[0]).toBe('09:00');
  });

  it('GET /api/profissionais exposes each schedule for the Agenda grid', async () => {
    const res = await request(app).get('/api/profissionais').set('Authorization', `Bearer ${gestorToken}`);
    expect(res.body.find((p: any) => p.id === anaId).horarios).toHaveLength(7);
    expect(res.body.find((p: any) => p.id === biaId).horarios).toBeNull();
  });

  it('DELETE resets back to following the salão', async () => {
    const del = await request(app).delete(`/api/profissionais/${anaId}/horarios`).set('Authorization', `Bearer ${gestorToken}`);
    expect(del.status).toBe(204);
    const res = await request(app).get('/api/profissionais/me/horarios').set('Authorization', `Bearer ${anaToken}`);
    expect(res.body.personalizado).toBe(false);
  });
});
