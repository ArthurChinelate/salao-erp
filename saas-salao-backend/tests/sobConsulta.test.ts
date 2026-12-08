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

describe('preço sob consulta', () => {
  let salaoId: number;
  let slug: string;
  let gestorToken: string;
  let clienteId: number;
  let profissionalId: number;
  let sobConsultaId: number;
  let corteId: number;

  beforeAll(async () => {
    salaoId = await createTestSalao();
    await pool.query(`UPDATE saloes SET pagina_publicada = true WHERE id = $1`, [salaoId]);
    slug = (await pool.query('SELECT slug FROM saloes WHERE id = $1', [salaoId])).rows[0].slug;
    const gestor = await createTestUsuario(salaoId, 'gestor');
    gestorToken = signTestToken({ id: gestor.id, tenantId: salaoId, papel: 'gestor' });
    const profissionalUsuario = await createTestUsuario(salaoId, 'profissional');
    profissionalId = await createTestProfissional(salaoId, profissionalUsuario.id, { comissaoPercentual: 40 });
    clienteId = await createTestCliente(salaoId);
    corteId = await createTestServico(salaoId, { nome: 'Corte', valor: 80 });

    const criado = await request(app)
      .post('/api/servicos')
      .set('Authorization', `Bearer ${gestorToken}`)
      .send({ nomeMostra: 'Maquiagem Artística', nomeConsulta: 'Maquiagem Artística', duracaoMinutos: 90, sobConsulta: true });
    expect(criado.status).toBe(201);
    expect(criado.body).toMatchObject({ sob_consulta: true, valor: '0.00' });
    sobConsultaId = criado.body.id;
  });

  afterAll(async () => {
    await destroyTestSalao(salaoId);
  });

  it('never sends a price for it to the public page', async () => {
    const res = await request(app).get(`/api/public/saloes/${slug}`);
    const servico = res.body.servicos.find((s: any) => s.id === sobConsultaId);
    expect(servico).toMatchObject({ valor: null, sobConsulta: true });
    expect(res.body.servicos.find((s: any) => s.id === corteId)).toMatchObject({ valor: 80, sobConsulta: false });
  });

  const abrirComanda = async (servicoId: number) => {
    const {
      rows: [ag],
    } = await queryWithTenant(
      salaoId,
      `INSERT INTO agendamentos (salao_id, cliente_id, servico_id, profissional_id, inicio, fim, valor)
       VALUES ($1, $2, $3, $4, now(), now() + interval '90 minutes', 0) RETURNING id`,
      [salaoId, clienteId, servicoId, profissionalId]
    );
    const criada = await request(app)
      .post('/api/comandas')
      .set('Authorization', `Bearer ${gestorToken}`)
      .send({ agendamentoId: ag.id });
    const detalhe = await request(app).get(`/api/comandas/${criada.body.id}`).set('Authorization', `Bearer ${gestorToken}`);
    return detalhe.body;
  };

  const fechar = (comanda: any, valorConfirmado: number) =>
    request(app)
      .post(`/api/comandas/${comanda.id}/fechar`)
      .set('Authorization', `Bearer ${gestorToken}`)
      .send({
        forma: 'dinheiro',
        valorConfirmado,
        itens: comanda.itens.map((i: any) => ({ itemId: i.id, semProdutos: true, produtos: [] })),
      });

  it('makes the comanda ask for the price before it closes', async () => {
    const comanda = await abrirComanda(sobConsultaId);
    expect(comanda.itens[0].servico.sobConsulta).toBe(true);

    const semValor = await fechar(comanda, 0);
    expect(semValor.status).toBe(400);
    expect(semValor.body.error).toContain('sob consulta');

    const definido = await request(app)
      .patch(`/api/comandas/${comanda.id}/itens/${comanda.itens[0].id}/valor`)
      .set('Authorization', `Bearer ${gestorToken}`)
      .send({ valor: 250 });
    expect(definido.status).toBe(200);

    const depois = await request(app).get(`/api/comandas/${comanda.id}`).set('Authorization', `Bearer ${gestorToken}`);
    expect(depois.body.valorTotal).toBe('250.00');
    expect((await fechar(depois.body, 250)).status).toBe(200);

    const fechada = await request(app).get(`/api/comandas/${comanda.id}`).set('Authorization', `Bearer ${gestorToken}`);
    expect(fechada.body.itens[0].comissao.valor).toBe('100.00');
  });

  it("doesn't let staff change the price of a fixed-price serviço", async () => {
    const comanda = await abrirComanda(corteId);
    const res = await request(app)
      .patch(`/api/comandas/${comanda.id}/itens/${comanda.itens[0].id}/valor`)
      .set('Authorization', `Bearer ${gestorToken}`)
      .send({ valor: 1 });
    expect(res.status).toBe(400);
  });
});
