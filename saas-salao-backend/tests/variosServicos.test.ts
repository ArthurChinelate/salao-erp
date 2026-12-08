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

// One atendimento with several serviços: booked back to back with the same
// profissional as one agendamento each (sharing grupo_id), billed on one
// comanda and concluded together.
describe('atendimento com vários serviços', () => {
  let salaoId: number;
  let token: string;
  let clienteId: number;
  let profissionalId: number;
  let corteId: number;
  let escovaId: number;
  let coloracaoId: number;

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
    const prof = await createTestUsuario(salaoId, 'profissional');
    profissionalId = await createTestProfissional(salaoId, prof.id);
    clienteId = await createTestCliente(salaoId);
    corteId = await createTestServico(salaoId, { nome: 'Corte', duracaoMinutos: 30, valor: 50 });
    escovaId = await createTestServico(salaoId, { nome: 'Escova', duracaoMinutos: 45, valor: 40 });
    // Not performed by this profissional.
    coloracaoId = await createTestServico(salaoId, { nome: 'Coloração', duracaoMinutos: 90, valor: 200 });
    for (const servicoId of [corteId, escovaId]) {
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
    request(app)
      .post('/api/agendamentos')
      .set('Authorization', `Bearer ${token}`)
      .send({ clienteId, profissionalId, ...body });

  let grupo: any[];

  it('books the serviços back to back in one grupo, sinal on the first', async () => {
    const res = await criar({
      servicoIds: [corteId, escovaId],
      inicio: as(10).toISOString(),
      sinalForma: 'dinheiro',
      sinalValor: 20,
    });
    expect(res.status).toBe(201);
    grupo = res.body.agendamentos;
    expect(grupo.map((a: any) => a.servico.id)).toEqual([corteId, escovaId]);
    expect(new Date(grupo[0].inicio)).toEqual(as(10));
    expect(new Date(grupo[0].fim)).toEqual(as(10, 30));
    expect(new Date(grupo[1].inicio)).toEqual(as(10, 30));
    expect(new Date(grupo[1].fim)).toEqual(as(11, 15));
    expect(grupo.every((a: any) => a.grupoId === grupo[0].id)).toBe(true);
    expect(res.body.id).toBe(grupo[0].id);

    const { rows } = await queryWithTenant(salaoId, `SELECT agendamento_id FROM pagamentos WHERE tipo = 'sinal'`);
    expect(rows).toEqual([{ agendamento_id: grupo[0].id }]);
  });

  it('a single serviço still works and has no grupo', async () => {
    const res = await criar({ servicoId: corteId, inicio: as(15).toISOString() });
    expect(res.status).toBe(201);
    expect(res.body.grupoId).toBeNull();
    expect(res.body.agendamentos).toHaveLength(1);
  });

  it('refuses the whole atendimento when the profissional does not perform one serviço', async () => {
    const { rows: antes } = await queryWithTenant(salaoId, `SELECT COUNT(*) FROM agendamentos`);
    const res = await criar({ servicoIds: [corteId, coloracaoId], inicio: as(16).toISOString() });
    expect(res.status).toBe(400);
    expect(res.body.error).toContain('Coloração');
    const { rows: depois } = await queryWithTenant(salaoId, `SELECT COUNT(*) FROM agendamentos`);
    expect(depois[0].count).toBe(antes[0].count);
  });

  it('refuses when the later serviço runs into another agendamento', async () => {
    // Free at 14:00, but corte+escova runs to 15:15 and 15:00 is taken.
    const res = await criar({ servicoIds: [corteId, escovaId], inicio: as(14).toISOString() });
    expect(res.status).toBe(409);
  });

  it('disponibilidade only offers starts with room for every serviço', async () => {
    const res = await request(app)
      .get('/api/agendamentos/disponibilidade')
      .set('Authorization', `Bearer ${token}`)
      .query({ servicoId: `${corteId},${escovaId}`, profissionalId, data });
    expect(res.status).toBe(200);
    // 15:00-15:30 is taken: 14:00 (ends 15:15) no longer fits, 13:45 does.
    expect(res.body.slots).toContain('13:45');
    expect(res.body.slots).not.toContain('14:00');
    expect(res.body.slots).not.toContain('14:15');
    // Last start that ends by 19:00 is 17:45.
    expect(res.body.slots.at(-1)).toBe('17:45');
  });

  it('a comanda opened from any serviço bills all of them and fechar concludes all', async () => {
    const aberta = await request(app)
      .post('/api/comandas')
      .set('Authorization', `Bearer ${token}`)
      .send({ agendamentoId: grupo[1].id });
    expect(aberta.status).toBe(201);
    expect(aberta.body.agendamentoId).toBe(grupo[0].id);
    expect(aberta.body.valorTotal).toBe('90.00');

    // Found from either agendamento.
    for (const ag of grupo) {
      const lista = await request(app)
        .get('/api/comandas')
        .set('Authorization', `Bearer ${token}`)
        .query({ agendamentoId: ag.id });
      expect(lista.body.map((c: any) => c.id)).toEqual([aberta.body.id]);
    }

    const detalhe = await request(app).get(`/api/comandas/${aberta.body.id}`).set('Authorization', `Bearer ${token}`);
    expect(detalhe.body.itens.map((i: any) => i.servico.id)).toEqual([corteId, escovaId]);

    const fechar = await request(app)
      .post(`/api/comandas/${aberta.body.id}/fechar`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        forma: 'dinheiro',
        valorConfirmado: 90,
        itens: detalhe.body.itens.map((i: any) => ({ itemId: i.id, semProdutos: true, produtos: [] })),
      });
    expect(fechar.status).toBe(200);

    const { rows } = await queryWithTenant(salaoId, `SELECT status FROM agendamentos WHERE grupo_id = $1`, [
      grupo[0].id,
    ]);
    expect(rows.map((r) => r.status)).toEqual(['concluido', 'concluido']);
  });
});
