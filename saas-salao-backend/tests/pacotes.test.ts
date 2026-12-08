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

describe('pacotes de serviço', () => {
  let salaoId: number;
  let gestorToken: string;
  let recepcaoToken: string;
  let clienteId: number;
  let outraClienteId: number;
  let escovaId: number;
  let pacoteId: number;
  let anaId: number;
  let biaId: number;

  beforeAll(async () => {
    salaoId = await createTestSalao();
    const gestor = await createTestUsuario(salaoId, 'gestor');
    gestorToken = signTestToken({ id: gestor.id, tenantId: salaoId, papel: 'gestor' });
    const recepcao = await createTestUsuario(salaoId, 'recepcao');
    recepcaoToken = signTestToken({ id: recepcao.id, tenantId: salaoId, papel: 'recepcao' });
    const ana = await createTestUsuario(salaoId, 'profissional');
    anaId = await createTestProfissional(salaoId, ana.id, { comissaoPercentual: 40 });
    const bia = await createTestUsuario(salaoId, 'profissional');
    biaId = await createTestProfissional(salaoId, bia.id, { comissaoPercentual: 50 });

    clienteId = await createTestCliente(salaoId);
    outraClienteId = await createTestCliente(salaoId);
    escovaId = await createTestServico(salaoId, { nome: 'Escova', valor: 60 });
  });

  afterAll(async () => {
    await destroyTestSalao(salaoId);
  });

  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

  async function agendar(cliente = clienteId, profissional = anaId) {
    const {
      rows: [ag],
    } = await queryWithTenant(
      salaoId,
      `INSERT INTO agendamentos (salao_id, cliente_id, servico_id, profissional_id, inicio, fim, valor)
       VALUES ($1, $2, $3, $4, now(), now() + interval '30 minutes', 60) RETURNING id`,
      [salaoId, cliente, escovaId, profissional]
    );
    const criada = await request(app).post('/api/comandas').set(auth(recepcaoToken)).send({ agendamentoId: ag.id });
    expect(criada.status).toBe(201);
    return { comandaId: criada.body.id as number, agendamentoId: ag.id as number };
  }

  async function fechar(comandaId: number) {
    const { body } = await request(app).get(`/api/comandas/${comandaId}`).set(auth(recepcaoToken));
    return request(app)
      .post(`/api/comandas/${comandaId}/fechar`)
      .set(auth(recepcaoToken))
      .send({
        forma: 'pix',
        valorConfirmado: Number(body.valorTotal),
        itens: body.itens
          .filter((i: any) => i.servico.tipo === 'servico')
          .map((i: any) => ({ itemId: i.id, semProdutos: true, produtos: [] })),
      });
  }

  const saldo = async (cliente = clienteId) => {
    const { body } = await request(app).get(`/api/clientes/${cliente}/pacotes`).set(auth(recepcaoToken));
    return body;
  };

  it('creates a pacote serviço and keeps it out of the booking lists', async () => {
    const semServico = await request(app)
      .post('/api/servicos')
      .set(auth(gestorToken))
      .send({ tipo: 'pacote', nomeMostra: 'Pacote 4 escovas', valor: 200, pacoteCargas: 4 });
    expect(semServico.status).toBe(400);

    const criado = await request(app)
      .post('/api/servicos')
      .set(auth(gestorToken))
      .send({ tipo: 'pacote', nomeMostra: 'Pacote 4 escovas', valor: 200, pacoteCargas: 4, pacoteServicoId: escovaId });
    expect(criado.status).toBe(201);
    expect(criado.body).toMatchObject({ tipo: 'pacote', pacote_cargas: 4, pacote_servico_id: escovaId, pacote_servico_nome: 'Escova' });
    pacoteId = criado.body.id;

    const agenda = await request(app).get('/api/servicos').set(auth(recepcaoToken));
    expect(agenda.body.map((s: any) => s.id)).not.toContain(pacoteId);
    const comPacotes = await request(app).get('/api/servicos?incluirPacotes=true').set(auth(recepcaoToken));
    expect(comPacotes.body.map((s: any) => s.id)).toContain(pacoteId);

    const editado = await request(app).put(`/api/servicos/${pacoteId}`).set(auth(gestorToken)).send({ pacoteCargas: 0 });
    expect(editado.status).toBe(400);
  });

  it('selling a pacote at an atendimento pays that atendimento with its first carga', async () => {
    const { comandaId } = await agendar();
    const add = await request(app)
      .post(`/api/comandas/${comandaId}/itens`)
      .set(auth(recepcaoToken))
      .send({ servicoId: pacoteId, profissionalId: anaId });
    expect(add.status).toBe(201);

    const aberta = await request(app).get(`/api/comandas/${comandaId}`).set(auth(gestorToken));
    const escova = aberta.body.itens.find((i: any) => i.servico.id === escovaId);
    expect(escova.usaPacote).toBe(true);
    expect(escova.valor).toBe('0.00');
    expect(aberta.body.valorTotal).toBe('200.00');

    expect((await fechar(comandaId)).status).toBe(200);
    const [pacote] = await saldo();
    expect(pacote).toMatchObject({ cargasTotal: 4, cargasUsadas: 1, cargasRestantes: 3, pacoteNome: 'Pacote 4 escovas' });
    expect(pacote.usos).toHaveLength(1);

    // The sale itself earns no commission; the atendimento earns it on the
    // carga's value (200 / 4 = 50 → 40% = 20).
    const fechada = await request(app).get(`/api/comandas/${comandaId}`).set(auth(gestorToken));
    const comissoes = Object.fromEntries(fechada.body.itens.map((i: any) => [i.servico.tipo, i.comissao.valor]));
    expect(comissoes).toEqual({ pacote: '0.00', servico: '20.00' });
  });

  it('each concluded agendamento of that serviço uses one carga, automatically', async () => {
    const { comandaId } = await agendar(clienteId, biaId);
    const aberta = await request(app).get(`/api/comandas/${comandaId}`).set(auth(recepcaoToken));
    expect(aberta.body.itens[0].usaPacote).toBe(true);
    expect(aberta.body.valorTotal).toBe('0.00');
    expect(aberta.body.pacotesCliente).toEqual([{ servicoId: escovaId, servicoNome: 'Escova', restantes: 3 }]);

    expect((await fechar(comandaId)).status).toBe(200);
    expect((await saldo())[0].cargasRestantes).toBe(2);
    // R$ 0 paid: nothing to validate in the bank, even when staff pick PIX.
    const { rows: [pg] } = await queryWithTenant(salaoId, `SELECT status FROM pagamentos WHERE comanda_id = $1`, [comandaId]);
    expect(pg.status).toBe('confirmado');

    // Reabrir gives the carga back; fechar again uses it again.
    expect((await request(app).post(`/api/comandas/${comandaId}/reabrir`).set(auth(gestorToken))).status).toBe(200);
    expect((await saldo())[0].cargasRestantes).toBe(3);
    expect((await fechar(comandaId)).status).toBe(200);
    expect((await saldo())[0].cargasRestantes).toBe(2);
  });

  it('staff can charge an atendimento normally instead, and a cliente without pacote cannot use one', async () => {
    const { comandaId } = await agendar();
    const { body } = await request(app).get(`/api/comandas/${comandaId}`).set(auth(recepcaoToken));
    const itemId = body.itens[0].id;
    const naoUsar = await request(app)
      .put(`/api/comandas/${comandaId}/itens/${itemId}/pacote`)
      .set(auth(recepcaoToken))
      .send({ usar: false });
    expect(naoUsar.status).toBe(200);
    const cobrada = await request(app).get(`/api/comandas/${comandaId}`).set(auth(recepcaoToken));
    expect(cobrada.body.valorTotal).toBe('60.00');
    expect((await fechar(comandaId)).status).toBe(200);
    expect((await saldo())[0].cargasRestantes).toBe(2);

    const outra = await agendar(outraClienteId);
    const outraComanda = await request(app).get(`/api/comandas/${outra.comandaId}`).set(auth(recepcaoToken));
    expect(outraComanda.body.itens[0].usaPacote).toBe(false);
    const usar = await request(app)
      .put(`/api/comandas/${outra.comandaId}/itens/${outraComanda.body.itens[0].id}/pacote`)
      .set(auth(recepcaoToken))
      .send({ usar: true });
    expect(usar.status).toBe(400);
  });

  it('uses the last cargas and then charges normally; the sale cannot be undone once used', async () => {
    for (let i = 0; i < 2; i++) {
      const { comandaId } = await agendar();
      expect((await fechar(comandaId)).status).toBe(200);
    }
    expect((await saldo())[0].cargasRestantes).toBe(0);

    const { comandaId } = await agendar();
    const { body } = await request(app).get(`/api/comandas/${comandaId}`).set(auth(recepcaoToken));
    expect(body.itens[0].usaPacote).toBe(false);
    expect(body.itens[0].podeUsarPacote).toBe(false);

    const lista = await request(app).get('/api/clientes').set(auth(recepcaoToken));
    expect(lista.body.find((c: any) => c.id === clienteId).cargas_pacote).toBe(0);

    // The comanda that sold the pacote: other atendimentos used it.
    const { rows } = await queryWithTenant(
      salaoId,
      `SELECT ci.comanda_id FROM cliente_pacotes cp JOIN comanda_itens ci ON ci.id = cp.comanda_item_id`
    );
    const reabrir = await request(app).post(`/api/comandas/${rows[0].comanda_id}/reabrir`).set(auth(gestorToken));
    expect(reabrir.status).toBe(400);
    expect(reabrir.body.error).toMatch(/já foi usado em outro atendimento/);
  });
});
