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

describe('clientes', () => {
  let salaoId: number;
  let gestorToken: string;

  beforeAll(async () => {
    salaoId = await createTestSalao();
    const gestor = await createTestUsuario(salaoId, 'gestor');
    gestorToken = signTestToken({ id: gestor.id, tenantId: salaoId, papel: 'gestor' });
  });

  afterAll(async () => {
    await destroyTestSalao(salaoId);
  });

  it('creates a cliente and finds it via busca', async () => {
    const criado = await request(app)
      .post('/api/clientes')
      .set('Authorization', `Bearer ${gestorToken}`)
      .send({ nome: 'Fulana de Tal', telefone: '11988887777' });
    expect(criado.status).toBe(201);

    const encontrada = await request(app)
      .get('/api/clientes')
      .query({ busca: 'Fulana' })
      .set('Authorization', `Bearer ${gestorToken}`);
    expect(encontrada.body.map((c: any) => c.id)).toContain(criado.body.id);
  });

  it('rejects a duplicate telefone with 409', async () => {
    await request(app)
      .post('/api/clientes')
      .set('Authorization', `Bearer ${gestorToken}`)
      .send({ nome: 'Primeira', telefone: '11977776666' });

    const duplicada = await request(app)
      .post('/api/clientes')
      .set('Authorization', `Bearer ${gestorToken}`)
      .send({ nome: 'Segunda', telefone: '11977776666' });
    expect(duplicada.status).toBe(409);
  });

  it('updates a cliente, including atencaoEspecial', async () => {
    const criado = await request(app)
      .post('/api/clientes')
      .set('Authorization', `Bearer ${gestorToken}`)
      .send({ nome: 'Beltrana', telefone: '11966665555' });

    const atualizado = await request(app)
      .put(`/api/clientes/${criado.body.id}`)
      .set('Authorization', `Bearer ${gestorToken}`)
      .send({ atencaoEspecial: true });
    expect(atualizado.status).toBe(200);
    expect(atualizado.body.atencao_especial).toBe(true);
    expect(atualizado.body.nome).toBe('Beltrana'); // untouched fields preserved via COALESCE
  });

  it('GET /agendamentos?clienteId= only returns that client’s appointments', async () => {
    const servicoId = await createTestServico(salaoId);
    const profUsuario = await createTestUsuario(salaoId, 'profissional');
    const profissionalId = await createTestProfissional(salaoId, profUsuario.id);

    const clienteA = await createTestCliente(salaoId);
    const clienteB = await createTestCliente(salaoId);

    await queryWithTenant(
      salaoId,
      `INSERT INTO agendamentos (salao_id, cliente_id, servico_id, profissional_id, inicio, fim, valor)
       VALUES ($1, $2, $3, $4, now(), now() + interval '30 minutes', 50)`,
      [salaoId, clienteA, servicoId, profissionalId]
    );
    await queryWithTenant(
      salaoId,
      `INSERT INTO agendamentos (salao_id, cliente_id, servico_id, profissional_id, inicio, fim, valor)
       VALUES ($1, $2, $3, $4, now(), now() + interval '30 minutes', 50)`,
      [salaoId, clienteB, servicoId, profissionalId]
    );

    const res = await request(app)
      .get('/api/agendamentos')
      .query({ clienteId: clienteA })
      .set('Authorization', `Bearer ${gestorToken}`);
    expect(res.status).toBe(200);
    expect(res.body.length).toBeGreaterThan(0);
    expect(res.body.every((a: any) => a.cliente.id === clienteA)).toBe(true);
  });
});
