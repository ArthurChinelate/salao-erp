import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { app } from '../src/app';
import { queryWithTenant } from '../src/config/db';
import {
  createTestSalao,
  destroyTestSalao,
  createTestUsuario,
  createTestProfissional,
  createTestServico,
  createTestCliente,
  seedHorarioPadrao,
  signTestToken,
} from './helpers/tenant';

const paraData = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const diaUtilDaqui = (dias: number) => {
  const d = new Date();
  d.setDate(d.getDate() + dias);
  if (d.getDay() === 0) d.setDate(d.getDate() + 1);
  return paraData(d);
};
const as = (data: string, hora: string) => {
  const [a, m, d] = data.split('-').map(Number);
  const [h, mi] = hora.split(':').map(Number);
  return new Date(a, m - 1, d, h, mi).toISOString();
};

// Motor de agendamento: tempo de pausa libera o profissional no meio do
// atendimento; recursos físicos não podem ser usados por dois ao mesmo tempo.
describe('agenda: tempo de pausa e recursos físicos', () => {
  let salaoId: number;
  let token: string;
  let anaId: number;
  let biaId: number;
  let coloracaoId: number;
  let corteId: number;
  let limpezaId: number;
  let cli1: number;
  let cli2: number;
  let cli3: number;
  const D = diaUtilDaqui(3);
  const auth = () => ({ Authorization: `Bearer ${token}` });

  beforeAll(async () => {
    salaoId = await createTestSalao('Pausa');
    await seedHorarioPadrao(salaoId);
    const gestor = await createTestUsuario(salaoId, 'gestor');
    token = signTestToken({ id: gestor.id, tenantId: salaoId, papel: 'gestor' });
    anaId = await createTestProfissional(salaoId, (await createTestUsuario(salaoId, 'profissional', { nome: 'Ana' })).id);
    biaId = await createTestProfissional(salaoId, (await createTestUsuario(salaoId, 'profissional', { nome: 'Bia' })).id);
    coloracaoId = await createTestServico(salaoId, { nome: 'Coloração', duracaoMinutos: 120, valor: 200 });
    corteId = await createTestServico(salaoId, { nome: 'Corte', duracaoMinutos: 30, valor: 60 });
    limpezaId = await createTestServico(salaoId, { nome: 'Limpeza de pele', duracaoMinutos: 60, valor: 150 });
    await queryWithTenant(
      salaoId,
      `INSERT INTO servicos_profissionais (salao_id, servico_id, profissional_id)
       VALUES ($1, $2, $4), ($1, $3, $4), ($1, $5, $4), ($1, $5, $6)`,
      [salaoId, coloracaoId, corteId, anaId, limpezaId, biaId]
    );
    cli1 = await createTestCliente(salaoId, { nome: 'Cli 1' });
    cli2 = await createTestCliente(salaoId, { nome: 'Cli 2' });
    cli3 = await createTestCliente(salaoId, { nome: 'Cli 3' });
  });

  afterAll(async () => {
    await destroyTestSalao(salaoId);
  });

  it('valida e salva a pausa do serviço', async () => {
    const ruim = await request(app)
      .put(`/api/servicos/${coloracaoId}/operacao`)
      .set(auth())
      .send({ pausaInicioMinutos: 60, pausaDuracaoMinutos: 60 });
    expect(ruim.status).toBe(400);
    const ok = await request(app)
      .put(`/api/servicos/${coloracaoId}/operacao`)
      .set(auth())
      .send({ pausaInicioMinutos: 30, pausaDuracaoMinutos: 60 });
    expect(ok.status).toBe(200);
    expect(ok.body.pausa_inicio_minutos).toBe(30);
  });

  it('durante a pausa da coloração a profissional atende outro cliente', async () => {
    const col = await request(app)
      .post('/api/agendamentos')
      .set(auth())
      .send({ clienteId: cli1, servicoId: coloracaoId, profissionalId: anaId, inicio: as(D, '10:00') });
    expect(col.status).toBe(201);
    expect(new Date(col.body.pausaInicio).toISOString()).toBe(as(D, '10:30'));
    expect(new Date(col.body.pausaFim).toISOString()).toBe(as(D, '11:30'));

    // 10:15 cai na aplicação (antes da pausa): conflito.
    const antes = await request(app)
      .post('/api/agendamentos')
      .set(auth())
      .send({ clienteId: cli2, servicoId: corteId, profissionalId: anaId, inicio: as(D, '10:15') });
    expect(antes.status).toBe(409);

    // Os horários livres oferecem a pausa.
    const disp = await request(app)
      .get(`/api/agendamentos/disponibilidade?servicoId=${corteId}&profissionalId=${anaId}&data=${D}`)
      .set(auth());
    expect(disp.body.slots).toEqual(expect.arrayContaining(['10:30', '10:45', '11:00']));
    expect(disp.body.slots).not.toContain('10:15');
    expect(disp.body.slots).not.toContain('11:15');

    const naPausa = await request(app)
      .post('/api/agendamentos')
      .set(auth())
      .send({ clienteId: cli2, servicoId: corteId, profissionalId: anaId, inicio: as(D, '10:45') });
    expect(naPausa.status).toBe(201);
  });

  it('serviço que exige sala aloca um recurso e não deixa dois na mesma sala', async () => {
    const sala = await request(app).post('/api/recursos').set(auth()).send({ nome: 'Sala 1', tipo: 'sala' });
    expect(sala.status).toBe(201);
    await request(app).put(`/api/servicos/${limpezaId}/operacao`).set(auth()).send({ recursoTipo: 'sala' });

    const a = await request(app)
      .post('/api/agendamentos')
      .set(auth())
      .send({ clienteId: cli1, servicoId: limpezaId, profissionalId: anaId, inicio: as(D, '14:00') });
    expect(a.status).toBe(201);
    expect(a.body.recurso).toEqual({ id: sala.body.id, nome: 'Sala 1' });

    const b = await request(app)
      .post('/api/agendamentos')
      .set(auth())
      .send({ clienteId: cli3, servicoId: limpezaId, profissionalId: biaId, inicio: as(D, '14:30') });
    expect(b.status).toBe(409);
    expect(b.body.error).toMatch(/sala/);

    const disp = await request(app)
      .get(`/api/agendamentos/disponibilidade?servicoId=${limpezaId}&profissionalId=${biaId}&data=${D}`)
      .set(auth());
    expect(disp.body.slots).not.toContain('14:00');
    expect(disp.body.slots).not.toContain('13:30');
    expect(disp.body.slots).toContain('15:00');

    // Uma segunda sala resolve.
    await request(app).post('/api/recursos').set(auth()).send({ nome: 'Sala 2', tipo: 'sala' });
    const c = await request(app)
      .post('/api/agendamentos')
      .set(auth())
      .send({ clienteId: cli3, servicoId: limpezaId, profissionalId: biaId, inicio: as(D, '14:30') });
    expect(c.status).toBe(201);
    expect(c.body.recurso.nome).toBe('Sala 2');

    const ocup = await request(app).get(`/api/recursos/ocupacao?data=${D}`).set(auth());
    expect(ocup.body).toHaveLength(2);
  });

  it('cancelar libera o recurso', async () => {
    const lista = await queryWithTenant(salaoId, `SELECT id FROM agendamentos WHERE recurso_id IS NOT NULL ORDER BY id LIMIT 1`);
    expect((await request(app).delete(`/api/agendamentos/${lista.rows[0].id}`).set(auth())).status).toBe(204);
    const d = await request(app)
      .post('/api/agendamentos')
      .set(auth())
      .send({ clienteId: cli2, servicoId: limpezaId, profissionalId: biaId, inicio: as(D, '16:00') });
    expect(d.status).toBe(201);
  });
});
