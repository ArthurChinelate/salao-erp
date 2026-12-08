import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { app } from '../src/app';
import {
  createTestSalao,
  destroyTestSalao,
  createTestUsuario,
  signTestToken,
  createTestServico,
  createTestProfissional,
  createTestProduto,
  createTestCliente,
} from './helpers/tenant';
import { pool, queryWithTenant } from '../src/config/db';

describe('servicos', () => {
  let salaoId: number;
  let gestorToken: string;
  let profissionalToken: string;
  let profissionalId: number;

  beforeAll(async () => {
    salaoId = await createTestSalao();
    const gestor = await createTestUsuario(salaoId, 'gestor');
    gestorToken = signTestToken({ id: gestor.id, tenantId: salaoId, papel: 'gestor' });
    const prof = await createTestUsuario(salaoId, 'profissional');
    profissionalToken = signTestToken({ id: prof.id, tenantId: salaoId, papel: 'profissional' });
    profissionalId = await createTestProfissional(salaoId, prof.id);
  });

  afterAll(async () => {
    await destroyTestSalao(salaoId);
  });

  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

  it('creates a serviço and rejects missing required fields', async () => {
    const criado = await request(app)
      .post('/api/servicos')
      .set(auth(gestorToken))
      .send({ nome: 'Escova', duracaoMinutos: 45, valor: 60, tempoRetornoDias: 15 });
    expect(criado.status).toBe(201);
    expect(criado.body).toMatchObject({ nome: 'Escova', duracao_minutos: 45, tempo_retorno_dias: 15, ativo: true });

    const invalido = await request(app).post('/api/servicos').set(auth(gestorToken)).send({ nome: 'Sem valor' });
    expect(invalido.status).toBe(400);
  });

  it('is read-only for profissional', async () => {
    const lista = await request(app).get('/api/servicos').set(auth(profissionalToken));
    expect(lista.status).toBe(200);

    const criar = await request(app)
      .post('/api/servicos')
      .set(auth(profissionalToken))
      .send({ nome: 'X', duracaoMinutos: 30, valor: 10 });
    expect(criar.status).toBe(403);
  });

  it('updates with partial fields and deactivates/reactivates', async () => {
    const id = await createTestServico(salaoId, { nome: 'Manicure', valor: 30 });

    const atualizado = await request(app).put(`/api/servicos/${id}`).set(auth(gestorToken)).send({ valor: 35 });
    expect(atualizado.status).toBe(200);
    expect(Number(atualizado.body.valor)).toBe(35);
    expect(atualizado.body.nome).toBe('Manicure');

    await request(app).put(`/api/servicos/${id}`).set(auth(gestorToken)).send({ ativo: false });
    const ativos = await request(app).get('/api/servicos').set(auth(gestorToken));
    expect(ativos.body.map((s: any) => s.id)).not.toContain(id);
    const todos = await request(app).get('/api/servicos').query({ incluirInativos: 'true' }).set(auth(gestorToken));
    expect(todos.body.find((s: any) => s.id === id).ativo).toBe(false);

    await request(app).put(`/api/servicos/${id}`).set(auth(gestorToken)).send({ ativo: true });
    const reativados = await request(app).get('/api/servicos').set(auth(gestorToken));
    expect(reativados.body.map((s: any) => s.id)).toContain(id);

    expect((await request(app).put('/api/servicos/999999').set(auth(gestorToken)).send({ valor: 1 })).status).toBe(404);
  });

  it('keeps a nome de mostra and a nome de consulta, both defaulting to nome', async () => {
    const soNome = await request(app)
      .post('/api/servicos')
      .set(auth(gestorToken))
      .send({ nome: 'Hidratação', duracaoMinutos: 30, valor: 40 });
    expect(soNome.body).toMatchObject({ nome_mostra: 'Hidratação', nome_consulta: 'Hidratação', nome: 'Hidratação' });

    const criado = await request(app)
      .post('/api/servicos')
      .set(auth(gestorToken))
      .send({ nomeMostra: 'Corte com finalização', nomeConsulta: 'CORTE FEM + ESCOVA', duracaoMinutos: 60, valor: 90 });
    expect(criado.status).toBe(201);
    // Only the nome de mostra is shown, staff lists included.
    expect(criado.body).toMatchObject({ nome: 'Corte com finalização', nome_consulta: 'CORTE FEM + ESCOVA' });

    const editado = await request(app)
      .put(`/api/servicos/${criado.body.id}`)
      .set(auth(gestorToken))
      .send({ nomeMostra: 'Corte e escova' });
    expect(editado.body).toMatchObject({ nome_mostra: 'Corte e escova', nome_consulta: 'CORTE FEM + ESCOVA' });

    const semNome = await request(app).post('/api/servicos').set(auth(gestorToken)).send({ duracaoMinutos: 30, valor: 10 });
    expect(semNome.status).toBe(400);
  });

  it('deletes a serviço that was never used', async () => {
    const id = await createTestServico(salaoId, { nome: 'Nunca usado' });
    await request(app).put(`/api/servicos/${id}/profissionais`).set(auth(gestorToken)).send({ profissionalIds: [profissionalId] });

    const res = await request(app).delete(`/api/servicos/${id}`).set(auth(gestorToken));
    expect(res.status).toBe(200);
    expect(res.body.resultado).toBe('excluido');
    const { rows } = await queryWithTenant(salaoId, 'SELECT id FROM servicos WHERE id = $1', [id]);
    expect(rows).toHaveLength(0);
    expect((await request(app).delete(`/api/servicos/${id}`).set(auth(gestorToken))).status).toBe(404);
  });

  it('only archives a serviço with history, which stays on its old agendamentos', async () => {
    const id = await createTestServico(salaoId, { nome: 'Com histórico' });
    const clienteId = await createTestCliente(salaoId);
    await queryWithTenant(
      salaoId,
      `INSERT INTO agendamentos (salao_id, cliente_id, servico_id, profissional_id, inicio, fim, valor, status)
       VALUES ($1, $2, $3, $4, now() - interval '2 days', now() - interval '2 days' + interval '30 minutes', 50, 'concluido')`,
      [salaoId, clienteId, id, profissionalId]
    );

    const res = await request(app).delete(`/api/servicos/${id}`).set(auth(gestorToken));
    expect(res.status).toBe(200);
    expect(res.body.resultado).toBe('arquivado');

    const todos = await request(app).get('/api/servicos').query({ incluirInativos: 'true' }).set(auth(gestorToken));
    expect(todos.body.map((s: any) => s.id)).not.toContain(id);
    expect((await request(app).put(`/api/servicos/${id}`).set(auth(gestorToken)).send({ ativo: true })).status).toBe(404);

    const { rows } = await queryWithTenant(
      salaoId,
      'SELECT s.nome_consulta FROM agendamentos a JOIN servicos s ON s.id = a.servico_id WHERE a.servico_id = $1',
      [id]
    );
    expect(rows[0].nome_consulta).toBe('Com histórico');
  });

  it('recepção reads the catálogo but every write is refused', async () => {
    const recep = await createTestUsuario(salaoId, 'recepcao');
    const recepcaoToken = signTestToken({ id: recep.id, tenantId: salaoId, papel: 'recepcao' });
    const id = await createTestServico(salaoId);

    const lista = await request(app).get('/api/servicos').query({ incluirInativos: 'true' }).set(auth(recepcaoToken));
    expect(lista.status).toBe(200);
    expect(lista.body.some((s: { id: number }) => s.id === id)).toBe(true);
    expect((await request(app).get(`/api/servicos/${id}/profissionais`).set(auth(recepcaoToken))).status).toBe(200);
    expect((await request(app).get(`/api/servicos/${id}/produtos`).set(auth(recepcaoToken))).status).toBe(200);

    const corpo = { nomeMostra: 'X', nomeConsulta: 'X', duracaoMinutos: 30, valor: 10 };
    expect((await request(app).post('/api/servicos').set(auth(recepcaoToken)).send(corpo)).status).toBe(403);
    expect((await request(app).put(`/api/servicos/${id}`).set(auth(recepcaoToken)).send({ valor: 1 })).status).toBe(403);
    expect((await request(app).put(`/api/servicos/${id}/profissionais`).set(auth(recepcaoToken)).send({ profissionalIds: [] })).status).toBe(403);
    expect((await request(app).put(`/api/servicos/${id}/produtos`).set(auth(recepcaoToken)).send({ produtos: [] })).status).toBe(403);
    expect((await request(app).delete(`/api/servicos/${id}`).set(auth(recepcaoToken))).status).toBe(403);
  });

  it('is not removable by profissional', async () => {
    const id = await createTestServico(salaoId);
    expect((await request(app).delete(`/api/servicos/${id}`).set(auth(profissionalToken))).status).toBe(403);
  });

  it('replaces profissionais habilitados', async () => {
    const id = await createTestServico(salaoId);
    const res = await request(app)
      .put(`/api/servicos/${id}/profissionais`)
      .set(auth(gestorToken))
      .send({ profissionalIds: [profissionalId] });
    expect(res.status).toBe(204);

    const lista = await request(app).get(`/api/servicos/${id}/profissionais`).set(auth(gestorToken));
    expect(lista.body.map((p: any) => p.id)).toEqual([profissionalId]);
  });

  it('an invalid profissionalId is a 400 and leaves existing links untouched', async () => {
    const id = await createTestServico(salaoId);
    await request(app)
      .put(`/api/servicos/${id}/profissionais`)
      .set(auth(gestorToken))
      .send({ profissionalIds: [profissionalId] });

    const res = await request(app)
      .put(`/api/servicos/${id}/profissionais`)
      .set(auth(gestorToken))
      .send({ profissionalIds: [999999] });
    expect(res.status).toBe(400);

    const lista = await request(app).get(`/api/servicos/${id}/profissionais`).set(auth(gestorToken));
    expect(lista.body.map((p: any) => p.id)).toEqual([profissionalId]);
  });

  it('an invalid produtoId leaves existing produto links untouched', async () => {
    const id = await createTestServico(salaoId);
    const produtoId = await createTestProduto(salaoId);
    await request(app)
      .put(`/api/servicos/${id}/produtos`)
      .set(auth(gestorToken))
      .send({ produtos: [{ produtoId, quantidadeConsumida: 5 }] });

    const res = await request(app)
      .put(`/api/servicos/${id}/produtos`)
      .set(auth(gestorToken))
      .send({ produtos: [{ produtoId: 999999, quantidadeConsumida: 5 }] });
    expect(res.status).toBe(400);

    const lista = await request(app).get(`/api/servicos/${id}/produtos`).set(auth(gestorToken));
    expect(lista.body).toHaveLength(1);
  });
});

