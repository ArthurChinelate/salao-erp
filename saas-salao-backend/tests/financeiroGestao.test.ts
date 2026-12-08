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

// Financeiro is fully editable only by the gestão: reabrir/excluir
// fechamentos, corrigir/excluir registros de pagamento and corrigir/
// desfazer/excluir lançamentos de comissão. Recepção keeps reading and the
// day-to-day actions (fechar comanda, validar PIX); profissional has none.
describe('financeiro: edição só para gestão', () => {
  let salaoId: number;
  let gestorToken: string;
  let recepcaoToken: string;
  let profissionalToken: string;
  let clienteId: number;
  let servicoId: number;
  let profissionalId: number;
  let produtoId: number;

  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

  beforeAll(async () => {
    salaoId = await createTestSalao();
    const gestor = await createTestUsuario(salaoId, 'gestor');
    gestorToken = signTestToken({ id: gestor.id, tenantId: salaoId, papel: 'gestor' });
    const recepcao = await createTestUsuario(salaoId, 'recepcao');
    recepcaoToken = signTestToken({ id: recepcao.id, tenantId: salaoId, papel: 'recepcao' });
    const profissionalUsuario = await createTestUsuario(salaoId, 'profissional');
    profissionalToken = signTestToken({ id: profissionalUsuario.id, tenantId: salaoId, papel: 'profissional' });
    profissionalId = await createTestProfissional(salaoId, profissionalUsuario.id, { comissaoPercentual: 50 });

    clienteId = await createTestCliente(salaoId);
    servicoId = await createTestServico(salaoId, { nome: 'Coloração', valor: 100 });
    produtoId = await createTestProduto(salaoId, { quantidadeAtual: 100 });
    await linkTestServicoProduto(salaoId, servicoId, produtoId, 10);
  });

  afterAll(async () => {
    await destroyTestSalao(salaoId);
  });

  // A comanda closed by recepção through the real endpoints.
  async function fecharNovaComanda(forma = 'dinheiro') {
    const {
      rows: [ag],
    } = await queryWithTenant(
      salaoId,
      `INSERT INTO agendamentos (salao_id, cliente_id, servico_id, profissional_id, inicio, fim, valor)
       VALUES ($1, $2, $3, $4, now(), now() + interval '30 minutes', 100) RETURNING id`,
      [salaoId, clienteId, servicoId, profissionalId]
    );
    const criada = await request(app).post('/api/comandas').set(auth(recepcaoToken)).send({ agendamentoId: ag.id });
    const { body } = await request(app).get(`/api/comandas/${criada.body.id}`).set(auth(recepcaoToken));
    const fechada = await request(app)
      .post(`/api/comandas/${criada.body.id}/fechar`)
      .set(auth(recepcaoToken))
      .send({
        forma,
        valorConfirmado: Number(body.valorTotal),
        itens: body.itens.map((i: any) => ({
          itemId: i.id,
          semProdutos: false,
          produtos: i.produtos.map((p: any) => ({ produtoId: p.id, quantidade: Number(p.quantidadeConsumida) })),
        })),
      });
    expect(fechada.status).toBe(200);
    return { comandaId: criada.body.id as number, agendamentoId: ag.id as number };
  }

  const saldoProduto = async () =>
    Number((await queryWithTenant(salaoId, `SELECT quantidade_atual FROM produtos WHERE id = $1`, [produtoId])).rows[0].quantidade_atual);

  it('only gestor can reabrir a fechada comanda, which undoes pagamento, comissões and estoque baixa', async () => {
    const saldoAntes = await saldoProduto();
    const { comandaId, agendamentoId } = await fecharNovaComanda();
    expect(await saldoProduto()).toBe(saldoAntes - 10);

    expect((await request(app).post(`/api/comandas/${comandaId}/reabrir`).set(auth(recepcaoToken))).status).toBe(403);
    expect((await request(app).post(`/api/comandas/${comandaId}/reabrir`).set(auth(profissionalToken))).status).toBe(403);

    const res = await request(app).post(`/api/comandas/${comandaId}/reabrir`).set(auth(gestorToken));
    expect(res.status).toBe(200);

    const comanda = await request(app).get(`/api/comandas/${comandaId}`).set(auth(gestorToken));
    expect(comanda.body.status).toBe('aberta');
    expect(comanda.body.pagamento).toBeNull();
    expect(comanda.body.itens[0].comissao).toBeNull();
    expect(await saldoProduto()).toBe(saldoAntes);
    const ag = await queryWithTenant(salaoId, `SELECT status FROM agendamentos WHERE id = $1`, [agendamentoId]);
    expect(ag.rows[0].status).toBe('confirmado');

    // Reaberta, it can be closed again, and reopened again without
    // returning the consumo twice.
    const { body } = comanda;
    const refechada = await request(app)
      .post(`/api/comandas/${comandaId}/fechar`)
      .set(auth(recepcaoToken))
      .send({
        forma: 'cartao',
        valorConfirmado: Number(body.valorTotal),
        itens: body.itens.map((i: any) => ({
          itemId: i.id,
          semProdutos: false,
          produtos: i.produtos.map((p: any) => ({ produtoId: p.id, quantidade: Number(p.quantidadeConsumida) })),
        })),
      });
    expect(refechada.status).toBe(200);
    expect(await saldoProduto()).toBe(saldoAntes - 10);
    expect((await request(app).post(`/api/comandas/${comandaId}/reabrir`).set(auth(gestorToken))).status).toBe(200);
    expect(await saldoProduto()).toBe(saldoAntes);

    // And a reaberta comanda can be excluída (by the gestão only).
    expect((await request(app).delete(`/api/comandas/${comandaId}`).set(auth(recepcaoToken))).status).toBe(403);
    expect((await request(app).delete(`/api/comandas/${comandaId}`).set(auth(gestorToken))).status).toBe(204);
  });

  it('reabrir refuses a comanda whose comissão was already paid', async () => {
    const { comandaId } = await fecharNovaComanda();
    await request(app).put(`/api/receita/comissoes/${profissionalId}/pagar`).set(auth(gestorToken));

    const res = await request(app).post(`/api/comandas/${comandaId}/reabrir`).set(auth(gestorToken));
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/já foi paga/);
  });

  it('only gestor can edit or delete a registro de pagamento; recepção still validates PIX', async () => {
    const { comandaId } = await fecharNovaComanda('pix');
    const {
      rows: [pg],
    } = await queryWithTenant(salaoId, `SELECT id FROM pagamentos WHERE comanda_id = $1`, [comandaId]);

    expect((await request(app).patch(`/api/pagamentos/${pg.id}`).set(auth(recepcaoToken)).send({ forma: 'dinheiro' })).status).toBe(403);

    const editado = await request(app)
      .patch(`/api/pagamentos/${pg.id}`)
      .set(auth(gestorToken))
      .send({ forma: 'dinheiro', valor: 90, status: 'confirmado' });
    expect(editado.status).toBe(200);
    const depois = await queryWithTenant(salaoId, `SELECT forma, valor, status, validado_em FROM pagamentos WHERE id = $1`, [pg.id]);
    expect(depois.rows[0]).toMatchObject({ forma: 'dinheiro', valor: '90.00', status: 'confirmado' });
    expect(depois.rows[0].validado_em).not.toBeNull();

    // Back to aguardando: recepção validates it as usual.
    await request(app).patch(`/api/pagamentos/${pg.id}`).set(auth(gestorToken)).send({ forma: 'pix', status: 'aguardando_validacao' });
    expect((await request(app).put(`/api/pagamentos/${pg.id}/validar`).set(auth(recepcaoToken))).status).toBe(204);

    expect((await request(app).patch(`/api/pagamentos/${pg.id}`).set(auth(gestorToken)).send({ valor: -1 })).status).toBe(400);

    // Data e hora também são corrigíveis.
    expect(
      (await request(app).patch(`/api/pagamentos/${pg.id}`).set(auth(gestorToken)).send({ registradoEm: '2026-01-15T13:30:00Z' })).status
    ).toBe(200);
    const comData = await queryWithTenant(salaoId, `SELECT registrado_em FROM pagamentos WHERE id = $1`, [pg.id]);
    expect(new Date(comData.rows[0].registrado_em).toISOString()).toBe('2026-01-15T13:30:00.000Z');
    expect((await request(app).patch(`/api/pagamentos/${pg.id}`).set(auth(gestorToken)).send({ registradoEm: 'ontem' })).status).toBe(400);

    // A fechamento's registro can be deleted alone: the comanda stays fechada,
    // sem pagamento registrado.
    expect((await request(app).delete(`/api/pagamentos/${pg.id}`).set(auth(recepcaoToken))).status).toBe(403);
    expect((await request(app).delete(`/api/pagamentos/${pg.id}`).set(auth(gestorToken))).status).toBe(204);
    const comanda = await request(app).get(`/api/comandas/${comandaId}`).set(auth(gestorToken));
    expect(comanda.body.status).toBe('fechada');
    expect(comanda.body.pagamento).toBeNull();
    expect((await request(app).delete(`/api/pagamentos/${pg.id}`).set(auth(gestorToken))).status).toBe(404);
  });

  it('only gestor can delete a sinal', async () => {
    const {
      rows: [ag],
    } = await queryWithTenant(
      salaoId,
      `INSERT INTO agendamentos (salao_id, cliente_id, servico_id, profissional_id, inicio, fim, valor)
       VALUES ($1, $2, $3, $4, now() + interval '1 day', now() + interval '1 day 30 minutes', 100) RETURNING id`,
      [salaoId, clienteId, servicoId, profissionalId]
    );
    const {
      rows: [sinal],
    } = await queryWithTenant(
      salaoId,
      `INSERT INTO pagamentos (salao_id, tipo, agendamento_id, forma, valor) VALUES ($1, 'sinal', $2, 'dinheiro', 20) RETURNING id`,
      [salaoId, ag.id]
    );

    expect((await request(app).delete(`/api/pagamentos/${sinal.id}`).set(auth(recepcaoToken))).status).toBe(403);
    expect((await request(app).delete(`/api/pagamentos/${sinal.id}`).set(auth(gestorToken))).status).toBe(204);
    const restante = await queryWithTenant(salaoId, `SELECT 1 FROM pagamentos WHERE id = $1`, [sinal.id]);
    expect(restante.rows).toHaveLength(0);
  });

  it('lists comissões per profissional to gestão and recepção, but only gestor edits or deletes them', async () => {
    await fecharNovaComanda();

    const lista = await request(app).get(`/api/receita/comissoes/profissional/${profissionalId}`).set(auth(recepcaoToken));
    expect(lista.status).toBe(200);
    const pendente = lista.body.find((c: any) => c.status === 'pendente');
    expect(pendente).toMatchObject({ valor: '50.00', servico: 'Coloração' });

    expect((await request(app).get(`/api/receita/comissoes/profissional/${profissionalId}`).set(auth(profissionalToken))).status).toBe(403);
    expect((await request(app).patch(`/api/receita/comissoes/${pendente.id}`).set(auth(recepcaoToken)).send({ valor: 1 })).status).toBe(403);
    expect((await request(app).delete(`/api/receita/comissoes/${pendente.id}`).set(auth(recepcaoToken))).status).toBe(403);

    expect((await request(app).patch(`/api/receita/comissoes/${pendente.id}`).set(auth(gestorToken)).send({ valor: 45, status: 'pago' })).status).toBe(200);
    let row = (await queryWithTenant(salaoId, `SELECT valor, status, pago_em FROM comissoes WHERE id = $1`, [pendente.id])).rows[0];
    expect(row).toMatchObject({ valor: '45.00', status: 'pago' });
    expect(row.pago_em).not.toBeNull();

    // Desfazer o pagamento.
    await request(app).patch(`/api/receita/comissoes/${pendente.id}`).set(auth(gestorToken)).send({ status: 'pendente' });
    row = (await queryWithTenant(salaoId, `SELECT status, pago_em FROM comissoes WHERE id = $1`, [pendente.id])).rows[0];
    expect(row).toMatchObject({ status: 'pendente', pago_em: null });

    expect((await request(app).delete(`/api/receita/comissoes/${pendente.id}`).set(auth(gestorToken))).status).toBe(204);
    expect((await request(app).delete(`/api/receita/comissoes/${pendente.id}`).set(auth(gestorToken))).status).toBe(404);
  });

  it('only gestor can excluir a fechada comanda, which undoes pagamento, comissões and estoque baixa', async () => {
    const saldoAntes = await saldoProduto();
    const { comandaId, agendamentoId } = await fecharNovaComanda();
    expect(await saldoProduto()).toBe(saldoAntes - 10);

    expect((await request(app).delete(`/api/comandas/${comandaId}`).set(auth(recepcaoToken))).status).toBe(403);
    expect((await request(app).delete(`/api/comandas/${comandaId}`).set(auth(gestorToken))).status).toBe(204);

    expect(await saldoProduto()).toBe(saldoAntes);
    const restos = await queryWithTenant(
      salaoId,
      `SELECT (SELECT count(*) FROM pagamentos WHERE comanda_id = $1) AS pagamentos,
              (SELECT count(*) FROM comanda_itens WHERE comanda_id = $1) AS itens,
              (SELECT count(*) FROM estoque_movimentacoes WHERE comanda_id = $1) AS movs`,
      [comandaId]
    );
    expect(restos.rows[0]).toEqual({ pagamentos: '0', itens: '0', movs: '0' });
    const ag = await queryWithTenant(salaoId, `SELECT status FROM agendamentos WHERE id = $1`, [agendamentoId]);
    expect(ag.rows[0].status).toBe('confirmado');
  });

  describe('excluir um agendamento concluído', () => {
    it('only gestor can; it removes the whole atendimento with its comanda, sinais, comissões and estoque baixa', async () => {
      const saldoAntes = await saldoProduto();
      const { comandaId, agendamentoId } = await fecharNovaComanda();
      // A second serviço in the same atendimento, and a sinal.
      const {
        rows: [irmao],
      } = await queryWithTenant(
        salaoId,
        `INSERT INTO agendamentos (salao_id, cliente_id, servico_id, profissional_id, inicio, fim, valor, status, grupo_id)
         VALUES ($1, $2, $3, $4, now() + interval '30 minutes', now() + interval '1 hour', 100, 'concluido', $5) RETURNING id`,
        [salaoId, clienteId, servicoId, profissionalId, agendamentoId]
      );
      await queryWithTenant(salaoId, `UPDATE agendamentos SET grupo_id = $1 WHERE id = $1`, [agendamentoId]);
      await queryWithTenant(
        salaoId,
        `INSERT INTO pagamentos (salao_id, tipo, agendamento_id, forma, valor) VALUES ($1, 'sinal', $2, 'pix', 20)`,
        [salaoId, agendamentoId]
      );

      expect((await request(app).post(`/api/agendamentos/${irmao.id}/excluir`).set(auth(recepcaoToken))).status).toBe(403);
      expect((await request(app).post(`/api/agendamentos/${irmao.id}/excluir`).set(auth(profissionalToken))).status).toBe(403);
      expect((await request(app).post(`/api/agendamentos/${irmao.id}/excluir`).set(auth(gestorToken))).status).toBe(204);

      const restos = await queryWithTenant(
        salaoId,
        `SELECT (SELECT count(*) FROM agendamentos WHERE id = ANY($1::int[])) AS agendamentos,
                (SELECT count(*) FROM comandas WHERE id = $2) AS comandas,
                (SELECT count(*) FROM pagamentos WHERE agendamento_id = ANY($1::int[]) OR comanda_id = $2) AS pagamentos`,
        [[agendamentoId, irmao.id], comandaId]
      );
      expect(restos.rows[0]).toEqual({ agendamentos: '0', comandas: '0', pagamentos: '0' });
      expect(await saldoProduto()).toBe(saldoAntes);
    });

    it('refuses an agendamento that is not concluído, and one whose comissão was paid', async () => {
      const {
        rows: [confirmado],
      } = await queryWithTenant(
        salaoId,
        `INSERT INTO agendamentos (salao_id, cliente_id, servico_id, profissional_id, inicio, fim, valor)
         VALUES ($1, $2, $3, $4, now() + interval '2 days', now() + interval '2 days 30 minutes', 100) RETURNING id`,
        [salaoId, clienteId, servicoId, profissionalId]
      );
      const naoConcluido = await request(app).post(`/api/agendamentos/${confirmado.id}/excluir`).set(auth(gestorToken));
      expect(naoConcluido.status).toBe(400);
      expect((await request(app).post('/api/agendamentos/999999999/excluir').set(auth(gestorToken))).status).toBe(404);

      const { agendamentoId } = await fecharNovaComanda();
      await request(app).put(`/api/receita/comissoes/${profissionalId}/pagar`).set(auth(gestorToken));
      const pago = await request(app).post(`/api/agendamentos/${agendamentoId}/excluir`).set(auth(gestorToken));
      expect(pago.status).toBe(400);
      expect(pago.body.error).toMatch(/já foi paga/);
      const ainda = await queryWithTenant(salaoId, `SELECT status FROM agendamentos WHERE id = $1`, [agendamentoId]);
      expect(ainda.rows[0].status).toBe('concluido');
    });
  });
});
