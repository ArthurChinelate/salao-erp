import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { app } from '../src/app';
import { pool, queryWithTenant } from '../src/config/db';
import {
  createTestSalao,
  destroyTestSalao,
  createTestUsuario,
  signTestToken,
  createTestCliente,
  createTestServico,
  createTestProfissional,
} from './helpers/tenant';

describe('preço a partir de', () => {
  let salaoId: number;
  let slug: string;
  let gestorToken: string;
  let clienteId: number;
  let profissionalId: number;
  let aPartirDeId: number;

  beforeAll(async () => {
    salaoId = await createTestSalao();
    await pool.query(`UPDATE saloes SET pagina_publicada = true WHERE id = $1`, [salaoId]);
    slug = (await pool.query('SELECT slug FROM saloes WHERE id = $1', [salaoId])).rows[0].slug;
    const gestor = await createTestUsuario(salaoId, 'gestor');
    gestorToken = signTestToken({ id: gestor.id, tenantId: salaoId, papel: 'gestor' });
    const profissionalUsuario = await createTestUsuario(salaoId, 'profissional');
    profissionalId = await createTestProfissional(salaoId, profissionalUsuario.id, { comissaoPercentual: 40 });
    clienteId = await createTestCliente(salaoId);

    const criado = await request(app)
      .post('/api/servicos')
      .set('Authorization', `Bearer ${gestorToken}`)
      .send({ nomeMostra: 'Mechas', nomeConsulta: 'Mechas', duracaoMinutos: 120, valor: 200, aPartirDe: true });
    expect(criado.status).toBe(201);
    expect(criado.body).toMatchObject({ a_partir_de: true, sob_consulta: false, valor: '200.00' });
    aPartirDeId = criado.body.id;
  });

  afterAll(async () => {
    await destroyTestSalao(salaoId);
  });

  it('refuses a serviço that is both sob consulta and a partir de', async () => {
    const res = await request(app)
      .post('/api/servicos')
      .set('Authorization', `Bearer ${gestorToken}`)
      .send({ nomeMostra: 'X', nomeConsulta: 'X', duracaoMinutos: 30, valor: 10, aPartirDe: true, sobConsulta: true });
    expect(res.status).toBe(400);
  });

  it('switching to sob consulta turns a partir de off', async () => {
    const criado = await request(app)
      .post('/api/servicos')
      .set('Authorization', `Bearer ${gestorToken}`)
      .send({ nomeMostra: 'Y', nomeConsulta: 'Y', duracaoMinutos: 30, valor: 10, aPartirDe: true });
    const res = await request(app)
      .put(`/api/servicos/${criado.body.id}`)
      .set('Authorization', `Bearer ${gestorToken}`)
      .send({ sobConsulta: true });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ sob_consulta: true, a_partir_de: false });
  });

  it('sends the starting price with aPartirDe to the public page', async () => {
    const res = await request(app).get(`/api/public/saloes/${slug}`);
    const servico = res.body.servicos.find((s: any) => s.id === aPartirDeId);
    expect(servico).toMatchObject({ valor: 200, aPartirDe: true, sobConsulta: false });
  });

  const abrirComanda = async (servicoId: number) => {
    const {
      rows: [ag],
    } = await queryWithTenant(
      salaoId,
      `INSERT INTO agendamentos (salao_id, cliente_id, servico_id, profissional_id, inicio, fim, valor)
       VALUES ($1, $2, $3, $4, now(), now() + interval '120 minutes', 200) RETURNING id`,
      [salaoId, clienteId, servicoId, profissionalId]
    );
    const criada = await request(app)
      .post('/api/comandas')
      .set('Authorization', `Bearer ${gestorToken}`)
      .send({ agendamentoId: ag.id });
    const detalhe = await request(app).get(`/api/comandas/${criada.body.id}`).set('Authorization', `Bearer ${gestorToken}`);
    return detalhe.body;
  };

  it('lets the comanda raise the price, never below the starting one', async () => {
    const comanda = await abrirComanda(aPartirDeId);
    expect(comanda.itens[0].servico).toMatchObject({ aPartirDe: true, valorMinimo: '200.00' });
    expect(comanda.valorTotal).toBe('200.00');

    const abaixo = await request(app)
      .patch(`/api/comandas/${comanda.id}/itens/${comanda.itens[0].id}/valor`)
      .set('Authorization', `Bearer ${gestorToken}`)
      .send({ valor: 150 });
    expect(abaixo.status).toBe(400);
    expect(abaixo.body.error).toContain('a partir de');

    const acima = await request(app)
      .patch(`/api/comandas/${comanda.id}/itens/${comanda.itens[0].id}/valor`)
      .set('Authorization', `Bearer ${gestorToken}`)
      .send({ valor: 320 });
    expect(acima.status).toBe(200);

    const depois = await request(app).get(`/api/comandas/${comanda.id}`).set('Authorization', `Bearer ${gestorToken}`);
    expect(depois.body.valorTotal).toBe('320.00');
    const fechar = await request(app)
      .post(`/api/comandas/${comanda.id}/fechar`)
      .set('Authorization', `Bearer ${gestorToken}`)
      .send({
        forma: 'dinheiro',
        valorConfirmado: 320,
        itens: depois.body.itens.map((i: any) => ({ itemId: i.id, semProdutos: true, produtos: [] })),
      });
    expect(fechar.status).toBe(200);
    const fechada = await request(app).get(`/api/comandas/${comanda.id}`).set('Authorization', `Bearer ${gestorToken}`);
    expect(fechada.body.itens[0].comissao.valor).toBe('128.00');
  });
});