describe('serviços on the client view', () => {
  let salaoId: number;
  let slug: string;

  beforeAll(async () => {
    salaoId = await createTestSalao('Ordem');
    await pool.query('UPDATE saloes SET pagina_publicada = true WHERE id = $1', [salaoId]);
    slug = (await pool.query('SELECT slug FROM saloes WHERE id = $1', [salaoId])).rows[0].slug;

    const criar = (nomeMostra: string, nomeConsulta: string, categoria: string | null) =>
      queryWithTenant(
        salaoId,
        `INSERT INTO servicos (salao_id, nome_mostra, nome_consulta, categoria, duracao_minutos, valor)
         VALUES ($1, $2, $3, $4, 30, 50)`,
        [salaoId, nomeMostra, nomeConsulta, categoria]
      );
    await criar('Pedicure', 'A PEDI', 'Unhas');
    await criar('Avulso', 'B AVULSO', null);
    await criar('Escova', 'C ESCOVA', 'Cabelo');
    await criar('Álisamento', 'D ALIS', 'Cabelo');
    await criar('Manicure', 'E MANI', 'Unhas');
  });

  afterAll(async () => {
    await destroyTestSalao(salaoId);
  });

  it('shows the nome de mostra, ordered by categoria and then nome de consulta', async () => {
    const res = await request(app).get(`/api/public/saloes/${slug}`);
    expect(res.status).toBe(200);
    expect(res.body.servicos.map((s: any) => s.nome)).toEqual(['Escova', 'Álisamento', 'Pedicure', 'Manicure', 'Avulso']);
    // The internal name never reaches clients.
    expect(res.body.servicos[0]).not.toHaveProperty('nome_consulta');
  });
});

