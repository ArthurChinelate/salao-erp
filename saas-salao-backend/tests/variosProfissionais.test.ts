import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { app } from '../src/app';
import {
  createTestSalao,
  destroyTestSalao,
  createTestUsuario,
  signTestToken,
  createTestCliente,
  createTestServico,
  createTestProfissional,
  seedHorarioPadrao,
} from './helpers/tenant';
import { queryWithTenant } from '../src/config/db';
import { montarEtapas } from '../src/agendamento/variosProfissionais';

// One atendimento whose serviços are done by different profissionais:
// still one agendamento per serviço sharing grupo_id (one comanda), each
// with its own profissional, one after the other or at the same time.
describe('atendimento com profissionais diferentes', () => {
  let salaoId: number;
  let token: string;
  let clienteId: number;
  let anaId: number;
  let biaId: number;
  let corteId: number;
  let unhasId: number;

  // Next weekday (the salão is closed on Sundays), as YYYY-MM-DD.
  const dia = new Date();
  dia.setDate(dia.getDate() + 7);
  if (dia.getDay() === 0) dia.setDate(dia.getDate() + 1);
  const data = `${dia.getFullYear()}-${String(dia.getMonth() + 1).padStart(2, '0')}-${String(dia.getDate()).padStart(2, '0')}`;
  const as = (h: number, m = 0) => new Date(dia.getFullYear(), dia.getMonth(), dia.getDate(), h, m);

  beforeAll(async () => {
    salaoId = await createTestSalao();
    await seedHorarioPadrao(salaoId);
    const gestor = await createTestUsuario(salaoId, 'gestor');
    token = signTestToken({ id: gestor.id, tenantId: salaoId, papel: 'gestor' });
    anaId = await createTestProfissional(salaoId, (await createTestUsuario(salaoId, 'profissional', { nome: 'Ana' })).id);
    biaId = await createTestProfissional(salaoId, (await createTestUsuario(salaoId, 'profissional', { nome: 'Bia' })).id);
    clienteId = await createTestCliente(salaoId);
    corteId = await createTestServico(salaoId, { nome: 'Corte', duracaoMinutos: 30, valor: 50 });
    unhasId = await createTestServico(salaoId, { nome: 'Unhas', duracaoMinutos: 45, valor: 40 });
    for (const [servicoId, profissionalId] of [
      [corteId, anaId],
      [unhasId, biaId],
    ]) {
      await queryWithTenant(
        salaoId,
        `INSERT INTO servicos_profissionais (salao_id, servico_id, profissional_id) VALUES ($1, $2, $3)`,
        [salaoId, servicoId, profissionalId]
      );
    }
  });

  afterAll(async () => {
    await destroyTestSalao(salaoId);
  });

  const criar = (body: Record<string, unknown>) =>
    request(app).post('/api/agendamentos').set('Authorization', `Bearer ${token}`).send({ clienteId, ...body });
  const disponibilidade = (query: Record<string, unknown>) =>
    request(app).get('/api/agendamentos/disponibilidade').set('Authorization', `Bearer ${token}`).query(query);
  const contar = async () =>
    (await queryWithTenant(salaoId, `SELECT COUNT(*)::int AS n FROM agendamentos`)).rows[0].n as number;

  it('montarEtapas: em sequência chains everyone; ao mesmo tempo chains each profissional from the start', () => {
    const inicio = as(10);
    const itens = [
      { servicoId: 1, profissionalId: 1, duracaoMinutos: 30 },
      { servicoId: 2, profissionalId: 2, duracaoMinutos: 45 },
      { servicoId: 3, profissionalId: 1, duracaoMinutos: 15 },
    ];
    expect(montarEtapas(itens, inicio, false).map((e) => [e.inicio, e.fim])).toEqual([
      [as(10), as(10, 30)],
      [as(10, 30), as(11, 15)],
      [as(11, 15), as(11, 30)],
    ]);
    expect(montarEtapas(itens, inicio, true).map((e) => [e.inicio, e.fim])).toEqual([
      [as(10), as(10, 30)],
      [as(10), as(10, 45)],
      [as(10, 30), as(10, 45)],
    ]);
  });

  let grupo: any[];

  it('books one serviço after the other, each with its own profissional, in one grupo', async () => {
    const res = await criar({
      servicoIds: [corteId, unhasId],
      profissionalIds: [anaId, biaId],
      inicio: as(10).toISOString(),
      sinalForma: 'dinheiro',
      sinalValor: 20,
    });
    expect(res.status).toBe(201);
    grupo = res.body.agendamentos;
    expect(grupo.map((a: any) => [a.servico.id, a.profissional.id])).toEqual([
      [corteId, anaId],
      [unhasId, biaId],
    ]);
    expect(new Date(grupo[0].inicio)).toEqual(as(10));
    expect(new Date(grupo[1].inicio)).toEqual(as(10, 30));
    expect(new Date(grupo[1].fim)).toEqual(as(11, 15));
    expect(grupo.every((a: any) => a.grupoId === grupo[0].id)).toBe(true);
    const { rows } = await queryWithTenant(salaoId, `SELECT agendamento_id FROM pagamentos WHERE tipo = 'sinal'`);
    expect(rows).toEqual([{ agendamento_id: grupo[0].id }]);
  });

  it('ao mesmo tempo: every profissional starts at inicio', async () => {
    const res = await criar({
      servicoIds: [corteId, unhasId],
      profissionalIds: [anaId, biaId],
      simultaneo: true,
      inicio: as(13).toISOString(),
    });
    expect(res.status).toBe(201);
    const ags = res.body.agendamentos;
    expect(ags.map((a: any) => new Date(a.inicio))).toEqual([as(13), as(13)]);
    expect(ags.map((a: any) => new Date(a.fim))).toEqual([as(13, 30), as(13, 45)]);
    expect(res.body.id).toBe(ags.find((a: any) => a.servico.id === corteId).id);
  });

  it("refuses the whole atendimento when one profissional's part clashes, naming them", async () => {
    const antes = await contar();
    // Ana is free 10:45-11:15, Bia has unhas until 11:15.
    const res = await criar({
      servicoIds: [corteId, unhasId],
      profissionalIds: [anaId, biaId],
      simultaneo: true,
      inicio: as(10, 45).toISOString(),
    });
    expect(res.status).toBe(409);
    expect(res.body.error).toContain('Bia');
    expect(await contar()).toBe(antes);
  });

  it('refuses a profissional who does not perform their serviço, and a missing profissional', async () => {
    const naoAtende = await criar({
      servicoIds: [corteId, corteId],
      profissionalIds: [anaId, biaId],
      inicio: as(16).toISOString(),
    });
    expect(naoAtende.status).toBe(400);
    expect(naoAtende.body.error).toBe('Bia não atende Corte.');

    const faltando = await criar({ servicoIds: [corteId, unhasId], profissionalIds: [anaId], inicio: as(16).toISOString() });
    expect(faltando.status).toBe(400);
  });

  it('disponibilidade em sequência checks each profissional during their own part', async () => {
    const res = await disponibilidade({
      servicoId: `${corteId},${unhasId}`,
      profissionalId: `${anaId},${biaId}`,
      data,
    });
    expect(res.status).toBe(200);
    // Ana busy 10:00-10:30, Bia busy 10:30-11:15.
    expect(res.body.slots).toContain('09:00');
    expect(res.body.slots).toContain('09:15'); // Bia 09:45-10:30, right before her unhas
    expect(res.body.slots).not.toContain('09:30'); // Bia 10:00-10:45 clashes
    expect(res.body.slots).not.toContain('10:00'); // Ana busy
    expect(res.body.slots.at(-1)).toBe('17:45'); // Bia ends at 19:00
  });

  it('disponibilidade ao mesmo tempo needs both free from the same start', async () => {
    const res = await disponibilidade({
      servicoId: `${corteId},${unhasId}`,
      profissionalId: `${anaId},${biaId}`,
      simultaneo: 1,
      data,
    });
    expect(res.status).toBe(200);
    expect(res.body.slots).not.toContain('10:30'); // Bia busy
    expect(res.body.slots).toContain('11:15');
    expect(res.body.slots.at(-1)).toBe('18:15');
  });

  it('the comanda bills every serviço with its own profissional', async () => {
    const aberta = await request(app)
      .post('/api/comandas')
      .set('Authorization', `Bearer ${token}`)
      .send({ agendamentoId: grupo[1].id });
    expect(aberta.status).toBe(201);
    expect(aberta.body.agendamentoId).toBe(grupo[0].id);
    const detalhe = await request(app).get(`/api/comandas/${aberta.body.id}`).set('Authorization', `Bearer ${token}`);
    expect(detalhe.body.itens.map((i: any) => [i.servico.id, i.profissional.id])).toEqual([
      [corteId, anaId],
      [unhasId, biaId],
    ]);
  });

  it('says which profissional is off that day', async () => {
    await queryWithTenant(
      salaoId,
      `INSERT INTO horarios_profissionais (salao_id, profissional_id, dia_semana, trabalha) VALUES ($1, $2, $3, false)`,
      [salaoId, biaId, dia.getDay()]
    );
    const res = await disponibilidade({ servicoId: `${corteId},${unhasId}`, profissionalId: `${anaId},${biaId}`, data });
    expect(res.status).toBe(200);
    expect(res.body.slots).toEqual([]);
    expect(res.body.motivo).toBe('Bia está de folga neste dia.');
  });
});
