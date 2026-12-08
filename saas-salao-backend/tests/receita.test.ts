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
} from './helpers/tenant';
import { queryWithTenant } from '../src/config/db';

describe('receita / comissões', () => {
  let salaoId: number;
  let gestorToken: string;
  let recepcaoToken: string;
  let profissionalToken: string;
  let profissionalId: number;
  let clienteId: number;
  let servicoId: number;

  beforeAll(async () => {
    salaoId = await createTestSalao();
    const gestor = await createTestUsuario(salaoId, 'gestor');
    gestorToken = signTestToken({ id: gestor.id, tenantId: salaoId, papel: 'gestor' });

    const recepcao = await createTestUsuario(salaoId, 'recepcao');
    recepcaoToken = signTestToken({ id: recepcao.id, tenantId: salaoId, papel: 'recepcao' });

    const profUsuario = await createTestUsuario(salaoId, 'profissional');
    profissionalToken = signTestToken({ id: profUsuario.id, tenantId: salaoId, papel: 'profissional' });
    profissionalId = await createTestProfissional(salaoId, profUsuario.id, { comissaoPercentual: 50 });

    clienteId = await createTestCliente(salaoId);
    servicoId = await createTestServico(salaoId, { valor: 100 });

    await queryWithTenant(
      salaoId,
      `INSERT INTO agendamentos (salao_id, cliente_id, servico_id, profissional_id, inicio, fim, valor, status)
       VALUES ($1, $2, $3, $4, now(), now() + interval '30 minutes', 100, 'concluido')`,
      [salaoId, clienteId, servicoId, profissionalId]
    );

    const {
      rows: [comanda],
    } = await queryWithTenant(
      salaoId,
      `INSERT INTO comandas (salao_id, cliente_id, valor_total, status) VALUES ($1, $2, 100, 'fechada') RETURNING id`,
      [salaoId, clienteId]
    );
    const {
      rows: [item],
    } = await queryWithTenant(
      salaoId,
      `INSERT INTO comanda_itens (salao_id, comanda_id, servico_id, profissional_id, valor) VALUES ($1, $2, $3, $4, 100) RETURNING id`,
      [salaoId, comanda.id, servicoId, profissionalId]
    );
    await queryWithTenant(
      salaoId,
      `INSERT INTO comissoes (salao_id, profissional_id, comanda_item_id, valor) VALUES ($1, $2, $3, $4)`,
      [salaoId, profissionalId, item.id, 50]
    );
  });

  afterAll(async () => {
    await destroyTestSalao(salaoId);
  });

  it('gestor/recepção see receita and comissões per profissional', async () => {
    const res = await request(app).get('/api/receita').set('Authorization', `Bearer ${gestorToken}`);
    expect(res.status).toBe(200);
    expect(res.body.papel).toBe('gestor');
    expect(res.body.receita).toBeGreaterThanOrEqual(100);
    const linha = res.body.comissoes.find((c: any) => c.profissionalId === profissionalId);
    expect(linha).toBeTruthy();
    expect(linha.pendente).toBeCloseTo(50, 2);

    const resRecepcao = await request(app).get('/api/receita').set('Authorization', `Bearer ${recepcaoToken}`);
    expect(resRecepcao.status).toBe(200);
    expect(resRecepcao.body.papel).toBe('recepcao');
  });

  it('profissional sees only their own pendente/histórico, not the salão receita', async () => {
    const res = await request(app).get('/api/receita').set('Authorization', `Bearer ${profissionalToken}`);
    expect(res.status).toBe(200);
    expect(res.body.papel).toBe('profissional');
    expect(res.body.pendente).toBeCloseTo(50, 2);
    expect(res.body.receita).toBeUndefined();
    expect(res.body.historico.length).toBeGreaterThan(0);
  });

  it('marking commissions paid is gestor-only and zeroes the pendente total', async () => {
    const bloqueado = await request(app)
      .put(`/api/receita/comissoes/${profissionalId}/pagar`)
      .set('Authorization', `Bearer ${recepcaoToken}`);
    expect(bloqueado.status).toBe(403);

    const pago = await request(app)
      .put(`/api/receita/comissoes/${profissionalId}/pagar`)
      .set('Authorization', `Bearer ${gestorToken}`);
    expect(pago.status).toBe(200);
    expect(pago.body.quantidade).toBeGreaterThan(0);

    const depois = await request(app).get('/api/receita').set('Authorization', `Bearer ${profissionalToken}`);
    expect(depois.body.pendente).toBe(0);
    expect(depois.body.pagoNoMes).toBeCloseTo(50, 2);
  });

  describe('período (Financeiro → Todo o período / personalizado)', () => {
    const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
    let antigoProfId: number;

    beforeAll(async () => {
      // Two years back: a concluído agendamento (R$70) and a comissão paid
      // back then — outside "este mês", inside "Todo o período".
      const u = await createTestUsuario(salaoId, 'profissional');
      antigoProfId = await createTestProfissional(salaoId, u.id, { comissaoPercentual: 50 });
      await queryWithTenant(
        salaoId,
        `INSERT INTO agendamentos (salao_id, cliente_id, servico_id, profissional_id, inicio, fim, valor, status)
         VALUES ($1, $2, $3, $4, now() - interval '2 years', now() - interval '2 years' + interval '30 minutes', 70, 'concluido')`,
        [salaoId, clienteId, servicoId, antigoProfId]
      );
      await queryWithTenant(
        salaoId,
        `INSERT INTO comissoes (salao_id, profissional_id, valor, status, criado_em, pago_em)
         VALUES ($1, $2, 35, 'pago', now() - interval '2 years', now() - interval '2 years')`,
        [salaoId, antigoProfId]
      );
    });

    it('with no período it is still este mês; todo=1 adds the whole history', async () => {
      const mes = (await request(app).get('/api/receita').set(auth(gestorToken))).body;
      const todo = (await request(app).get('/api/receita?todo=1').set(auth(gestorToken))).body;
      expect(todo.receita).toBeCloseTo(mes.receita + 70, 2);
      expect(mes.comissoes.find((c: any) => c.profissionalId === antigoProfId).pagoNoPeriodo).toBe(0);
      expect(todo.comissoes.find((c: any) => c.profissionalId === antigoProfId).pagoNoPeriodo).toBeCloseTo(35, 2);
    });

    it('de/ate limits receita, pago and the lançamentos to that range', async () => {
      const de = new Date(Date.now() - 2 * 365 * 86400000 - 10 * 86400000).toISOString();
      const ate = new Date(Date.now() - 2 * 365 * 86400000 + 10 * 86400000).toISOString();
      const res = await request(app).get('/api/receita').query({ de, ate }).set(auth(recepcaoToken));
      expect(res.status).toBe(200);
      expect(res.body.receita).toBeCloseTo(70, 2);

      const lanc = await request(app)
        .get(`/api/receita/comissoes/profissional/${antigoProfId}`)
        .query({ de, ate })
        .set(auth(gestorToken));
      expect(lanc.body).toHaveLength(1);
      const lancMes = await request(app).get(`/api/receita/comissoes/profissional/${antigoProfId}`).set(auth(gestorToken));
      expect(lancMes.body).toHaveLength(0);
      const lancTodo = await request(app)
        .get(`/api/receita/comissoes/profissional/${antigoProfId}?todo=1`)
        .set(auth(gestorToken));
      expect(lancTodo.body).toHaveLength(1);
    });

    it('rejects a de/ate that is not a date', async () => {
      const res = await request(app).get('/api/receita?de=ontem').set(auth(gestorToken));
      expect(res.status).toBe(400);
    });
  });
});
