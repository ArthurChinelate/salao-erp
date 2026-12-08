import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { app } from '../src/app';
import {
  createTestSalao,
  destroyTestSalao,
  createTestUsuario,
  signTestToken,
  createTestServico,
  createTestProduto,
} from './helpers/tenant';

describe('estoque (produtos + vínculo com serviços)', () => {
  let salaoId: number;
  let gestorToken: string;
  let profissionalToken: string;

  beforeAll(async () => {
    salaoId = await createTestSalao();
    const gestor = await createTestUsuario(salaoId, 'gestor');
    gestorToken = signTestToken({ id: gestor.id, tenantId: salaoId, papel: 'gestor' });

    const profissionalUsuario = await createTestUsuario(salaoId, 'profissional');
    profissionalToken = signTestToken({ id: profissionalUsuario.id, tenantId: salaoId, papel: 'profissional' });
  });

  afterAll(async () => {
    await destroyTestSalao(salaoId);
  });

  it('creates, lists and updates a produto', async () => {
    const criado = await request(app)
      .post('/api/estoque')
      .set('Authorization', `Bearer ${gestorToken}`)
      .send({ nome: 'Tinta Loiro 7.0', unidade: 'ml', quantidadeAtual: 500, quantidadeMinima: 50 });
    expect(criado.status).toBe(201);
    expect(criado.body.quantidade_atual).toBe('500.00');

    const listado = await request(app).get('/api/estoque').set('Authorization', `Bearer ${gestorToken}`);
    expect(listado.body.map((p: any) => p.id)).toContain(criado.body.id);

    const atualizado = await request(app)
      .put(`/api/estoque/${criado.body.id}`)
      .set('Authorization', `Bearer ${gestorToken}`)
      .send({ quantidadeAtual: 480 });
    expect(atualizado.status).toBe(200);
    expect(atualizado.body.quantidade_atual).toBe('480.00');
  });

  it('deactivating a produto removes it from the default listing but keeps it with incluirInativos', async () => {
    const criado = await request(app)
      .post('/api/estoque')
      .set('Authorization', `Bearer ${gestorToken}`)
      .send({ nome: 'Descartável', quantidadeAtual: 10, quantidadeMinima: 2 });

    const desativar = await request(app)
      .delete(`/api/estoque/${criado.body.id}`)
      .set('Authorization', `Bearer ${gestorToken}`);
    expect(desativar.status).toBe(204);

    const semInativos = await request(app).get('/api/estoque').set('Authorization', `Bearer ${gestorToken}`);
    expect(semInativos.body.map((p: any) => p.id)).not.toContain(criado.body.id);

    const comInativos = await request(app)
      .get('/api/estoque')
      .query({ incluirInativos: 'true' })
      .set('Authorization', `Bearer ${gestorToken}`);
    expect(comInativos.body.map((p: any) => p.id)).toContain(criado.body.id);
  });

  it('is blocked for a profissional (route-level RBAC: gestor/recepcao only for writes)', async () => {
    const res = await request(app)
      .post('/api/estoque')
      .set('Authorization', `Bearer ${profissionalToken}`)
      .send({ nome: 'Removedor' });
    expect(res.status).toBe(403);
  });

  it('links multiple produtos to a serviço and lists them back', async () => {
    const servicoId = await createTestServico(salaoId, { nome: 'Coloração' });
    const tintaId = await createTestProduto(salaoId, { nome: 'Tinta', unidade: 'ml' });
    const oxidanteId = await createTestProduto(salaoId, { nome: 'Oxidante', unidade: 'ml' });

    const vincular = await request(app)
      .put(`/api/servicos/${servicoId}/produtos`)
      .set('Authorization', `Bearer ${gestorToken}`)
      .send({
        produtos: [
          { produtoId: tintaId, quantidadeConsumida: 60 },
          { produtoId: oxidanteId, quantidadeConsumida: 40 },
        ],
      });
    expect(vincular.status).toBe(204);

    const listado = await request(app)
      .get(`/api/servicos/${servicoId}/produtos`)
      .set('Authorization', `Bearer ${gestorToken}`);
    expect(listado.body).toHaveLength(2);
    const porNome = Object.fromEntries(listado.body.map((p: any) => [p.nome, Number(p.quantidade_consumida)]));
    expect(porNome['Tinta']).toBe(60);
    expect(porNome['Oxidante']).toBe(40);
  });

  it('rejects an invalid produtoId when linking to a serviço', async () => {
    const servicoId = await createTestServico(salaoId, { nome: 'Escova' });
    const res = await request(app)
      .put(`/api/servicos/${servicoId}/produtos`)
      .set('Authorization', `Bearer ${gestorToken}`)
      .send({ produtos: [{ produtoId: 999999, quantidadeConsumida: 10 }] });
    expect(res.status).toBe(400);
  });

  it('rejects a produtos entry missing quantidadeConsumida', async () => {
    const servicoId = await createTestServico(salaoId, { nome: 'Hidratação' });
    const produtoId = await createTestProduto(salaoId);
    const res = await request(app)
      .put(`/api/servicos/${servicoId}/produtos`)
      .set('Authorization', `Bearer ${gestorToken}`)
      .send({ produtos: [{ produtoId }] });
    expect(res.status).toBe(400);
  });

  describe('movimentações', () => {
    let recepcaoToken: string;

    beforeAll(async () => {
      const recepcao = await createTestUsuario(salaoId, 'recepcao', { nome: 'Juliana Recepção' });
      recepcaoToken = signTestToken({ id: recepcao.id, tenantId: salaoId, papel: 'recepcao' });
    });

    const novoProduto = async (quantidadeAtual: number) =>
      (
        await request(app)
          .post('/api/estoque')
          .set('Authorization', `Bearer ${gestorToken}`)
          .send({ nome: `Shampoo ${Math.random()}`, unidade: 'un', quantidadeAtual, quantidadeMinima: 2 })
      ).body.id as number;

    const historico = async (produtoId: number) =>
      (
        await request(app)
          .get('/api/estoque/movimentacoes')
          .query({ produtoId })
          .set('Authorization', `Bearer ${recepcaoToken}`)
      ).body;

    const movimentar = (produtoId: number, body: object, token = recepcaoToken) =>
      request(app).post(`/api/estoque/${produtoId}/movimentacoes`).set('Authorization', `Bearer ${token}`).send(body);

    it('creating a produto with stock logs an "Estoque inicial" entrada', async () => {
      const id = await novoProduto(10);
      const lista = await historico(id);
      expect(lista).toHaveLength(1);
      expect(lista[0]).toMatchObject({ tipo: 'entrada', quantidade: 10, saldoApos: 10, observacao: 'Estoque inicial' });

      const semEstoque = await novoProduto(0);
      expect(await historico(semEstoque)).toHaveLength(0);
    });

    it('entrada, saída and ajuste move the saldo and are listed newest first with who did it', async () => {
      const id = await novoProduto(10);

      const entrada = await movimentar(id, { tipo: 'entrada', quantidade: 5, observacao: '  Compra NF 123 ' });
      expect(entrada.status).toBe(201);
      expect(Number(entrada.body.quantidade_atual)).toBe(15);

      const saida = await movimentar(id, { tipo: 'saida', quantidade: 3, observacao: 'Frasco quebrado' });
      expect(Number(saida.body.quantidade_atual)).toBe(12);

      const ajuste = await movimentar(id, { tipo: 'ajuste', quantidade: 11 });
      expect(Number(ajuste.body.quantidade_atual)).toBe(11);

      const lista = await historico(id);
      expect(lista.map((m: any) => [m.tipo, m.quantidade, m.saldoApos])).toEqual([
        ['ajuste', -1, 11],
        ['saida', -3, 12],
        ['entrada', 5, 15],
        ['entrada', 10, 10],
      ]);
      expect(lista[1].observacao).toBe('Frasco quebrado');
      expect(lista[2].observacao).toBe('Compra NF 123');
      expect(lista[0].usuarioNome).toBe('Juliana Recepção');
    });

    it('rejects a saída larger than the saldo, an invalid tipo/quantidade and a no-op ajuste, leaving stock untouched', async () => {
      const id = await novoProduto(4);

      expect((await movimentar(id, { tipo: 'saida', quantidade: 5 })).status).toBe(400);
      expect((await movimentar(id, { tipo: 'consumo', quantidade: 1 })).status).toBe(400);
      expect((await movimentar(id, { tipo: 'entrada', quantidade: 0 })).status).toBe(400);
      expect((await movimentar(id, { tipo: 'entrada', quantidade: 'abc' })).status).toBe(400);
      expect((await movimentar(id, { tipo: 'ajuste', quantidade: -1 })).status).toBe(400);
      expect((await movimentar(id, { tipo: 'ajuste', quantidade: 4 })).status).toBe(400);
      expect((await movimentar(999999, { tipo: 'entrada', quantidade: 1 })).status).toBe(404);

      expect(await historico(id)).toHaveLength(1);
      const produtos = await request(app).get('/api/estoque').set('Authorization', `Bearer ${gestorToken}`);
      expect(Number(produtos.body.find((p: any) => p.id === id).quantidade_atual)).toBe(4);
    });

    it('editing quantidadeAtual through PUT is logged as an ajuste', async () => {
      const id = await novoProduto(8);
      await request(app).put(`/api/estoque/${id}`).set('Authorization', `Bearer ${gestorToken}`).send({ quantidadeAtual: 6 });
      const lista = await historico(id);
      expect(lista[0]).toMatchObject({ tipo: 'ajuste', quantidade: -2, saldoApos: 6 });
    });

    it('concurrent saídas cannot take the saldo below zero', async () => {
      const id = await novoProduto(5);
      const respostas = await Promise.all(
        Array.from({ length: 5 }, () => movimentar(id, { tipo: 'saida', quantidade: 2 }))
      );
      expect(respostas.filter((r) => r.status === 201)).toHaveLength(2);
      const produtos = await request(app).get('/api/estoque').set('Authorization', `Bearer ${gestorToken}`);
      expect(Number(produtos.body.find((p: any) => p.id === id).quantidade_atual)).toBe(1);
    });

    it('is gestor/recepção only and scoped to the salão', async () => {
      const id = await novoProduto(3);
      expect((await movimentar(id, { tipo: 'entrada', quantidade: 1 }, profissionalToken)).status).toBe(403);
      const lista = await request(app)
        .get('/api/estoque/movimentacoes')
        .set('Authorization', `Bearer ${profissionalToken}`);
      expect(lista.status).toBe(403);

      const outroSalao = await createTestSalao();
      try {
        const outroGestor = await createTestUsuario(outroSalao, 'gestor');
        const outroToken = signTestToken({ id: outroGestor.id, tenantId: outroSalao, papel: 'gestor' });
        expect((await movimentar(id, { tipo: 'entrada', quantidade: 1 }, outroToken)).status).toBe(404);
        const outraLista = await request(app)
          .get('/api/estoque/movimentacoes')
          .set('Authorization', `Bearer ${outroToken}`);
        expect(outraLista.body).toEqual([]);
      } finally {
        await destroyTestSalao(outroSalao);
      }
    });
  });
});
