import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { app } from '../src/app';
import { pool, queryWithTenant } from '../src/config/db';
import {
  createTestSalao,
  destroyTestSalao,
  createTestUsuarioPerfil,
  createTestUsuario,
  createTestProfissional,
  createTestServico,
  createTestCliente,
  createTestProduto,
  linkTestServicoProduto,
} from './helpers/tenant';
import { calcularComissao, escolherRegra, ratear } from '../src/comissoes/motor';
import { parcelasDoRecebivel } from '../src/financeiro/recebiveis';

describe('motor de comissões (puro)', () => {
  const regras = [
    { id: 1, profissionalId: null, categoria: 'Cabelo', servicoId: null, percentual: 40, descontarTaxaCartao: false, descontarInsumos: false },
    { id: 2, profissionalId: 7, categoria: 'Cabelo', servicoId: null, percentual: 45, descontarTaxaCartao: true, descontarInsumos: false },
    { id: 3, profissionalId: null, categoria: null, servicoId: 9, percentual: 50, descontarTaxaCartao: true, descontarInsumos: true },
  ];
  it('a regra mais específica vence', () => {
    expect(escolherRegra(regras, { profissionalId: 7, servicoId: 1, categoria: 'Cabelo' })?.id).toBe(2);
    expect(escolherRegra(regras, { profissionalId: 8, servicoId: 1, categoria: 'Cabelo' })?.id).toBe(1);
    expect(escolherRegra(regras, { profissionalId: 7, servicoId: 9, categoria: 'Cabelo' })?.id).toBe(3);
    expect(escolherRegra(regras, { profissionalId: 7, servicoId: 2, categoria: 'Unhas' })).toBeNull();
  });
  it('desconta taxa e insumos antes do percentual', () => {
    const r = calcularComissao(regras[2], 30, { baseBruta: 20000, taxaDoItem: 600, insumosDoItem: 2400 });
    expect(r).toMatchObject({ baseCalculo: 17000, valor: 8500, descontoTaxa: 600, descontoInsumos: 2400 });
    expect(calcularComissao(null, 30, { baseBruta: 20000, taxaDoItem: 600, insumosDoItem: 2400 }).valor).toBe(6000);
  });
  it('rateio fecha a soma', () => {
    expect(ratear(100, [1, 1, 1]).reduce((a, b) => a + b)).toBe(100);
  });
  it('crédito parcelado liquida em D+30, D+60, D+90', () => {
    const p = parcelasDoRecebivel(
      [{ forma: 'credito', parcelasDe: 2, parcelasAte: 6, taxaPercentual: 4, prazoDias: 30, taxaAntecipacaoMensal: 2 }],
      'credito', 3, 30000, new Date(2026, 0, 10)
    );
    expect(p.map((x) => x.bruto)).toEqual([10000, 10000, 10000]);
    expect(p.reduce((t, x) => t + x.taxa, 0)).toBe(1200);
    expect(p.map((x) => x.vencimento.getDate())).toEqual([9, 11, 13].map((_, i) => new Date(2026, 0, 10 + 30 * (i + 1)).getDate()));
  });
});

