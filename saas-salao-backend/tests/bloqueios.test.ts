import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { app } from '../src/app';
import { pool, queryWithTenant } from '../src/config/db';
import {
  createTestSalao,
  destroyTestSalao,
  createTestUsuario,
  createTestProfissional,
  createTestServico,
  createTestCliente,
  createTestContaCliente,
  seedHorarioPadrao,
  signTestToken,
} from './helpers/tenant';

const paraData = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
// Next date (at least 1 day out) on the given weekday (0 = domingo).
const proximo = (diaSemana: number, semanasDepois = 0) => {
  const d = new Date();
  d.setDate(d.getDate() + ((diaSemana - d.getDay() + 7) % 7 || 7) + semanasDepois * 7);
  return paraData(d);
};
const TERCA = 2;

describe('Horários fechados (bloqueios) of a profissional', () => {
  let salaoId: number;
  let slug: string;
  let gestorToken: string;
  let recepcaoToken: string;
  let anaToken: string;
  let biaToken: string;
  let anaId: number;
  let biaId: number;
  let servicoId: number;
  let clienteId: number;

  beforeAll(async () => {
    salaoId = await createTestSalao('Bloqueios');
    await seedHorarioPadrao(salaoId); // 09:00–19:00, domingo fechado
    await pool.query(`UPDATE saloes SET pagina_publicada = true WHERE id = $1`, [salaoId]);
    slug = (await pool.query('SELECT slug FROM saloes WHERE id = $1', [salaoId])).rows[0].slug;
    const gestor = await createTestUsuario(salaoId, 'gestor');
    const recepcao = await createTestUsuario(salaoId, 'recepcao');
    const ana = await createTestUsuario(salaoId, 'profissional', { nome: 'Ana Souza' });
    const bia = await createTestUsuario(salaoId, 'profissional', { nome: 'Bia Lima' });
    anaId = await createTestProfissional(salaoId, ana.id);
    biaId = await createTestProfissional(salaoId, bia.id);
    servicoId = await createTestServico(salaoId, { duracaoMinutos: 60 });
    for (const p of [anaId, biaId]) {
      await queryWithTenant(
        salaoId,
        `INSERT INTO servicos_profissionais (salao_id, servico_id, profissional_id) VALUES ($1, $2, $3)`,
        [salaoId, servicoId, p]
      );
    }
    clienteId = await createTestCliente(salaoId);
    gestorToken = signTestToken({ id: gestor.id, tenantId: salaoId, papel: 'gestor' });
    recepcaoToken = signTestToken({ id: recepcao.id, tenantId: salaoId, papel: 'recepcao' });
    anaToken = signTestToken({ id: ana.id, tenantId: salaoId, papel: 'profissional' });
    biaToken = signTestToken({ id: bia.id, tenantId: salaoId, papel: 'profissional' });
  });

  afterAll(async () => {
    await destroyTestSalao(salaoId);
  });

  const slots = async (data: string, profissionalId = anaId) => {
    const res = await request(app)
      .get('/api/agendamentos/disponibilidade')
      .set('Authorization', `Bearer ${recepcaoToken}`)
      .query({ servicoId, profissionalId, data });
    expect(res.status).toBe(200);
    return res.body.slots as string[];
  };

  it('validates the body and who may close whose hours', async () => {
    const post = (token: string, id: string | number, body: object) =>
      request(app).post(`/api/profissionais/${id}/bloqueios`).set('Authorization', `Bearer ${token}`).send(body);

    expect((await post(anaToken, 'me', { diasSemana: [TERCA], inicio: '14:00', fim: '12:00' })).status).toBe(400);
    expect((await post(anaToken, 'me', { inicio: '12:00', fim: '14:00' })).status).toBe(400);
    expect((await post(anaToken, 'me', { diasSemana: [TERCA], data: proximo(TERCA), inicio: '12:00', fim: '14:00' })).status).toBe(400);
    expect((await post(anaToken, 'me', { diasSemana: [9], inicio: '12:00', fim: '14:00' })).status).toBe(400);
    // Not Bia's to close, and recepção only reads.
    expect((await post(anaToken, biaId, { diasSemana: [TERCA], inicio: '12:00', fim: '14:00' })).status).toBe(403);
    expect((await post(recepcaoToken, anaId, { diasSemana: [TERCA], inicio: '12:00', fim: '14:00' })).status).toBe(403);
  });

  it('closes lunch every terça: no slots inside it, on any terça, and only for her', async () => {
    const res = await request(app)
      .post('/api/profissionais/me/bloqueios')
      .set('Authorization', `Bearer ${anaToken}`)
      .send({ diasSemana: [TERCA], inicio: '12:00', fim: '14:00', motivo: 'Almoço' });
    expect(res.status).toBe(201);
    expect(res.body.bloqueios).toEqual([
      { id: expect.any(Number), diaSemana: TERCA, data: null, inicio: '12:00', fim: '14:00', motivo: 'Almoço' },
    ]);

    for (const data of [proximo(TERCA), proximo(TERCA, 5)]) {
      const s = await slots(data);
      // 60-min serviço: 11:00 would run into 12:00, 14:00 is open again.
      expect(s).toContain('10:45');
      expect(s).not.toContain('11:15');
      expect(s).not.toContain('12:00');
      expect(s).not.toContain('13:30');
      expect(s).toContain('14:00');
    }
    // Quarta and Bia are untouched.
    expect(await slots(proximo(3))).toContain('12:00');
    expect(await slots(proximo(TERCA), biaId)).toContain('12:00');

    // Recepção sees it, and so does the Agenda's profissionais list.
    const lista = await request(app).get(`/api/profissionais/${anaId}/bloqueios`).set('Authorization', `Bearer ${recepcaoToken}`);
    expect(lista.body).toHaveLength(1);
    const profs = await request(app).get('/api/profissionais').set('Authorization', `Bearer ${recepcaoToken}`);
    expect(profs.body.find((p: any) => p.id === anaId).bloqueios).toHaveLength(1);
    expect(profs.body.find((p: any) => p.id === biaId).bloqueios).toEqual([]);
  });

  it('hard-blocks a manual booking or remarcação into the closed time', async () => {
    const [ano, mes, dia] = proximo(TERCA).split('-').map(Number);
    const criar = await request(app)
      .post('/api/agendamentos')
      .set('Authorization', `Bearer ${recepcaoToken}`)
      .send({ clienteId, servicoId, profissionalId: anaId, inicio: new Date(ano, mes - 1, dia, 11, 30).toISOString() });
    expect(criar.status).toBe(409);
    expect(criar.body.error).toBe(
      'Ana Souza fechou a agenda das 12:00 às 14:00 (Almoço). Escolha outro horário ou profissional.'
    );

    const ok = await request(app)
      .post('/api/agendamentos')
      .set('Authorization', `Bearer ${recepcaoToken}`)
      .send({ clienteId, servicoId, profissionalId: anaId, inicio: new Date(ano, mes - 1, dia, 15, 0).toISOString() });
    expect(ok.status).toBe(201);
    const remarcar = await request(app)
      .put(`/api/agendamentos/${ok.body.id}`)
      .set('Authorization', `Bearer ${recepcaoToken}`)
      .send({ inicio: new Date(ano, mes - 1, dia, 12, 0).toISOString() });
    expect(remarcar.status).toBe(409);
  });

  it('keeps online booking and the public Agenda out of the closed time', async () => {
    const data = proximo(TERCA, 2);
    const conta = await createTestContaCliente(slug);
    const res = await request(app)
      .post(`/api/public/saloes/${slug}/agendamentos`)
      .set('Authorization', `Bearer ${conta.token}`)
      .send({ servicoId, profissionalId: anaId, data, hora: '12:30' });
    expect(res.status).toBe(409);
    // Right after it reopens is fine.
    const depois = await request(app)
      .post(`/api/public/saloes/${slug}/agendamentos`)
      .set('Authorization', `Bearer ${conta.token}`)
      .send({ servicoId, profissionalId: anaId, data, hora: '17:00' });
    expect(depois.status).toBe(201);

    const agenda = await request(app).get(`/api/public/saloes/${slug}/agenda`).query({ de: data, ate: data });
    const ana = agenda.body.dias[0].profissionais.find((p: any) => p.id === anaId);
    expect(ana.livres).toEqual([
      { inicio: '09:00', fim: '12:00' },
      { inicio: '14:00', fim: '17:00' },
      { inicio: '18:00', fim: '19:00' },
    ]);
  });

  it('closes one date only, warns about what is already booked in it, and reopens', async () => {
    const data = proximo(4); // a quinta
    const [ano, mes, dia] = data.split('-').map(Number);
    const marcado = await request(app)
      .post('/api/agendamentos')
      .set('Authorization', `Bearer ${recepcaoToken}`)
      .send({ clienteId, servicoId, profissionalId: biaId, inicio: new Date(ano, mes - 1, dia, 16, 0).toISOString() });
    expect(marcado.status).toBe(201);

    // The gestor closes Bia's afternoon; the booking stays but is reported.
    const res = await request(app)
      .post(`/api/profissionais/${biaId}/bloqueios`)
      .set('Authorization', `Bearer ${gestorToken}`)
      .send({ data, inicio: '15:00', fim: '19:00', motivo: 'Curso' });
    expect(res.status).toBe(201);
    expect(res.body.atendimentosNoHorario).toEqual([
      expect.objectContaining({ id: marcado.body.id, clienteNome: 'Cliente Teste' }),
    ]);
    expect(await slots(data, biaId)).not.toContain('15:00');
    expect(await slots(proximo(4, 1), biaId)).toContain('15:00');

    // Bia edits it to end at 17:00, then reopens it entirely.
    const bloqueioId = res.body.bloqueios[0].id;
    const editar = await request(app)
      .put(`/api/profissionais/me/bloqueios/${bloqueioId}`)
      .set('Authorization', `Bearer ${biaToken}`)
      .send({ inicio: '15:00', fim: '17:00', motivo: 'Curso' });
    expect(editar.status).toBe(200);
    expect(await slots(data, biaId)).toContain('17:00');

    // Ana can't reopen Bia's block through her own "me".
    const alheio = await request(app)
      .delete(`/api/profissionais/me/bloqueios/${bloqueioId}`)
      .set('Authorization', `Bearer ${anaToken}`);
    expect(alheio.status).toBe(404);

    const reabrir = await request(app)
      .delete(`/api/profissionais/me/bloqueios/${bloqueioId}`)
      .set('Authorization', `Bearer ${biaToken}`);
    expect(reabrir.status).toBe(204);
    expect(await slots(data, biaId)).toContain('15:00');
  });
});
