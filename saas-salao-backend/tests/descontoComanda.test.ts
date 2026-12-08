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
import { ratearDesconto } from '../src/comandas/desconto';

describe('ratearDesconto', () => {
  it('splits in proportion to each item and always adds up to the desconto', () => {
    expect(ratearDesconto([8000, 3000], 1100)).toEqual([800, 300]);
    expect(ratearDesconto([100, 100, 100], 100)).toEqual([34, 33, 33]);
    const partes = ratearDesconto([3333, 6667, 1], 999);
    expect(partes.reduce((a, b) => a + b, 0)).toBe(999);
  });

  it('never gives an item more than its valor, and handles no desconto / empty bill', () => {
    expect(ratearDesconto([5000, 0], 9999)).toEqual([5000, 0]);
    expect(ratearDesconto([5000, 3000], 0)).toEqual([0, 0]);
    expect(ratearDesconto([0, 0], 500)).toEqual([0, 0]);
  });
});

describe('desconto na comanda', () => {
  let salaoId: number;
  let gestorToken: string;
  let recepcaoToken: string;
  let profissionalToken: string;
  let clienteId: number;
  let corteId: number;
  let escovaId: number;
  let anaId: number;
  let biaId: number;

  beforeAll(async () => {
    salaoId = await createTestSalao();
    const gestor = await createTestUsuario(salaoId, 'gestor');
    gestorToken = signTestToken({ id: gestor.id, tenantId: salaoId, papel: 'gestor' });
    const recepcao = await createTestUsuario(salaoId, 'recepcao');
    recepcaoToken = signTestToken({ id: recepcao.id, tenantId: salaoId, papel: 'recepcao' });

    const ana = await createTestUsuario(salaoId, 'profissional');
    profissionalToken = signTestToken({ id: ana.id, tenantId: salaoId, papel: 'profissional' });
    anaId = await createTestProfissional(salaoId, ana.id, { comissaoPercentual: 40 });
    const bia = await createTestUsuario(salaoId, 'profissional');
    biaId = await createTestProfissional(salaoId, bia.id, { comissaoPercentual: 50 });

    clienteId = await createTestCliente(salaoId);
    corteId = await createTestServico(salaoId, { nome: 'Corte', valor: 80 });
    escovaId = await createTestServico(salaoId, { nome: 'Escova', valor: 30 });
  });

  afterAll(async () => {
    await destroyTestSalao(salaoId);
  });

  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

  // A comanda for a confirmado agendamento (Corte R$80 with Ana) plus an
  // Escova R$30 with Bia: subtotal R$110.
  async function criarComanda() {
    const {
      rows: [ag],
    } = await queryWithTenant(
      salaoId,
      `INSERT INTO agendamentos (salao_id, cliente_id, servico_id, profissional_id, inicio, fim, valor)
       VALUES ($1, $2, $3, $4, now(), now() + interval '30 minutes', 80) RETURNING id`,
      [salaoId, clienteId, corteId, anaId]
    );
    const criada = await request(app).post('/api/comandas').set(auth(recepcaoToken)).send({ agendamentoId: ag.id });
    await request(app)
      .post(`/api/comandas/${criada.body.id}/itens`)
      .set(auth(recepcaoToken))
      .send({ servicoId: escovaId, profissionalId: biaId });
    return criada.body.id as number;
  }

  async function corpoFechamento(comandaId: number, valorConfirmado?: number) {
    const { body } = await request(app).get(`/api/comandas/${comandaId}`).set(auth(recepcaoToken));
    return {
      forma: 'dinheiro',
      valorConfirmado: valorConfirmado ?? Number(body.valorTotal),
      itens: body.itens.map((i: any) => ({ itemId: i.id, semProdutos: true, produtos: [] })),
    };
  }

  it('a % desconto lowers the total, is split across itens, and commissions are on the discounted valor', async () => {
    const comandaId = await criarComanda();

    const dado = await request(app)
      .put(`/api/comandas/${comandaId}/desconto`)
      .set(auth(recepcaoToken))
      .send({ tipo: 'percentual', valor: 10 });
    expect(dado.status).toBe(200);

    const aberta = await request(app).get(`/api/comandas/${comandaId}`).set(auth(recepcaoToken));
    expect(aberta.body.subtotal).toBe('110.00');
    expect(aberta.body.desconto).toEqual({ tipo: 'percentual', valor: '10.00', total: '11.00' });
    expect(aberta.body.valorTotal).toBe('99.00');
    expect(aberta.body.itens.map((i: any) => i.desconto)).toEqual(['8.00', '3.00']);

    // The client pays the discounted total, not the subtotal.
    const cheio = await request(app)
      .post(`/api/comandas/${comandaId}/fechar`)
      .set(auth(recepcaoToken))
      .send(await corpoFechamento(comandaId, 110));
    expect(cheio.status).toBe(400);

    const fechada = await request(app)
      .post(`/api/comandas/${comandaId}/fechar`)
      .set(auth(recepcaoToken))
      .send(await corpoFechamento(comandaId));
    expect(fechada.status).toBe(200);

    const detalhe = await request(app).get(`/api/comandas/${comandaId}`).set(auth(recepcaoToken));
    expect(detalhe.body.pagamento.valor).toBe('99.00');
    expect(detalhe.body.itens.map((i: any) => i.desconto)).toEqual(['8.00', '3.00']);
    // Ana: 40% of (80 - 8) = 28.80; Bia: 50% of (30 - 3) = 13.50.
    // The comissão is only sent to the gestor.
    expect(detalhe.body.itens.every((i: any) => !('comissao' in i))).toBe(true);
    const doGestor = await request(app).get(`/api/comandas/${comandaId}`).set(auth(gestorToken));
    expect(doGestor.body.itens.map((i: any) => i.comissao.valor)).toEqual(['28.80', '13.50']);

    // Financeiro → Fechamentos sums valorTotal, which is the discounted one.
    const lista = await request(app).get('/api/comandas').query({ status: 'fechada' }).set(auth(recepcaoToken));
    expect(lista.body.find((c: any) => c.id === comandaId).valorTotal).toBe('99.00');

    // Once closed, the desconto can't change (reabrir first).
    const depois = await request(app)
      .put(`/api/comandas/${comandaId}/desconto`)
      .set(auth(recepcaoToken))
      .send({ tipo: null });
    expect(depois.status).toBe(400);
  });

  it('a R$ desconto is capped at the subtotal, can be removed, and is refused at fechamento if it outgrew the bill', async () => {
    const comandaId = await criarComanda();

    const demais = await request(app)
      .put(`/api/comandas/${comandaId}/desconto`)
      .set(auth(recepcaoToken))
      .send({ tipo: 'valor', valor: 110.01 });
    expect(demais.status).toBe(400);

    await request(app)
      .put(`/api/comandas/${comandaId}/desconto`)
      .set(auth(recepcaoToken))
      .send({ tipo: 'valor', valor: 50 });
    let detalhe = await request(app).get(`/api/comandas/${comandaId}`).set(auth(recepcaoToken));
    expect(detalhe.body.valorTotal).toBe('60.00');

    await request(app)
      .put(`/api/comandas/${comandaId}/desconto`)
      .set(auth(recepcaoToken))
      .send({ tipo: null });
    detalhe = await request(app).get(`/api/comandas/${comandaId}`).set(auth(recepcaoToken));
    expect(detalhe.body.desconto).toBeNull();
    expect(detalhe.body.valorTotal).toBe('110.00');

    // R$50 off, then the R$80 item leaves: R$50 is now more than the R$30 bill.
    await request(app)
      .put(`/api/comandas/${comandaId}/desconto`)
      .set(auth(recepcaoToken))
      .send({ tipo: 'valor', valor: 50 });
    const corte = detalhe.body.itens.find((i: any) => i.servico.id === corteId);
    await request(app).delete(`/api/comandas/${comandaId}/itens/${corte.id}`).set(auth(recepcaoToken));
    const fechar = await request(app)
      .post(`/api/comandas/${comandaId}/fechar`)
      .set(auth(recepcaoToken))
      .send(await corpoFechamento(comandaId, 0));
    expect(fechar.status).toBe(400);
    expect(fechar.body.error).toMatch(/maior que o subtotal/);
  });

  it('a desconto on one serviço only lowers that item and that profissional\'s commission, and combines with the comanda\'s', async () => {
    const comandaId = await criarComanda();
    let detalhe = await request(app).get(`/api/comandas/${comandaId}`).set(auth(recepcaoToken));
    const [corte, escova] = detalhe.body.itens;

    const demais = await request(app)
      .put(`/api/comandas/${comandaId}/itens/${corte.id}/desconto`)
      .set(auth(recepcaoToken))
      .send({ tipo: 'valor', valor: 80.01 });
    expect(demais.status).toBe(400);
    const semPermissao = await request(app)
      .put(`/api/comandas/${comandaId}/itens/${corte.id}/desconto`)
      .set(auth(profissionalToken))
      .send({ tipo: 'percentual', valor: 25 });
    expect(semPermissao.status).toBe(403);

    // 25% off the Corte only: R$80 -> R$60, Escova untouched.
    const dado = await request(app)
      .put(`/api/comandas/${comandaId}/itens/${corte.id}/desconto`)
      .set(auth(recepcaoToken))
      .send({ tipo: 'percentual', valor: 25 });
    expect(dado.status).toBe(200);
    detalhe = await request(app).get(`/api/comandas/${comandaId}`).set(auth(recepcaoToken));
    expect(detalhe.body.subtotal).toBe('90.00');
    expect(detalhe.body.valorTotal).toBe('90.00');
    expect(detalhe.body.itens[0].descontoProprio).toEqual({ tipo: 'percentual', valor: '25.00', total: '20.00' });
    expect(detalhe.body.itens.map((i: any) => i.desconto)).toEqual(['20.00', '0.00']);

    // Plus 10% off the whole comanda (R$9), split 60:30 over the net itens.
    await request(app)
      .put(`/api/comandas/${comandaId}/desconto`)
      .set(auth(recepcaoToken))
      .send({ tipo: 'percentual', valor: 10 });
    detalhe = await request(app).get(`/api/comandas/${comandaId}`).set(auth(recepcaoToken));
    expect(detalhe.body.valorTotal).toBe('81.00');
    expect(detalhe.body.itens.map((i: any) => i.desconto)).toEqual(['26.00', '3.00']);

    const fechada = await request(app)
      .post(`/api/comandas/${comandaId}/fechar`)
      .set(auth(recepcaoToken))
      .send(await corpoFechamento(comandaId));
    expect(fechada.status).toBe(200);
    detalhe = await request(app).get(`/api/comandas/${comandaId}`).set(auth(recepcaoToken));
    expect(detalhe.body.pagamento.valor).toBe('81.00');
    expect(detalhe.body.itens.map((i: any) => i.desconto)).toEqual(['26.00', '3.00']);
    // Ana: 40% of (80 - 26) = 21.60; Bia: 50% of (30 - 3) = 13.50.
    detalhe = await request(app).get(`/api/comandas/${comandaId}`).set(auth(gestorToken));
    expect(detalhe.body.itens.map((i: any) => i.comissao.valor)).toEqual(['21.60', '13.50']);

    const depois = await request(app)
      .put(`/api/comandas/${comandaId}/itens/${escova.id}/desconto`)
      .set(auth(recepcaoToken))
      .send({ tipo: 'valor', valor: 5 });
    expect(depois.status).toBe(400);
  });

  it('removing a serviço\'s desconto, or the item itself, puts the total back', async () => {
    const comandaId = await criarComanda();
    let detalhe = await request(app).get(`/api/comandas/${comandaId}`).set(auth(recepcaoToken));
    const [corte, escova] = detalhe.body.itens;
    await request(app)
      .put(`/api/comandas/${comandaId}/itens/${escova.id}/desconto`)
      .set(auth(recepcaoToken))
      .send({ tipo: 'valor', valor: 10 });
    detalhe = await request(app).get(`/api/comandas/${comandaId}`).set(auth(recepcaoToken));
    expect(detalhe.body.valorTotal).toBe('100.00');

    await request(app)
      .put(`/api/comandas/${comandaId}/itens/${escova.id}/desconto`)
      .set(auth(recepcaoToken))
      .send({ tipo: null });
    detalhe = await request(app).get(`/api/comandas/${comandaId}`).set(auth(recepcaoToken));
    expect(detalhe.body.itens[1].descontoProprio).toBeNull();
    expect(detalhe.body.valorTotal).toBe('110.00');

    await request(app)
      .put(`/api/comandas/${comandaId}/itens/${corte.id}/desconto`)
      .set(auth(recepcaoToken))
      .send({ tipo: 'valor', valor: 30 });
    await request(app).delete(`/api/comandas/${comandaId}/itens/${corte.id}`).set(auth(recepcaoToken));
    detalhe = await request(app).get(`/api/comandas/${comandaId}`).set(auth(recepcaoToken));
    expect(detalhe.body.valorTotal).toBe('30.00');
  });

  it('rejects invalid descontos and profissionais', async () => {
    const comandaId = await criarComanda();
    const casos = [
      { tipo: 'percentual', valor: 101 },
      { tipo: 'percentual', valor: 0 },
      { tipo: 'valor', valor: -5 },
      { tipo: 'brinde', valor: 5 },
    ];
    for (const corpo of casos) {
      const res = await request(app).put(`/api/comandas/${comandaId}/desconto`).set(auth(gestorToken)).send(corpo);
      expect(res.status).toBe(400);
    }
    const semPermissao = await request(app)
      .put(`/api/comandas/${comandaId}/desconto`)
      .set(auth(profissionalToken))
      .send({ tipo: 'percentual', valor: 10 });
    expect(semPermissao.status).toBe(403);
  });

  it('Receita do mês and the Dashboard receita subtract descontos given at fechamento', async () => {
    const receitaAntes = (await request(app).get('/api/receita').set(auth(gestorToken))).body.receita;
    const comandaId = await criarComanda();
    await request(app)
      .put(`/api/comandas/${comandaId}/desconto`)
      .set(auth(recepcaoToken))
      .send({ tipo: 'valor', valor: 20 });
    // Booked R$80 counts as receita as soon as it's confirmado.
    expect((await request(app).get('/api/receita').set(auth(gestorToken))).body.receita).toBe(receitaAntes + 80);

    await request(app)
      .post(`/api/comandas/${comandaId}/fechar`)
      .set(auth(recepcaoToken))
      .send(await corpoFechamento(comandaId));
    expect((await request(app).get('/api/receita').set(auth(gestorToken))).body.receita).toBe(receitaAntes + 60);
  });

  it('reabrir keeps the desconto, and closing again regenerates the discounted commissions', async () => {
    const comandaId = await criarComanda();
    await request(app)
      .put(`/api/comandas/${comandaId}/desconto`)
      .set(auth(recepcaoToken))
      .send({ tipo: 'percentual', valor: 50 });
    await request(app).post(`/api/comandas/${comandaId}/fechar`).set(auth(recepcaoToken)).send(await corpoFechamento(comandaId));

    const reaberta = await request(app).post(`/api/comandas/${comandaId}/reabrir`).set(auth(gestorToken));
    expect(reaberta.status).toBe(200);
    const aberta = await request(app).get(`/api/comandas/${comandaId}`).set(auth(gestorToken));
    expect(aberta.body.valorTotal).toBe('55.00');

    const refechada = await request(app)
      .post(`/api/comandas/${comandaId}/fechar`)
      .set(auth(recepcaoToken))
      .send(await corpoFechamento(comandaId));
    expect(refechada.status).toBe(200);
    const { rows } = await queryWithTenant(
      salaoId,
      `SELECT cm.valor FROM comissoes cm JOIN comanda_itens ci ON ci.id = cm.comanda_item_id
       WHERE ci.comanda_id = $1 ORDER BY ci.id`,
      [comandaId]
    );
    // Ana: 40% of 40 = 16; Bia: 50% of 15 = 7.50.
    expect(rows.map((r) => r.valor)).toEqual(['16.00', '7.50']);
  });
});
