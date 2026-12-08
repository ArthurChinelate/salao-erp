import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { app } from '../src/app';
import {
  createTestSalao,
  destroyTestSalao,
  createTestUsuario,
  signTestToken,
  createTestCliente,
  createTestProfissional,
  createTestServico,
} from './helpers/tenant';
import { queryWithTenant } from '../src/config/db';

const minutosDaqui = (min: number) => new Date(Date.now() + min * 60 * 1000);

// req. §4 "Atenção agora": sobreposição de agenda + profissional que relatou atraso.
describe('atenção agora: sobreposições e atrasos', () => {
  let salaoId: number;
  let outroSalaoId: number;
  let gestorToken: string;
  let recepcaoToken: string;
  let profToken: string;
  let profId: number;
  let outroProfId: number;
  let outroProfToken: string;
  let servicoId: number;
  let clienteA: number;
  let clienteB: number;

  const agendar = (profissionalId: number, clienteId: number, inicio: Date, minutos: number, status = 'confirmado') =>
    queryWithTenant(
      salaoId,
      `INSERT INTO agendamentos (salao_id, cliente_id, servico_id, profissional_id, inicio, fim, valor, status)
       VALUES ($1, $2, $3, $4, $5, $5::timestamptz + make_interval(mins => $6), 50, $7) RETURNING id`,
      [salaoId, clienteId, servicoId, profissionalId, inicio, minutos, status]
    ).then((r) => r.rows[0].id as number);

  const limparAgenda = () => queryWithTenant(salaoId, `DELETE FROM agendamentos`);
  const limparAlertas = () => queryWithTenant(salaoId, `DELETE FROM alertas`);

  const atencaoAgora = async () => {
    const res = await request(app).get('/api/dashboard').set('Authorization', `Bearer ${gestorToken}`);
    expect(res.status).toBe(200);
    return res.body.atencaoAgora;
  };

  beforeAll(async () => {
    salaoId = await createTestSalao();
    const gestor = await createTestUsuario(salaoId, 'gestor');
    gestorToken = signTestToken({ id: gestor.id, tenantId: salaoId, papel: 'gestor' });
    const recepcao = await createTestUsuario(salaoId, 'recepcao');
    recepcaoToken = signTestToken({ id: recepcao.id, tenantId: salaoId, papel: 'recepcao' });
    const prof = await createTestUsuario(salaoId, 'profissional', { nome: 'Beatriz Costa' });
    profToken = signTestToken({ id: prof.id, tenantId: salaoId, papel: 'profissional' });
    profId = await createTestProfissional(salaoId, prof.id);
    const outro = await createTestUsuario(salaoId, 'profissional', { nome: 'Carla Souza' });
    outroProfToken = signTestToken({ id: outro.id, tenantId: salaoId, papel: 'profissional' });
    outroProfId = await createTestProfissional(salaoId, outro.id);
    servicoId = await createTestServico(salaoId);
    clienteA = await createTestCliente(salaoId, { nome: 'Ana Lima' });
    clienteB = await createTestCliente(salaoId, { nome: 'Bruna Dias' });
    outroSalaoId = await createTestSalao();
  });

  afterAll(async () => {
    await destroyTestSalao(salaoId);
    await destroyTestSalao(outroSalaoId);
  });

  describe('sobreposição de agenda', () => {
    it('lists upcoming overlapping confirmados for the same profissional, with both clients', async () => {
      await limparAgenda();
      const a = await agendar(profId, clienteA, minutosDaqui(60), 60);
      const b = await agendar(profId, clienteB, minutosDaqui(90), 30);

      const { sobreposicoes } = await atencaoAgora();
      expect(sobreposicoes.total).toBe(1);
      expect(sobreposicoes.itens).toHaveLength(1);
      expect(sobreposicoes.itens[0].profissionalNome).toBe('Beatriz Costa');
      expect(sobreposicoes.itens[0].agendamentos.map((x: any) => x.id)).toEqual([a, b]);
      expect(sobreposicoes.itens[0].agendamentos.map((x: any) => x.clienteNome)).toEqual(['Ana Lima', 'Bruna Dias']);
    });

    it('ignores back-to-back slots, other profissionais, non-confirmados and overlaps already over', async () => {
      await limparAgenda();
      // Back-to-back: one ends exactly when the next starts.
      await agendar(profId, clienteA, minutosDaqui(60), 30);
      await agendar(profId, clienteB, minutosDaqui(90), 30);
      // Same time, different profissional.
      await agendar(outroProfId, clienteB, minutosDaqui(60), 30);
      // Overlaps a confirmado but was cancelled / is a no-show.
      await agendar(profId, clienteB, minutosDaqui(70), 30, 'cancelado');
      await agendar(profId, clienteB, minutosDaqui(70), 30, 'nao_compareceu');
      // Overlap entirely in the past — nothing left to act on.
      await agendar(outroProfId, clienteA, minutosDaqui(-180), 60);
      await agendar(outroProfId, clienteB, minutosDaqui(-150), 60);

      const { sobreposicoes } = await atencaoAgora();
      expect(sobreposicoes).toEqual({ total: 0, itens: [] });
    });

    it('caps the list at 5 but reports the full total', async () => {
      await limparAgenda();
      for (let i = 0; i < 7; i++) {
        const inicio = minutosDaqui(60 * 24 + i * 120);
        await agendar(profId, clienteA, inicio, 60);
        await agendar(profId, clienteB, inicio, 60);
      }
      const { sobreposicoes } = await atencaoAgora();
      expect(sobreposicoes.total).toBe(7);
      expect(sobreposicoes.itens).toHaveLength(5);
    });

    it('the agendamentos API refuses an overlap for the profissional, so none reaches Atenção agora', async () => {
      await limparAgenda();
      const inicio = minutosDaqui(60 * 24);
      await agendar(profId, clienteA, inicio, 30);
      await queryWithTenant(
        salaoId,
        `INSERT INTO servicos_profissionais (salao_id, servico_id, profissional_id) VALUES ($1, $2, $3)`,
        [salaoId, servicoId, profId]
      );
      const res = await request(app)
        .post('/api/agendamentos')
        .set('Authorization', `Bearer ${recepcaoToken}`)
        .send({ clienteId: clienteB, servicoId, profissionalId: profId, inicio: inicio.toISOString() });
      expect(res.status).toBe(409);

      const { sobreposicoes } = await atencaoAgora();
      expect(sobreposicoes.total).toBe(0);
    });
  });

  describe('profissional que relatou atraso', () => {
    it('a profissional reports their own delay and it shows on the dashboard with affected clients', async () => {
      await limparAgenda();
      await limparAlertas();
      await agendar(profId, clienteA, minutosDaqui(1), 30);
      await agendar(profId, clienteB, minutosDaqui(31), 30, 'cancelado');

      // profissionalId in the body is ignored for a profissional — they can only report for themselves.
      const res = await request(app)
        .post('/api/alertas/atrasos')
        .set('Authorization', `Bearer ${profToken}`)
        .send({ minutos: 15, profissionalId: outroProfId });
      expect(res.status).toBe(201);
      expect(res.body.profissionalId).toBe(profId);

      const { atrasosProfissionais } = await atencaoAgora();
      expect(atrasosProfissionais).toHaveLength(1);
      expect(atrasosProfissionais[0]).toMatchObject({
        alertaId: res.body.id,
        profissionalId: profId,
        profissionalNome: 'Beatriz Costa',
        minutos: 15,
        mensagem: 'Beatriz avisou que vai atrasar 15 min.',
        clientesAfetados: 1,
      });
    });

    it('re-reporting replaces the open delay instead of stacking', async () => {
      await limparAlertas();
      await request(app).post('/api/alertas/atrasos').set('Authorization', `Bearer ${profToken}`).send({ minutos: 15 });
      await request(app).post('/api/alertas/atrasos').set('Authorization', `Bearer ${profToken}`).send({ minutos: 30 });
      await request(app)
        .post('/api/alertas/atrasos')
        .set('Authorization', `Bearer ${outroProfToken}`)
        .send({ minutos: 10 });

      const { atrasosProfissionais } = await atencaoAgora();
      expect(atrasosProfissionais.map((a: any) => [a.profissionalNome, a.minutos])).toEqual([
        ['Carla Souza', 10],
        ['Beatriz Costa', 30],
      ]);
    });

    it('gestor/recepção can record a delay on a profissional’s behalf, but must say which', async () => {
      await limparAlertas();
      const semId = await request(app)
        .post('/api/alertas/atrasos')
        .set('Authorization', `Bearer ${recepcaoToken}`)
        .send({ minutos: 20 });
      expect(semId.status).toBe(400);

      const ok = await request(app)
        .post('/api/alertas/atrasos')
        .set('Authorization', `Bearer ${recepcaoToken}`)
        .send({ minutos: 20, profissionalId: outroProfId });
      expect(ok.status).toBe(201);

      const { atrasosProfissionais } = await atencaoAgora();
      expect(atrasosProfissionais).toHaveLength(1);
      expect(atrasosProfissionais[0].profissionalNome).toBe('Carla Souza');
    });

    it('rejects invalid minutos, unknown and other-tenant profissionais, and missing auth', async () => {
      for (const minutos of [0, -5, 1.5, 'abc', 241, undefined]) {
        const res = await request(app)
          .post('/api/alertas/atrasos')
          .set('Authorization', `Bearer ${profToken}`)
          .send({ minutos });
        expect(res.status).toBe(400);
      }

      const desconhecido = await request(app)
        .post('/api/alertas/atrasos')
        .set('Authorization', `Bearer ${gestorToken}`)
        .send({ minutos: 10, profissionalId: 99999999 });
      expect(desconhecido.status).toBe(404);

      // A profissional of another salão is invisible under RLS.
      const u = await createTestUsuario(outroSalaoId, 'profissional');
      const profDeOutroSalao = await createTestProfissional(outroSalaoId, u.id);
      const cruzado = await request(app)
        .post('/api/alertas/atrasos')
        .set('Authorization', `Bearer ${gestorToken}`)
        .send({ minutos: 10, profissionalId: profDeOutroSalao });
      expect(cruzado.status).toBe(404);

      const semToken = await request(app).post('/api/alertas/atrasos').send({ minutos: 10 });
      expect(semToken.status).toBe(401);
    });

    it('a profissional account with no profissionais row gets 403', async () => {
      const u = await createTestUsuario(salaoId, 'profissional');
      const token = signTestToken({ id: u.id, tenantId: salaoId, papel: 'profissional' });
      const res = await request(app).post('/api/alertas/atrasos').set('Authorization', `Bearer ${token}`).send({ minutos: 5 });
      expect(res.status).toBe(403);
    });

    it('recepção resolves a delay; profissionais cannot; a resolved alert 404s', async () => {
      await limparAlertas();
      const criado = await request(app)
        .post('/api/alertas/atrasos')
        .set('Authorization', `Bearer ${profToken}`)
        .send({ minutos: 10 });

      const proibido = await request(app)
        .put(`/api/alertas/${criado.body.id}/resolver`)
        .set('Authorization', `Bearer ${profToken}`);
      expect(proibido.status).toBe(403);

      const ok = await request(app)
        .put(`/api/alertas/${criado.body.id}/resolver`)
        .set('Authorization', `Bearer ${recepcaoToken}`);
      expect(ok.status).toBe(204);
      expect((await atencaoAgora()).atrasosProfissionais).toEqual([]);

      const denovo = await request(app)
        .put(`/api/alertas/${criado.body.id}/resolver`)
        .set('Authorization', `Bearer ${recepcaoToken}`);
      expect(denovo.status).toBe(404);
    });

    it('an unresolved delay from a previous day is not shown', async () => {
      await limparAlertas();
      await queryWithTenant(
        salaoId,
        `INSERT INTO alertas (salao_id, tipo, mensagem, profissional_id, minutos_atraso, criado_em)
         VALUES ($1, 'atraso_profissional', 'ontem', $2, 10, now() - interval '1 day' - interval '1 hour')`,
        [salaoId, profId]
      );
      expect((await atencaoAgora()).atrasosProfissionais).toEqual([]);
    });
  });
});
