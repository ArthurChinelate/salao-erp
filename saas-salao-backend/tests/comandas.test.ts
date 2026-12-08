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
  createTestProduto,
  linkTestServicoProduto,
} from './helpers/tenant';
import { queryWithTenant } from '../src/config/db';

describe('comandas (PDV informativo)', () => {
  let salaoId: number;
  let gestorToken: string;
  let profissionalToken: string;
  let recepcaoToken: string;
  let clienteId: number;
  let servicoId: number;
  let profissionalId: number;

  beforeAll(async () => {
    salaoId = await createTestSalao();
    const gestor = await createTestUsuario(salaoId, 'gestor');
    gestorToken = signTestToken({ id: gestor.id, tenantId: salaoId, papel: 'gestor' });

    const recepcao = await createTestUsuario(salaoId, 'recepcao');
    recepcaoToken = signTestToken({ id: recepcao.id, tenantId: salaoId, papel: 'recepcao' });

    const profissionalUsuario = await createTestUsuario(salaoId, 'profissional');
    profissionalToken = signTestToken({ id: profissionalUsuario.id, tenantId: salaoId, papel: 'profissional' });
    profissionalId = await createTestProfissional(salaoId, profissionalUsuario.id, { comissaoPercentual: 40 });

    clienteId = await createTestCliente(salaoId);
    servicoId = await createTestServico(salaoId, { nome: 'Corte', valor: 80 });
  });

  afterAll(async () => {
    await destroyTestSalao(salaoId);
  });

  async function criarAgendamentoConfirmado() {
    const {
      rows: [ag],
    } = await queryWithTenant(
      salaoId,
      `INSERT INTO agendamentos (salao_id, cliente_id, servico_id, profissional_id, inicio, fim, valor)
       VALUES ($1, $2, $3, $4, now(), now() + interval '30 minutes', 80) RETURNING id`,
      [salaoId, clienteId, servicoId, profissionalId]
    );
    return ag.id as number;
  }

  // The fechar body a recepção sends after reviewing the comanda: confirms
  // its total and, per item, the produtos the serviço is linked to (or
  // "nenhum produto usado" when it has none).
  async function corpoFechamento(comandaId: number, forma: string) {
    const { body } = await request(app).get(`/api/comandas/${comandaId}`).set('Authorization', `Bearer ${gestorToken}`);
    return {
      forma,
      valorConfirmado: Number(body.valorTotal),
      itens: body.itens.map((i: any) => ({
        itemId: i.id,
        semProdutos: i.produtos.length === 0,
        produtos: i.produtos.map((p: any) => ({ produtoId: p.id, quantidade: Number(p.quantidadeConsumida) })),
      })),
    };
  }

  it('opening a comanda from an agendamento pre-fills it with the agendamento item and value', async () => {
    const agendamentoId = await criarAgendamentoConfirmado();

    const criada = await request(app)
      .post('/api/comandas')
      .set('Authorization', `Bearer ${gestorToken}`)
      .send({ agendamentoId });
    expect(criada.status).toBe(201);
    expect(criada.body.valorTotal).toBe('80.00');

    const encontrada = await request(app)
      .get('/api/comandas')
      .query({ agendamentoId })
      .set('Authorization', `Bearer ${gestorToken}`);
    expect(encontrada.body.map((c: any) => c.id)).toContain(criada.body.id);

    const detalhe = await request(app)
      .get(`/api/comandas/${criada.body.id}`)
      .set('Authorization', `Bearer ${gestorToken}`);
    expect(detalhe.body.itens).toHaveLength(1);
    expect(detalhe.body.itens[0].servico.id).toBe(servicoId);
  });

  it('adding an extra item increases valor_total', async () => {
    const agendamentoId = await criarAgendamentoConfirmado();
    const criada = await request(app)
      .post('/api/comandas')
      .set('Authorization', `Bearer ${gestorToken}`)
      .send({ agendamentoId });

    const produtoId = await createTestServico(salaoId, { nome: 'Escova', valor: 30 });
    const addItem = await request(app)
      .post(`/api/comandas/${criada.body.id}/itens`)
      .set('Authorization', `Bearer ${gestorToken}`)
      .send({ servicoId: produtoId, profissionalId });
    expect(addItem.status).toBe(201);

    const detalhe = await request(app)
      .get(`/api/comandas/${criada.body.id}`)
      .set('Authorization', `Bearer ${gestorToken}`);
    expect(detalhe.body.valorTotal).toBe('110.00');
    expect(detalhe.body.itens).toHaveLength(2);
  });

  it('removing an item takes it (and its produtos snapshot) off and lowers valor_total; refused once fechada', async () => {
    const agendamentoId = await criarAgendamentoConfirmado();
    const criada = await request(app)
      .post('/api/comandas')
      .set('Authorization', `Bearer ${gestorToken}`)
      .send({ agendamentoId });
    const comandaId = criada.body.id;

    const extraId = await createTestServico(salaoId, { nome: 'Hidratação', valor: 45 });
    const produtoId = await createTestProduto(salaoId, { nome: 'Máscara', quantidadeAtual: 100 });
    await queryWithTenant(
      salaoId,
      `INSERT INTO servico_produtos (salao_id, servico_id, produto_id, quantidade_consumida) VALUES ($1, $2, $3, 10)`,
      [salaoId, extraId, produtoId]
    );
    await request(app)
      .post(`/api/comandas/${comandaId}/itens`)
      .set('Authorization', `Bearer ${gestorToken}`)
      .send({ servicoId: extraId, profissionalId });

    const antes = await request(app).get(`/api/comandas/${comandaId}`).set('Authorization', `Bearer ${gestorToken}`);
    expect(antes.body.valorTotal).toBe('125.00');
    const extra = antes.body.itens.find((i: any) => i.servico.id === extraId);

    const semPermissao = await request(app)
      .delete(`/api/comandas/${comandaId}/itens/${extra.id}`)
      .set('Authorization', `Bearer ${profissionalToken}`);
    expect(semPermissao.status).toBe(403);

    const removido = await request(app)
      .delete(`/api/comandas/${comandaId}/itens/${extra.id}`)
      .set('Authorization', `Bearer ${gestorToken}`);
    expect(removido.status).toBe(204);

    const depois = await request(app).get(`/api/comandas/${comandaId}`).set('Authorization', `Bearer ${gestorToken}`);
    expect(depois.body.valorTotal).toBe('80.00');
    expect(depois.body.itens.map((i: any) => i.id)).not.toContain(extra.id);
    const snapshot = await queryWithTenant(salaoId, `SELECT 1 FROM comanda_item_produtos WHERE comanda_item_id = $1`, [
      extra.id,
    ]);
    expect(snapshot.rows).toHaveLength(0);

    const deNovo = await request(app)
      .delete(`/api/comandas/${comandaId}/itens/${extra.id}`)
      .set('Authorization', `Bearer ${gestorToken}`);
    expect(deNovo.status).toBe(404);

    await request(app)
      .post(`/api/comandas/${comandaId}/fechar`)
      .set('Authorization', `Bearer ${gestorToken}`)
      .send(await corpoFechamento(comandaId, 'dinheiro'));
    const fechada = await request(app)
      .delete(`/api/comandas/${comandaId}/itens/${depois.body.itens[0].id}`)
      .set('Authorization', `Bearer ${gestorToken}`);
    expect(fechada.status).toBe(400);
  });

  it('fechar with dinheiro closes the comanda, generates commission, and marks the agendamento concluido', async () => {
    const agendamentoId = await criarAgendamentoConfirmado();
    const criada = await request(app)
      .post('/api/comandas')
      .set('Authorization', `Bearer ${gestorToken}`)
      .send({ agendamentoId });

    const fechar = await request(app)
      .post(`/api/comandas/${criada.body.id}/fechar`)
      .set('Authorization', `Bearer ${gestorToken}`)
      .send(await corpoFechamento(criada.body.id, 'dinheiro'));
    expect(fechar.status).toBe(200);

    const comandaCheck = await queryWithTenant(salaoId, `SELECT status FROM comandas WHERE id = $1`, [criada.body.id]);
    expect(comandaCheck.rows[0].status).toBe('fechada');

    const agendamentoCheck = await queryWithTenant(salaoId, `SELECT status FROM agendamentos WHERE id = $1`, [
      agendamentoId,
    ]);
    expect(agendamentoCheck.rows[0].status).toBe('concluido');

    const comissaoCheck = await queryWithTenant(
      salaoId,
      `SELECT valor FROM comissoes WHERE profissional_id = $1 ORDER BY id DESC LIMIT 1`,
      [profissionalId]
    );
    expect(Number(comissaoCheck.rows[0].valor)).toBeCloseTo(32, 2); // 80 * 40%

    const pagamentoCheck = await queryWithTenant(
      salaoId,
      `SELECT status FROM pagamentos WHERE comanda_id = $1`,
      [criada.body.id]
    );
    expect(pagamentoCheck.rows[0].status).toBe('confirmado');
  });

  it('fechar with pix leaves the pagamento aguardando_validacao until explicitly validated', async () => {
    const agendamentoId = await criarAgendamentoConfirmado();
    const criada = await request(app)
      .post('/api/comandas')
      .set('Authorization', `Bearer ${gestorToken}`)
      .send({ agendamentoId });
    await request(app)
      .post(`/api/comandas/${criada.body.id}/fechar`)
      .set('Authorization', `Bearer ${gestorToken}`)
      .send(await corpoFechamento(criada.body.id, 'pix'));

    const pendentes = await request(app)
      .get('/api/pagamentos')
      .query({ status: 'aguardando_validacao' })
      .set('Authorization', `Bearer ${gestorToken}`);
    const pagamento = pendentes.body.find((p: any) => p.cliente.origem === 'comanda' && p.cliente.id === criada.body.id);
    expect(pagamento).toBeTruthy();

    const validar = await request(app)
      .put(`/api/pagamentos/${pagamento.id}/validar`)
      .set('Authorization', `Bearer ${gestorToken}`);
    expect(validar.status).toBe(204);

    const check = await queryWithTenant(salaoId, `SELECT status FROM pagamentos WHERE id = $1`, [pagamento.id]);
    expect(check.rows[0].status).toBe('confirmado');
  });

  it('rejects fechar on an already-fechada comanda', async () => {
    const agendamentoId = await criarAgendamentoConfirmado();
    const criada = await request(app)
      .post('/api/comandas')
      .set('Authorization', `Bearer ${gestorToken}`)
      .send({ agendamentoId });
    await request(app)
      .post(`/api/comandas/${criada.body.id}/fechar`)
      .set('Authorization', `Bearer ${gestorToken}`)
      .send(await corpoFechamento(criada.body.id, 'dinheiro'));

    const segundaVez = await request(app)
      .post(`/api/comandas/${criada.body.id}/fechar`)
      .set('Authorization', `Bearer ${gestorToken}`)
      .send(await corpoFechamento(criada.body.id, 'dinheiro'));
    expect(segundaVez.status).toBe(400);
  });

  it('estoque (módulo Estoque): fechar a comanda deducts the produto quantities the serviço consumes, but opening/adding an item does not', async () => {
    const servicoColoracao = await createTestServico(salaoId, { nome: 'Coloração', valor: 120 });
    const tintaId = await createTestProduto(salaoId, { nome: 'Tinta X', quantidadeAtual: 500 });
    const oxidanteId = await createTestProduto(salaoId, { nome: 'Oxidante X', quantidadeAtual: 300 });
    await linkTestServicoProduto(salaoId, servicoColoracao, tintaId, 60);
    await linkTestServicoProduto(salaoId, servicoColoracao, oxidanteId, 40);

    const {
      rows: [ag],
    } = await queryWithTenant(
      salaoId,
      `INSERT INTO agendamentos (salao_id, cliente_id, servico_id, profissional_id, inicio, fim, valor)
       VALUES ($1, $2, $3, $4, now(), now() + interval '45 minutes', 120) RETURNING id`,
      [salaoId, clienteId, servicoColoracao, profissionalId]
    );

    const criada = await request(app)
      .post('/api/comandas')
      .set('Authorization', `Bearer ${gestorToken}`)
      .send({ agendamentoId: ag.id });
    expect(criada.status).toBe(201);

    // Opening the comanda (item inserted) must not touch estoque yet.
    const antesDoFechamento = await queryWithTenant(salaoId, `SELECT quantidade_atual FROM produtos WHERE id = $1`, [
      tintaId,
    ]);
    expect(Number(antesDoFechamento.rows[0].quantidade_atual)).toBe(500);

    await request(app)
      .post(`/api/comandas/${criada.body.id}/fechar`)
      .set('Authorization', `Bearer ${gestorToken}`)
      .send(await corpoFechamento(criada.body.id, 'dinheiro'));

    const tintaDepois = await queryWithTenant(salaoId, `SELECT quantidade_atual FROM produtos WHERE id = $1`, [tintaId]);
    expect(Number(tintaDepois.rows[0].quantidade_atual)).toBe(440); // 500 - 60
    const oxidanteDepois = await queryWithTenant(salaoId, `SELECT quantidade_atual FROM produtos WHERE id = $1`, [
      oxidanteId,
    ]);
    expect(Number(oxidanteDepois.rows[0].quantidade_atual)).toBe(260); // 300 - 40

    // Each deduction is logged as a 'consumo' movimentação tied to the comanda.
    const historico = await request(app)
      .get('/api/estoque/movimentacoes')
      .query({ produtoId: tintaId })
      .set('Authorization', `Bearer ${gestorToken}`);
    expect(historico.status).toBe(200);
    expect(historico.body).toHaveLength(1);
    expect(historico.body[0]).toMatchObject({
      tipo: 'consumo',
      quantidade: -60,
      saldoApos: 440,
      comanda: { id: criada.body.id },
    });
  });

  describe('excluir um fechamento pendente', () => {
    it('deletes an aberta comanda with its itens, and the agendamento can open a new one', async () => {
      const servicoComProduto = await createTestServico(salaoId, { nome: 'Hidratação', valor: 90 });
      const produtoId = await createTestProduto(salaoId, { quantidadeAtual: 50 });
      await linkTestServicoProduto(salaoId, servicoComProduto, produtoId, 10);
      const agendamentoId = await criarAgendamentoConfirmado();
      const criada = await request(app)
        .post('/api/comandas')
        .set('Authorization', `Bearer ${gestorToken}`)
        .send({ agendamentoId });
      await request(app)
        .post(`/api/comandas/${criada.body.id}/itens`)
        .set('Authorization', `Bearer ${gestorToken}`)
        .send({ servicoId: servicoComProduto, profissionalId });

      const excluida = await request(app)
        .delete(`/api/comandas/${criada.body.id}`)
        .set('Authorization', `Bearer ${gestorToken}`);
      expect(excluida.status).toBe(204);

      const pendentes = await request(app)
        .get('/api/comandas')
        .query({ status: 'aberta' })
        .set('Authorization', `Bearer ${gestorToken}`);
      expect(pendentes.body.map((c: any) => c.id)).not.toContain(criada.body.id);
      const itens = await queryWithTenant(salaoId, `SELECT 1 FROM comanda_itens WHERE comanda_id = $1`, [
        criada.body.id,
      ]);
      expect(itens.rows).toHaveLength(0);
      const produto = await queryWithTenant(salaoId, `SELECT quantidade_atual FROM produtos WHERE id = $1`, [produtoId]);
      expect(Number(produto.rows[0].quantidade_atual)).toBe(50);

      const novamente = await request(app)
        .post('/api/comandas')
        .set('Authorization', `Bearer ${gestorToken}`)
        .send({ agendamentoId });
      expect(novamente.status).toBe(201);
    });

    it('deletes a fechada comanda with its pagamento, and its agendamento goes back to confirmado', async () => {
      const agendamentoId = await criarAgendamentoConfirmado();
      const criada = await request(app)
        .post('/api/comandas')
        .set('Authorization', `Bearer ${gestorToken}`)
        .send({ agendamentoId });
      await request(app)
        .post(`/api/comandas/${criada.body.id}/fechar`)
        .set('Authorization', `Bearer ${gestorToken}`)
        .send(await corpoFechamento(criada.body.id, 'dinheiro'));

      const res = await request(app)
        .delete(`/api/comandas/${criada.body.id}`)
        .set('Authorization', `Bearer ${gestorToken}`);
      expect(res.status).toBe(204);
      const depois = await request(app).get(`/api/comandas/${criada.body.id}`).set('Authorization', `Bearer ${gestorToken}`);
      expect(depois.status).toBe(404);
      const pagamentos = await queryWithTenant(salaoId, `SELECT 1 FROM pagamentos WHERE comanda_id = $1`, [criada.body.id]);
      expect(pagamentos.rows).toHaveLength(0);
      const ag = await queryWithTenant(salaoId, `SELECT status FROM agendamentos WHERE id = $1`, [agendamentoId]);
      expect(ag.rows[0].status).toBe('confirmado');
    });

    it('answers 404 for an unknown comanda and 403 for a profissional', async () => {
      const inexistente = await request(app).delete('/api/comandas/999999999').set('Authorization', `Bearer ${gestorToken}`);
      expect(inexistente.status).toBe(404);

      const agendamentoId = await criarAgendamentoConfirmado();
      const criada = await request(app)
        .post('/api/comandas')
        .set('Authorization', `Bearer ${gestorToken}`)
        .send({ agendamentoId });
      const res = await request(app)
        .delete(`/api/comandas/${criada.body.id}`)
        .set('Authorization', `Bearer ${profissionalToken}`);
      expect(res.status).toBe(403);
    });
  });

  it('is blocked for a profissional (route-level RBAC: gestor/recepcao only)', async () => {
    const agendamentoId = await criarAgendamentoConfirmado();
    const res = await request(app)
      .post('/api/comandas')
      .set('Authorization', `Bearer ${profissionalToken}`)
      .send({ agendamentoId });
    expect(res.status).toBe(403);
  });
  it('concurrent fechar requests close the comanda exactly once', async () => {
    const produtoId = await createTestProduto(salaoId, { quantidadeAtual: 100 });
    const servicoComProduto = await createTestServico(salaoId, { nome: 'Coloração Corrida', valor: 100 });
    await linkTestServicoProduto(salaoId, servicoComProduto, produtoId, 10);

    const agendamentoId = await criarAgendamentoConfirmado();
    const criada = await request(app)
      .post('/api/comandas')
      .set('Authorization', `Bearer ${gestorToken}`)
      .send({ agendamentoId });
    await request(app)
      .post(`/api/comandas/${criada.body.id}/itens`)
      .set('Authorization', `Bearer ${gestorToken}`)
      .send({ servicoId: servicoComProduto, profissionalId });

    const corpo = await corpoFechamento(criada.body.id, 'dinheiro');
    const fechar = () =>
      request(app)
        .post(`/api/comandas/${criada.body.id}/fechar`)
        .set('Authorization', `Bearer ${gestorToken}`)
        .send(corpo);
    const respostas = await Promise.all(Array.from({ length: 10 }, fechar));
    expect(respostas.map((r) => r.status).sort()).toEqual([200, ...Array(9).fill(400)]);

    const pagamentos = await queryWithTenant(salaoId, `SELECT id FROM pagamentos WHERE comanda_id = $1`, [criada.body.id]);
    expect(pagamentos.rows).toHaveLength(1);
    const comissoes = await queryWithTenant(
      salaoId,
      `SELECT co.id FROM comissoes co JOIN comanda_itens ci ON ci.id = co.comanda_item_id WHERE ci.comanda_id = $1`,
      [criada.body.id]
    );
    expect(comissoes.rows).toHaveLength(2);
    const produto = await queryWithTenant(salaoId, `SELECT quantidade_atual FROM produtos WHERE id = $1`, [produtoId]);
    expect(Number(produto.rows[0].quantidade_atual)).toBe(90);
  });

  it('an item added concurrently with fechar never lands on a closed comanda', async () => {
    const agendamentoId = await criarAgendamentoConfirmado();
    const criada = await request(app)
      .post('/api/comandas')
      .set('Authorization', `Bearer ${gestorToken}`)
      .send({ agendamentoId });
    const corpo = await corpoFechamento(criada.body.id, 'dinheiro');

    const [fechada, adicionado] = await Promise.all([
      request(app).post(`/api/comandas/${criada.body.id}/fechar`).set('Authorization', `Bearer ${gestorToken}`).send(corpo),
      request(app)
        .post(`/api/comandas/${criada.body.id}/itens`)
        .set('Authorization', `Bearer ${gestorToken}`)
        .send({ servicoId, profissionalId }),
    ]);

    // Either fechar ran first (the add is refused), or the add ran first and
    // fechar is refused because the confirmed total and itens are stale.
    // Never both, and never a closed comanda with an unaccounted item.
    if (fechada.status === 200) {
      expect(adicionado.status).toBe(400);
      const { rows: itens } = await queryWithTenant(
        salaoId,
        `SELECT ci.id, co.id AS comissao_id FROM comanda_itens ci
         LEFT JOIN comissoes co ON co.comanda_item_id = ci.id WHERE ci.comanda_id = $1`,
        [criada.body.id]
      );
      expect(itens).toHaveLength(1);
      expect(itens[0].comissao_id).not.toBeNull();
    } else {
      expect(adicionado.status).toBe(201);
      expect(fechada.status).toBe(400);
      const { rows: [co] } = await queryWithTenant(salaoId, `SELECT status FROM comandas WHERE id = $1`, [criada.body.id]);
      expect(co.status).toBe('aberta');
    }
  });

  describe('conclusão exige o registro completo do atendimento', () => {
    async function abrirComProduto() {
      const servicoTinta = await createTestServico(salaoId, { nome: 'Tonalizante', valor: 90 });
      const tintaId = await createTestProduto(salaoId, { nome: 'Tonalizante Y', quantidadeAtual: 200 });
      await linkTestServicoProduto(salaoId, servicoTinta, tintaId, 30);
      const {
        rows: [ag],
      } = await queryWithTenant(
        salaoId,
        `INSERT INTO agendamentos (salao_id, cliente_id, servico_id, profissional_id, inicio, fim, valor)
         VALUES ($1, $2, $3, $4, now() - interval '1 hour', now(), 90) RETURNING id, inicio`,
        [salaoId, clienteId, servicoTinta, profissionalId]
      );
      const criada = await request(app)
        .post('/api/comandas')
        .set('Authorization', `Bearer ${gestorToken}`)
        .send({ agendamentoId: ag.id });
      return { comandaId: criada.body.id as number, agendamento: ag, tintaId };
    }

    const fechar = (comandaId: number, body: object) =>
      request(app).post(`/api/comandas/${comandaId}/fechar`).set('Authorization', `Bearer ${gestorToken}`).send(body);

    it('rejects when an item has neither produtos nor "nenhum produto usado", and leaves estoque untouched', async () => {
      const { comandaId, tintaId } = await abrirComProduto();
      const corpo = await corpoFechamento(comandaId, 'dinheiro');

      const semDeclaracao = await fechar(comandaId, { ...corpo, itens: [] });
      expect(semDeclaracao.status).toBe(400);
      expect(semDeclaracao.body.error).toMatch(/Nenhum produto usado/);

      const vazio = await fechar(comandaId, { ...corpo, itens: [{ itemId: corpo.itens[0].itemId, semProdutos: false, produtos: [] }] });
      expect(vazio.status).toBe(400);

      const ambos = await fechar(comandaId, { ...corpo, itens: [{ ...corpo.itens[0], semProdutos: true }] });
      expect(ambos.status).toBe(400);

      const semItens = await fechar(comandaId, { forma: 'dinheiro', valorConfirmado: corpo.valorConfirmado });
      expect(semItens.status).toBe(400);

      const { rows } = await queryWithTenant(salaoId, `SELECT status FROM comandas WHERE id = $1`, [comandaId]);
      expect(rows[0].status).toBe('aberta');
      const { rows: [pr] } = await queryWithTenant(salaoId, `SELECT quantidade_atual FROM produtos WHERE id = $1`, [tintaId]);
      expect(Number(pr.quantidade_atual)).toBe(200);
    });

    it('rejects a missing or wrong valorConfirmado', async () => {
      const { comandaId } = await abrirComProduto();
      const corpo = await corpoFechamento(comandaId, 'cartao');

      const { valorConfirmado: _omitido, ...semValor } = corpo;
      expect((await fechar(comandaId, semValor)).status).toBe(400);

      const errado = await fechar(comandaId, { ...corpo, valorConfirmado: 80 });
      expect(errado.status).toBe(400);
      expect(errado.body.error).toMatch(/não confere/);
    });

    it('deducts the quantities actually confirmed (not the serviço default) and records sem_produtos', async () => {
      const { comandaId, tintaId, agendamento } = await abrirComProduto();
      const extraId = await createTestProduto(salaoId, { nome: 'Máscara Z', quantidadeAtual: 50 });
      const corpo = await corpoFechamento(comandaId, 'dinheiro');

      const ok = await fechar(comandaId, {
        ...corpo,
        itens: [
          {
            itemId: corpo.itens[0].itemId,
            semProdutos: false,
            produtos: [
              { produtoId: tintaId, quantidade: 45 },
              { produtoId: extraId, quantidade: 5 },
            ],
          },
        ],
      });
      expect(ok.status).toBe(200);

      const { rows: [tinta] } = await queryWithTenant(salaoId, `SELECT quantidade_atual FROM produtos WHERE id = $1`, [tintaId]);
      expect(Number(tinta.quantidade_atual)).toBe(155); // 200 - 45, not the default 30
      const { rows: [extra] } = await queryWithTenant(salaoId, `SELECT quantidade_atual FROM produtos WHERE id = $1`, [extraId]);
      expect(Number(extra.quantidade_atual)).toBe(45);

      const detalhe = await request(app).get(`/api/comandas/${comandaId}`).set('Authorization', `Bearer ${gestorToken}`);
      expect(detalhe.body.cliente.id).toBe(clienteId);
      expect(new Date(detalhe.body.agendadoPara).getTime()).toBe(new Date(agendamento.inicio).getTime());
      expect(detalhe.body.pagamento.valor).toBe('90.00');
      const [item] = detalhe.body.itens;
      expect(item.semProdutos).toBe(false);
      expect(item.profissional.id).toBe(profissionalId);
      expect(item.produtos.map((p: any) => [p.id, Number(p.quantidadeConsumida)])).toEqual(
        expect.arrayContaining([
          [tintaId, 45],
          [extraId, 5],
        ])
      );
      expect(item.comissao).toEqual({ valor: '36.00', percentual: '40.00' }); // 90 * 40%
      expect(item.profissional.comissaoPercentual).toBe('40.00');

      // Recepção runs the same comanda but never receives the comissão.
      const daRecepcao = await request(app).get(`/api/comandas/${comandaId}`).set('Authorization', `Bearer ${recepcaoToken}`);
      expect(daRecepcao.status).toBe(200);
      const [itemRecepcao] = daRecepcao.body.itens;
      expect(itemRecepcao.profissional).toEqual({ id: profissionalId, nome: expect.any(String) });
      expect(itemRecepcao).not.toHaveProperty('comissao');
      expect(JSON.stringify(daRecepcao.body)).not.toMatch(/comiss/i);
    });

    it('"nenhum produto usado" closes without touching estoque, even on a serviço that normally consumes produtos', async () => {
      const { comandaId, tintaId } = await abrirComProduto();
      const corpo = await corpoFechamento(comandaId, 'dinheiro');
      const ok = await fechar(comandaId, { ...corpo, itens: [{ itemId: corpo.itens[0].itemId, semProdutos: true, produtos: [] }] });
      expect(ok.status).toBe(200);

      const { rows: [pr] } = await queryWithTenant(salaoId, `SELECT quantidade_atual FROM produtos WHERE id = $1`, [tintaId]);
      expect(Number(pr.quantidade_atual)).toBe(200);
      const detalhe = await request(app).get(`/api/comandas/${comandaId}`).set('Authorization', `Bearer ${gestorToken}`);
      expect(detalhe.body.itens[0].semProdutos).toBe(true);
      expect(detalhe.body.itens[0].produtos).toEqual([]);
    });

    it('rejects a comanda with no agendamento, and one whose agendamento was cancelled', async () => {
      const avulsa = await request(app).post('/api/comandas').set('Authorization', `Bearer ${gestorToken}`).send({ clienteId });
      await request(app)
        .post(`/api/comandas/${avulsa.body.id}/itens`)
        .set('Authorization', `Bearer ${gestorToken}`)
        .send({ servicoId, profissionalId });
      const semAgendamento = await fechar(avulsa.body.id, await corpoFechamento(avulsa.body.id, 'dinheiro'));
      expect(semAgendamento.status).toBe(400);
      expect(semAgendamento.body.error).toMatch(/agendamento/);

      const { comandaId, agendamento } = await abrirComProduto();
      await queryWithTenant(salaoId, `UPDATE agendamentos SET status = 'cancelado' WHERE id = $1`, [agendamento.id]);
      const cancelado = await fechar(comandaId, await corpoFechamento(comandaId, 'dinheiro'));
      expect(cancelado.status).toBe(400);
      expect(cancelado.body.error).toMatch(/cancelado/);
    });

    it('rejects a produto from another salão', async () => {
      const outroSalao = await createTestSalao();
      try {
        const alheio = await createTestProduto(outroSalao, { quantidadeAtual: 10 });
        const { comandaId } = await abrirComProduto();
        const corpo = await corpoFechamento(comandaId, 'dinheiro');
        const res = await fechar(comandaId, {
          ...corpo,
          itens: [{ itemId: corpo.itens[0].itemId, semProdutos: false, produtos: [{ produtoId: alheio, quantidade: 1 }] }],
        });
        expect(res.status).toBe(400);
      } finally {
        await destroyTestSalao(outroSalao);
      }
    });
  });
});