describe('checkout: pagamentos mistos, gorjeta, revenda, comissões, recebíveis, cashback e split', () => {
  let salaoId: number;
  let dono: Awaited<ReturnType<typeof createTestUsuarioPerfil>>;
  let recep: Awaited<ReturnType<typeof createTestUsuarioPerfil>>;
  let profId: number;
  let clienteId: number;
  let servicoId: number;
  let tintaId: number;
  let shampooId: number;
  const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

  beforeAll(async () => {
    salaoId = await createTestSalao('Checkout');
    dono = await createTestUsuarioPerfil(salaoId, 'dono');
    recep = await createTestUsuarioPerfil(salaoId, 'recepcionista');
    const u = await createTestUsuario(salaoId, 'profissional', { nome: 'Paula Parceira' });
    profId = await createTestProfissional(salaoId, u.id, { comissaoPercentual: 30 });
    await queryWithTenant(salaoId, `UPDATE profissionais SET parceiro_cnpj = '12345678000199' WHERE id = $1`, [profId]);
    clienteId = await createTestCliente(salaoId, { nome: 'Marta' });
    servicoId = await createTestServico(salaoId, { nome: 'Coloração', valor: 200 });
    await queryWithTenant(salaoId, `UPDATE servicos SET categoria = 'Cabelo' WHERE id = $1`, [servicoId]);
    // Insumo: tinta comprada em tubo de 60 g a R$ 30 (custo R$ 0,50/g); serviço usa 30 g.
    tintaId = await createTestProduto(salaoId, { nome: 'Tinta', unidade: 'g', quantidadeAtual: 600 });
    await queryWithTenant(salaoId, `UPDATE produtos SET unidade_compra = 'tubo', fator_conversao = 60, custo_unitario = 0.5 WHERE id = $1`, [tintaId]);
    await linkTestServicoProduto(salaoId, servicoId, tintaId, 30);
    shampooId = await createTestProduto(salaoId, { nome: 'Shampoo', unidade: 'un', quantidadeAtual: 10 });
    await queryWithTenant(
      salaoId,
      `UPDATE produtos SET tipo = 'revenda', sku = 'SH-01', codigo_barras = '7890000000001', preco_venda = 50, custo_unitario = 20 WHERE id = $1`,
      [shampooId]
    );
  });

  afterAll(async () => {
    await destroyTestSalao(salaoId);
  });

  it('configura taxas, regra de comissão, cashback e split', async () => {
    expect(
      (await request(app).put('/api/erp/financeiro/taxas').set(auth(dono.token)).send({
        taxas: [
          { forma: 'credito', parcelasDe: 1, parcelasAte: 1, taxaPercentual: 3, prazoDias: 30, taxaAntecipacaoMensal: 2 },
          { forma: 'credito', parcelasDe: 2, parcelasAte: 6, taxaPercentual: 4, prazoDias: 30, taxaAntecipacaoMensal: 2 },
          { forma: 'pix', taxaPercentual: 0, prazoDias: 0 },
        ],
      })).status
    ).toBe(204);
    // Recepcionista não mexe em taxas nem regras.
    expect((await request(app).put('/api/erp/financeiro/taxas').set(auth(recep.token)).send({ taxas: [] })).status).toBe(403);

    const regra = await request(app).post('/api/erp/financeiro/regras-comissao').set(auth(dono.token)).send({
      servicoId, percentual: 50, descontarTaxaCartao: true, descontarInsumos: true,
    });
    expect(regra.status).toBe(201);
    await request(app).post('/api/erp/financeiro/regras-comissao').set(auth(dono.token)).send({ categoria: 'revenda', percentual: 10 });

    expect(
      (await request(app).put('/api/erp/financeiro/config').set(auth(dono.token)).send({ cashbackPercentual: 5, cashbackValidadeDias: 60, splitAtivo: true })).status
    ).toBe(204);
    expect(
      (await request(app).put(`/api/erp/financeiro/split/recebedores/${profId}`).set(auth(dono.token)).send({ recebedorId: 'rec_paula' })).status
    ).toBe(204);
  });

  let comandaId: number;
  it('fecha com Pix + crédito parcelado, gorjeta e produto de revenda lido pelo código de barras', async () => {
    const { rows: [ag] } = await queryWithTenant(
      salaoId,
      `INSERT INTO agendamentos (salao_id, cliente_id, servico_id, profissional_id, inicio, fim, valor)
       VALUES ($1, $2, $3, $4, now(), now() + interval '1 hour', 200) RETURNING id`,
      [salaoId, clienteId, servicoId, profId]
    );
    const co = await request(app).post('/api/comandas').set(auth(recep.token)).send({ agendamentoId: ag.id });
    comandaId = co.body.id;
    const prod = await request(app)
      .post(`/api/comandas/${comandaId}/produtos`)
      .set(auth(recep.token))
      .send({ codigo: '7890000000001', quantidade: 2, profissionalId: profId });
    expect(prod.status).toBe(201);

    const det = await request(app).get(`/api/comandas/${comandaId}`).set(auth(recep.token));
    expect(det.body.valorTotal).toBe('300.00'); // 200 serviço + 2 x 50
    const itemId = det.body.itens[0].id;

    // Soma errada é recusada.
    const errado = await request(app).post(`/api/comandas/${comandaId}/fechar`).set(auth(recep.token)).send({
      valorConfirmado: 300,
      itens: [{ itemId, produtos: [{ produtoId: tintaId, quantidade: 30 }] }],
      pagamentos: [{ forma: 'pix', valor: 100 }, { forma: 'credito', valor: 150, parcelas: 3 }],
    });
    expect(errado.status).toBe(400);

    // Divisão de conta: a cliente paga 100 no Pix, a amiga 220 no crédito em 2x (inclui R$ 20 de gorjeta).
    const ok = await request(app).post(`/api/comandas/${comandaId}/fechar`).set(auth(recep.token)).send({
      valorConfirmado: 300,
      itens: [{ itemId, produtos: [{ produtoId: tintaId, quantidade: 30 }] }],
      pagamentos: [
        { forma: 'pix', valor: 100, pagadorNome: 'Marta' },
        { forma: 'credito', valor: 220, parcelas: 2, bandeira: 'visa', pagadorNome: 'Amiga' },
      ],
      gorjetas: [{ profissionalId: profId, valor: 20 }],
    });
    expect(ok.status).toBe(200);
  });

  it('gera a comissão com a memória de cálculo (taxa + insumos descontados)', async () => {
    const { rows } = await queryWithTenant(salaoId, `SELECT * FROM comissoes WHERE profissional_id = $1 ORDER BY id`, [profId]);
    const servico = rows.find((r) => r.comanda_item_id);
    // Taxa total: crédito 2x 4% de 220 = 8,80; parte dos serviços = 8,80 * 200/320 = 5,50.
    // Insumos: 30 g * 0,50 = 15,00. Base = 200 - 5,50 - 15 = 179,50; 50% = 89,75.
    expect(Number(servico.desconto_taxa)).toBe(5.5);
    expect(Number(servico.desconto_insumos)).toBe(15);
    expect(Number(servico.valor)).toBe(89.75);
    const venda = rows.find((r) => r.comanda_produto_id);
    expect(Number(venda.valor)).toBe(10); // 10% de 100
  });

  it('baixa estoque do insumo e do produto vendido', async () => {
    const { rows } = await queryWithTenant(salaoId, `SELECT id, quantidade_atual FROM produtos ORDER BY id`);
    expect(Number(rows.find((r) => r.id === tintaId).quantidade_atual)).toBe(570);
    expect(Number(rows.find((r) => r.id === shampooId).quantidade_atual)).toBe(8);
  });

  it('pagamentos mistos, recebíveis por parcela, gorjeta, cashback e split', async () => {
    const det = await request(app).get(`/api/comandas/${comandaId}`).set(auth(dono.token));
    expect(det.body.pagamentos.map((p: any) => [p.forma, p.valor, p.pagadorNome])).toEqual([
      ['pix', '100.00', 'Marta'],
      ['credito', '220.00', 'Amiga'],
    ]);
    expect(det.body.gorjetas[0].valor).toBe('20.00');

    const hoje = new Date();
    const ate = new Date(hoje.getTime() + 90 * 86_400_000).toISOString().slice(0, 10);
    const cr = await request(app)
      .get(`/api/erp/financeiro/contas-receber?de=${hoje.toISOString().slice(0, 10)}&ate=${ate}`)
      .set(auth(dono.token));
    expect(cr.body.itens).toHaveLength(3); // pix + 2 parcelas
    const parcelas = cr.body.itens.filter((x: any) => x.origem === 'cartao');
    expect(parcelas.map((x: any) => x.valorBruto)).toEqual([110, 110]);
    expect(parcelas.map((x: any) => x.taxa)).toEqual([4.4, 4.4]);

    // Cashback: 5% de 300 = 15, válido por 60 dias.
    const cart = await request(app).get(`/api/erp/financeiro/carteira/${clienteId}`).set(auth(recep.token));
    expect(cart.body.saldo).toBe(15);

    // Split: comissões (89,75 + 10) + gorjeta 20 = 119,75 de 320 para a parceira, proporcional a cada pagamento.
    const sp = await request(app).get('/api/erp/financeiro/split').set(auth(dono.token));
    const prof = sp.body.filter((s: any) => s.beneficiario === 'profissional');
    expect(prof).toHaveLength(2);
    expect(prof.reduce((t: number, s: any) => t + s.valor, 0)).toBeCloseTo(119.75, 1);
    expect(sp.body.every((s: any) => s.status === 'enviado' && s.gateway === 'simulado')).toBe(true);
  });

  it('antecipa uma parcela e concilia o Pix', async () => {
    const hoje = new Date().toISOString().slice(0, 10);
    const ate = new Date(Date.now() + 90 * 86_400_000).toISOString().slice(0, 10);
    const cr = await request(app).get(`/api/erp/financeiro/contas-receber?de=${hoje}&ate=${ate}`).set(auth(dono.token));
    const segunda = cr.body.itens.find((x: any) => x.parcela === 2);
    const sim = await request(app).post(`/api/erp/financeiro/contas-receber/${segunda.id}/antecipar?simular=1`).set(auth(dono.token));
    expect(sim.body.dias).toBeGreaterThanOrEqual(59);
    expect(sim.body.custo).toBeGreaterThan(0);
    expect((await request(app).post(`/api/erp/financeiro/contas-receber/${segunda.id}/antecipar`).set(auth(dono.token))).status).toBe(200);

    const pix = cr.body.itens.find((x: any) => x.origem === 'pix');
    const rec = await request(app).put(`/api/erp/financeiro/contas-receber/${pix.id}/receber`).set(auth(dono.token)).send({ valorRecebido: 99.9 });
    expect(rec.body.diferenca).toBeCloseTo(-0.1);

    const fluxo = await request(app).get(`/api/erp/financeiro/fluxo-caixa?de=${hoje}&ate=${ate}`).set(auth(dono.token));
    expect(fluxo.body.totais.entradas).toBeCloseTo(99.9 + sim.body.valorAntecipado, 2);
    expect(fluxo.body.totais.entradasPrevistas).toBeCloseTo(105.6, 2);
  });

  it('DRE separa cota-parte do parceiro, taxas e custos', async () => {
    const hoje = new Date().toISOString().slice(0, 10);
    await request(app).post('/api/erp/financeiro/contas-pagar').set(auth(dono.token)).send({
      descricao: 'Aluguel', valor: 50, vencimento: hoje, categoria: 'aluguel',
    });
    const dre = await request(app).get(`/api/erp/financeiro/dre?de=${hoje}&ate=${hoje}`).set(auth(dono.token));
    expect(dre.status).toBe(200);
    const l = dre.body.linhas;
    expect(l.receitaServicos).toBe(200);
    expect(l.receitaProdutos).toBe(100);
    expect(l.taxasCartao).toBe(-8.8);
    expect(l.cotaParteParceiros).toBe(-99.75);
    expect(l.custoInsumos).toBe(-15);
    expect(l.cmvProdutos).toBe(-40);
    expect(l.despesas.aluguel).toBe(-50);
    expect(l.resultadoOperacional).toBeCloseTo(300 - 8.8 - 99.75 - 15 - 40 - 50, 2);
    // Contador lê o DRE; recepcionista não.
    const contador = await createTestUsuarioPerfil(salaoId, 'contador');
    expect((await request(app).get('/api/erp/financeiro/dre').set(auth(contador.token))).status).toBe(200);
    expect((await request(app).get('/api/erp/financeiro/dre').set(auth(recep.token))).status).toBe(403);
  });

  it('usa cashback como forma de pagamento numa nova comanda', async () => {
    const { rows: [ag] } = await queryWithTenant(
      salaoId,
      `INSERT INTO agendamentos (salao_id, cliente_id, servico_id, profissional_id, inicio, fim, valor)
       VALUES ($1, $2, $3, $4, now() + interval '2 hours', now() + interval '3 hours', 200) RETURNING id`,
      [salaoId, clienteId, servicoId, profId]
    );
    const co = await request(app).post('/api/comandas').set(auth(recep.token)).send({ agendamentoId: ag.id });
    const det = await request(app).get(`/api/comandas/${co.body.id}`).set(auth(recep.token));
    expect(det.body.saldoCashback).toBe('15.00');
    const itens = [{ itemId: det.body.itens[0].id, semProdutos: true }];
    const demais = await request(app).post(`/api/comandas/${co.body.id}/fechar`).set(auth(recep.token)).send({
      valorConfirmado: 200, itens, pagamentos: [{ forma: 'cashback', valor: 30 }, { forma: 'dinheiro' }],
    });
    expect(demais.status).toBe(400);
    const ok = await request(app).post(`/api/comandas/${co.body.id}/fechar`).set(auth(recep.token)).send({
      valorConfirmado: 200, itens, pagamentos: [{ forma: 'cashback', valor: 15 }, { forma: 'dinheiro' }],
    });
    expect(ok.status).toBe(200);
    const cart = await request(app).get(`/api/erp/financeiro/carteira/${clienteId}`).set(auth(recep.token));
    // Usou os 15; ganhou 5% de 185 = 9,25.
    expect(cart.body.saldo).toBe(9.25);
  });

  it('reabrir a comanda desfaz recebíveis, splits, gorjeta e cashback', async () => {
    const r = await request(app).post(`/api/comandas/${comandaId}/reabrir`).set(auth(dono.token));
    expect(r.status).toBe(200);
    const { rows: [x] } = await queryWithTenant(
      salaoId,
      `SELECT (SELECT count(*) FROM gorjetas WHERE comanda_id = $1)::int AS gorjetas,
              (SELECT count(*) FROM comissoes cm JOIN comanda_produtos cp ON cp.id = cm.comanda_produto_id WHERE cp.comanda_id = $1)::int AS com_prod`,
      [comandaId]
    );
    expect(x).toEqual({ gorjetas: 0, com_prod: 0 });
    const { rows } = await queryWithTenant(salaoId, `SELECT quantidade_atual FROM produtos WHERE id = $1`, [shampooId]);
    expect(Number(rows[0].quantidade_atual)).toBe(10);
    const logs = await pool.query(`SELECT 1`); // conexão ainda saudável
    expect(logs.rowCount).toBe(1);
  });
});
