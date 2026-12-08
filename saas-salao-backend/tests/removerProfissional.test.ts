import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { app } from '../src/app';
import { queryWithTenant, pool } from '../src/config/db';
import {
  createTestSalao,
  destroyTestSalao,
  createTestUsuario,
  createTestServico,
  createTestCliente,
  seedHorarioPadrao,
  signTestToken,
} from './helpers/tenant';

// DELETE /api/equipe/:id — Remover profissional (equipeController.removerProfissional).
describe('remover profissional', () => {
  let salaoId: number;
  let gestorId: number;
  let gestorToken: string;
  let recepcaoToken: string;
  let servicoId: number;
  let clienteId: number;

  beforeAll(async () => {
    salaoId = await createTestSalao();
    await seedHorarioPadrao(salaoId);
    const gestor = await createTestUsuario(salaoId, 'gestor');
    gestorId = gestor.id;
    gestorToken = signTestToken({ id: gestor.id, tenantId: salaoId, papel: 'gestor' });
    const recepcao = await createTestUsuario(salaoId, 'recepcao');
    recepcaoToken = signTestToken({ id: recepcao.id, tenantId: salaoId, papel: 'recepcao' });
    servicoId = await createTestServico(salaoId);
    clienteId = await createTestCliente(salaoId);
  });

  afterAll(async () => {
    await destroyTestSalao(salaoId);
  });

  const criarProfissional = async (email = `prof.${Date.now()}.${Math.random().toString(36).slice(2, 6)}@teste.com`) => {
    const res = await request(app)
      .post('/api/equipe')
      .set('Authorization', `Bearer ${gestorToken}`)
      .send({ nome: 'Paula Removível', email, papel: 'profissional', comissaoPercentual: 40 });
    expect(res.status).toBe(201);
    await queryWithTenant(
      salaoId,
      `INSERT INTO servicos_profissionais (salao_id, servico_id, profissional_id) VALUES ($1, $2, $3)`,
      [salaoId, servicoId, res.body.profissionalId]
    );
    return res.body as { id: number; profissionalId: number; email: string; senhaTemporaria: string };
  };

  const agendar = async (profissionalId: number, inicio: Date, status = 'confirmado') => {
    const fim = new Date(inicio.getTime() + 30 * 60_000);
    const {
      rows: [a],
    } = await queryWithTenant(
      salaoId,
      `INSERT INTO agendamentos (salao_id, cliente_id, servico_id, profissional_id, inicio, fim, valor, status)
       VALUES ($1, $2, $3, $4, $5, $6, 50, $7) RETURNING id`,
      [salaoId, clienteId, servicoId, profissionalId, inicio, fim, status]
    );
    return a.id as number;
  };

  const remover = (id: number, token = gestorToken) =>
    request(app).delete(`/api/equipe/${id}`).set('Authorization', `Bearer ${token}`);

  it('is gestor-only', async () => {
    const p = await criarProfissional();
    expect((await remover(p.id, recepcaoToken)).status).toBe(403);
    const profToken = signTestToken({ id: p.id, tenantId: salaoId, papel: 'profissional' });
    expect((await remover(p.id, profToken)).status).toBe(403);
  });

  it('deletes a profissional with no history for real', async () => {
    const p = await criarProfissional();
    const res = await remover(p.id);
    expect(res.status).toBe(200);
    expect(res.body.resultado).toBe('excluido');

    const { rows } = await pool.query('SELECT id FROM usuarios WHERE id = $1', [p.id]);
    expect(rows).toHaveLength(0);
    const links = await queryWithTenant(salaoId, 'SELECT 1 FROM servicos_profissionais WHERE profissional_id = $1', [
      p.profissionalId,
    ]);
    expect(links.rows).toHaveLength(0);
  });

  it('refuses while the profissional has upcoming agendamentos, listing them', async () => {
    const p = await criarProfissional();
    const amanha = new Date(Date.now() + 24 * 3600_000);
    const futuroId = await agendar(p.profissionalId, amanha);
    // a cancelled one doesn't count
    await agendar(p.profissionalId, new Date(amanha.getTime() + 2 * 3600_000), 'cancelado');

    const res = await remover(p.id);
    expect(res.status).toBe(409);
    expect(res.body.agendamentosFuturos).toHaveLength(1);
    expect(res.body.agendamentosFuturos[0].id).toBe(futuroId);

    // still there, untouched
    const lista = await request(app).get('/api/equipe').set('Authorization', `Bearer ${gestorToken}`);
    expect(lista.body.some((m: any) => m.id === p.id)).toBe(true);
  });

  it('refuses while one of their atendimentos is in an aberta comanda', async () => {
    const p = await criarProfissional();
    const {
      rows: [comanda],
    } = await queryWithTenant(salaoId, `INSERT INTO comandas (salao_id, cliente_id) VALUES ($1, $2) RETURNING id`, [
      salaoId,
      clienteId,
    ]);
    await queryWithTenant(
      salaoId,
      `INSERT INTO comanda_itens (salao_id, comanda_id, servico_id, profissional_id, valor) VALUES ($1, $2, $3, $4, 50)`,
      [salaoId, comanda.id, servicoId, p.profissionalId]
    );
    const res = await remover(p.id);
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/comanda aberta/);
  });

  it('archives a profissional with history: login stops, they leave Equipe and the Agenda, records keep them', async () => {
    const p = await criarProfissional();
    const passadoId = await agendar(p.profissionalId, new Date(Date.now() - 3 * 24 * 3600_000), 'concluido');
    const {
      rows: [comanda],
    } = await queryWithTenant(
      salaoId,
      `INSERT INTO comandas (salao_id, cliente_id, status, valor_total) VALUES ($1, $2, 'fechada', 50) RETURNING id`,
      [salaoId, clienteId]
    );
    const {
      rows: [item],
    } = await queryWithTenant(
      salaoId,
      `INSERT INTO comanda_itens (salao_id, comanda_id, servico_id, profissional_id, valor) VALUES ($1, $2, $3, $4, 50) RETURNING id`,
      [salaoId, comanda.id, servicoId, p.profissionalId]
    );
    await queryWithTenant(
      salaoId,
      `INSERT INTO comissoes (salao_id, profissional_id, comanda_item_id, valor) VALUES ($1, $2, $3, 20)`,
      [salaoId, p.profissionalId, item.id]
    );

    const res = await remover(p.id);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ resultado: 'arquivado', comissoesPendentes: 20 });

    const login = await request(app).post('/api/auth/login').send({ email: p.email, senha: p.senhaTemporaria });
    expect(login.status).toBe(401);

    const equipe = await request(app).get('/api/equipe').set('Authorization', `Bearer ${gestorToken}`);
    expect(equipe.body.some((m: any) => m.id === p.id)).toBe(false);

    const profs = await request(app).get('/api/profissionais').set('Authorization', `Bearer ${gestorToken}`);
    expect(profs.body.some((x: any) => x.id === p.profissionalId)).toBe(false);

    // The old agendamento still shows who did it.
    const ag = await request(app).get(`/api/agendamentos/${passadoId}`).set('Authorization', `Bearer ${gestorToken}`);
    expect(ag.status).toBe(200);
    expect(ag.body.profissional.nome).toBe('Paula Removível');

    // They leave Financeiro, comissão pendente included: not in Receita's
    // comissões list nor in the Dashboard's "comissão a pagar".
    const receita = await request(app).get('/api/receita').set('Authorization', `Bearer ${gestorToken}`);
    expect(receita.body.comissoes.some((c: any) => c.profissionalId === p.profissionalId)).toBe(false);
    const atencao = await request(app).get('/api/dashboard').set('Authorization', `Bearer ${gestorToken}`);
    expect(atencao.status).toBe(200);
    expect(atencao.body.atencaoAgora.comissoesPendentes.total).toBe(0);

    // A second remove is a 404, and editing them is too.
    expect((await remover(p.id)).status).toBe(404);
    const edit = await request(app).put(`/api/equipe/${p.id}`).set('Authorization', `Bearer ${gestorToken}`).send({ ativo: true });
    expect(edit.status).toBe(404);
  });

  it('a removed profissional takes no new agendamentos', async () => {
    const p = await criarProfissional();
    await agendar(p.profissionalId, new Date(Date.now() - 5 * 24 * 3600_000), 'concluido');
    expect((await remover(p.id)).status).toBe(200);

    const dia = new Date(Date.now() + 2 * 24 * 3600_000);
    dia.setHours(10, 0, 0, 0);
    const res = await request(app)
      .post('/api/agendamentos')
      .set('Authorization', `Bearer ${gestorToken}`)
      .send({ clienteId, servicoId, profissionalId: p.profissionalId, inicio: dia.toISOString() });
    expect(res.status).toBeGreaterThanOrEqual(400);
  });

  it('frees the e-mail so the same person can be added back later', async () => {
    const email = `volta.${Date.now()}@teste.com`;
    const p = await criarProfissional(email);
    await agendar(p.profissionalId, new Date(Date.now() - 5 * 24 * 3600_000), 'concluido');
    expect((await remover(p.id)).body.resultado).toBe('arquivado');

    const de_novo = await criarProfissional(email);
    const login = await request(app).post('/api/auth/login').send({ email, senha: de_novo.senhaTemporaria });
    expect(login.status).toBe(200);
    expect(login.body.usuario.id).toBe(de_novo.id);
  });

  it('only removes profissionais, never the gestor themself', async () => {
    expect((await remover(gestorId)).status).toBe(400);
    const recepcao = await createTestUsuario(salaoId, 'recepcao');
    expect((await remover(recepcao.id)).status).toBe(400);
  });

  it("can't remove another salão's profissional", async () => {
    const outroSalao = await createTestSalao();
    try {
      const outro = await createTestUsuario(outroSalao, 'profissional');
      expect((await remover(outro.id)).status).toBe(404);
    } finally {
      await destroyTestSalao(outroSalao);
    }
  });
});