describe('serviços on staff lists', () => {
  let salaoId: number;
  let gestorToken: string;

  beforeAll(async () => {
    salaoId = await createTestSalao('Ordem equipe');
    const gestor = await createTestUsuario(salaoId, 'gestor');
    gestorToken = signTestToken({ id: gestor.id, tenantId: salaoId, papel: 'gestor' });
    const criar = (nomeMostra: string, nomeConsulta: string) =>
      queryWithTenant(
        salaoId,
        `INSERT INTO servicos (salao_id, nome_mostra, nome_consulta, duracao_minutos, valor) VALUES ($1, $2, $3, 30, 50)`,
        [salaoId, nomeMostra, nomeConsulta]
      );
    await criar('Finalização (curto)', 'Finalização 10');
    await criar('Zebra', 'Ácido');
    await criar('Finalização (longo)', 'Finalização 2');
    await criar('Corte', 'Corte');
  });

  afterAll(async () => {
    await destroyTestSalao(salaoId);
  });

  it('orders by nome de consulta (pt-BR, numbers by value) and names by nome de mostra', async () => {
    const res = await request(app).get('/api/servicos').set({ Authorization: `Bearer ${gestorToken}` });
    expect(res.status).toBe(200);
    expect(res.body.map((s: any) => s.nome)).toEqual(['Zebra', 'Corte', 'Finalização (longo)', 'Finalização (curto)']);
  });
});
