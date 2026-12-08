import crypto from 'crypto';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { app } from '../src/app';
import { queryWithTenant } from '../src/config/db';
import {
  createTestSalao,
  destroyTestSalao,
  createTestUsuario,
  createTestUsuarioPerfil,
  createTestProfissional,
  createTestServico,
  createTestCliente,
  seedHorarioPadrao,
} from './helpers/tenant';
import { gerarPfxTeste } from './helpers/certificado';

process.env.FISCAL_MASTER_KEY = crypto.randomBytes(32).toString('base64');

// Um atendimento atravessando todos os módulos pelas rotas de verdade:
// NF-e de compra -> estoque + contas a pagar; ficha técnica; agenda ->
// comanda -> pagamentos -> comissão da parceira -> baixa de insumos e de
// revenda -> recebíveis/fluxo de caixa/DRE -> NFS-e com a cota-parte ->
// cashback e régua (NPS) no CRM. Também as travas entre módulos: Pix
// conferido = recebível conciliado, e NFS-e viva bloqueia reabrir/excluir.

const CNPJ_SALAO = '11222333000181';
const CNPJ_PARCEIRA = '11444777000161';
const CHAVE_NFE = '26261211444777000161550010000077771000077770';

const nfeXml = () => `<?xml version="1.0" encoding="UTF-8"?>
<nfeProc xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00">
  <NFe><infNFe Id="NFe${CHAVE_NFE}" versao="4.00">
    <ide><mod>55</mod><serie>1</serie><nNF>7777</nNF><dhEmi>2026-12-01T10:00:00-03:00</dhEmi></ide>
    <emit><CNPJ>12345678000190</CNPJ><xNome>Distribuidora Beleza Ltda</xNome></emit>
    <dest><CNPJ>${CNPJ_SALAO}</CNPJ></dest>
    <det nItem="1"><prod>
      <cProd>OX-1L</cProd><cEAN>SEM GTIN</cEAN><xProd>OXIDANTE 20 VOL 1L</xProd><NCM>33059000</NCM>
      <uCom>FR</uCom><qCom>2.0000</qCom><vUnCom>25.00</vUnCom><vProd>50.00</vProd>
    </prod></det>
    <det nItem="2"><prod>
      <cProd>SH-500</cProd><cEAN>7893333333333</cEAN><xProd>SHAMPOO REVENDA 500ML</xProd><NCM>33051000</NCM>
      <uCom>UN</uCom><qCom>6</qCom><vUnCom>20.00</vUnCom><vProd>120.00</vProd>
    </prod></det>
    <total><ICMSTot><vNF>170.00</vNF></ICMSTot></total>
    <cobr><dup><nDup>001</nDup><dVenc>2026-12-20</dVenc><vDup>170.00</vDup></dup></cobr>
  </infNFe></NFe>
</nfeProc>`;

describe('integração de ponta a ponta entre os módulos', () => {
  let salaoId: number;
  let dono: Awaited<ReturnType<typeof createTestUsuarioPerfil>>;
  let recep: Awaited<ReturnType<typeof createTestUsuarioPerfil>>;
  let parceiraId: number;
  let clienteId: number;
  let servicoId: number;
  let oxidanteId: number;
  let shampooId: number;
  let agendamentoId: number;
  let comandaId: number;
  const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
  const hoje = new Date().toISOString().slice(0, 10);
  const ate = new Date(Date.now() + 90 * 86_400_000).toISOString().slice(0, 10);

  // Próximo dia útil (o salão fecha domingo), às 10h.
  const dia = new Date();
  dia.setDate(dia.getDate() + 1);
  if (dia.getDay() === 0) dia.setDate(dia.getDate() + 1);
  const inicio = new Date(dia.getFullYear(), dia.getMonth(), dia.getDate(), 10, 0);

  beforeAll(async () => {
    salaoId = await createTestSalao('Integração');
    await seedHorarioPadrao(salaoId);
    dono = await createTestUsuarioPerfil(salaoId, 'dono');
    recep = await createTestUsuarioPerfil(salaoId, 'recepcionista');
    const u = await createTestUsuario(salaoId, 'profissional', { nome: 'Paula Parceira' });
    parceiraId = await createTestProfissional(salaoId, u.id, { comissaoPercentual: 40 });
    clienteId = await createTestCliente(salaoId, { nome: 'Marta Cliente' });
    await queryWithTenant(salaoId, `UPDATE clientes SET cpf = '12345678909' WHERE id = $1`, [clienteId]);
    servicoId = await createTestServico(salaoId, { nome: 'Coloração', valor: 200, duracaoMinutos: 60 });
    await queryWithTenant(salaoId, `UPDATE servicos SET categoria = 'Cabelo' WHERE id = $1`, [servicoId]);
    await queryWithTenant(
      salaoId,
      `INSERT INTO servicos_profissionais (salao_id, servico_id, profissional_id) VALUES ($1, $2, $3)`,
      [salaoId, servicoId, parceiraId]
    );

    // Fiscal: dados do salão, A1, parceira com CNPJ e código do serviço.
    expect((await request(app).put('/api/fiscal/config').set(auth(dono.token)).send({
      cnpj: CNPJ_SALAO, razaoSocial: 'SALAO EXEMPLO LTDA', regime: 'simples', logradouro: 'R Exemplo', numero: '100',
      bairro: 'Centro', cep: '55293970', codigoMunicipio: '2606002', municipio: 'Garanhuns', uf: 'PE',
    })).status).toBe(200);
    const { pfx, senha } = gerarPfxTeste();
    expect((await request(app).post('/api/fiscal/certificado').set(auth(dono.token))
      .send({ arquivoBase64: pfx.toString('base64'), senha })).status).toBe(201);
    expect((await request(app).put(`/api/fiscal/parceiros/${parceiraId}`).set(auth(dono.token))
      .send({ cnpj: CNPJ_PARCEIRA, razaoSocial: 'PAULA PARCEIRA MEI' })).status).toBe(200);
    expect((await request(app).put(`/api/fiscal/servicos/${servicoId}`).set(auth(dono.token))
      .send({ codigoTributacaoNacional: '060101' })).status).toBe(200);

    // Financeiro: crédito 3% em D+30, Pix sem taxa; regra 50% descontando insumos; cashback 5%.
    expect((await request(app).put('/api/erp/financeiro/taxas').set(auth(dono.token)).send({
      taxas: [
        { forma: 'credito', parcelasDe: 1, parcelasAte: 1, taxaPercentual: 3, prazoDias: 30, taxaAntecipacaoMensal: 2 },
        { forma: 'pix', taxaPercentual: 0, prazoDias: 0 },
      ],
    })).status).toBe(204);
    expect((await request(app).post('/api/erp/financeiro/regras-comissao').set(auth(dono.token))
      .send({ servicoId, percentual: 50, descontarTaxaCartao: false, descontarInsumos: true })).status).toBe(201);
    expect((await request(app).put('/api/erp/financeiro/config').set(auth(dono.token))
      .send({ cashbackPercentual: 5, cashbackValidadeDias: 60 })).status).toBe(204);
  });

  afterAll(async () => {
    await destroyTestSalao(salaoId);
  });

  it('1. NF-e de compra entra no estoque (com conversão e custo) e vira conta a pagar', async () => {
    const im = await request(app).post('/api/erp/estoque/compras/nfe/importar').set(auth(dono.token)).send({
      xml: nfeXml(),
      itens: [
        { numeroItem: 1, novoProduto: { nome: 'Oxidante 20 vol', unidade: 'ml', tipo: 'insumo' }, fator: 1000 },
        { numeroItem: 2, novoProduto: { nome: 'Shampoo 500ml', unidade: 'un', tipo: 'revenda' } },
      ],
    });
    expect(im.status).toBe(201);
    expect(im.body).toMatchObject({ itens: 2, contasPagar: 1 });

    const { rows } = await queryWithTenant(salaoId, `SELECT id, nome, quantidade_atual, custo_unitario FROM produtos ORDER BY id`);
    const ox = rows.find((r) => r.nome === 'Oxidante 20 vol');
    const sh = rows.find((r) => r.nome === 'Shampoo 500ml');
    oxidanteId = ox.id;
    shampooId = sh.id;
    expect(Number(ox.quantidade_atual)).toBe(2000); // 2 frascos x 1000 ml
    expect(Number(ox.custo_unitario)).toBeCloseTo(0.025, 4); // R$ 50 / 2000 ml
    expect(Number(sh.quantidade_atual)).toBe(6);
    await request(app).put(`/api/erp/estoque/produtos/${shampooId}`).set(auth(dono.token)).send({ precoVenda: 40 });

    const cp = await request(app).get(`/api/erp/financeiro/contas-pagar?de=${hoje}&ate=2026-12-31`).set(auth(dono.token));
    const conta = cp.body.itens.find((x: any) => x.categoria === 'compra_estoque');
    expect(conta).toMatchObject({ valor: 170, status: 'aberto' });
  });

  it('2. ficha técnica do serviço em outra unidade (0,06 l -> 60 ml)', async () => {
    const f = await request(app).put(`/api/erp/estoque/fichas/${servicoId}`).set(auth(dono.token))
      .send({ itens: [{ produtoId: oxidanteId, quantidade: 0.06, unidade: 'l' }] });
    expect(f.status).toBe(200);
    expect(f.body.itens).toEqual([{ produtoId: oxidanteId, quantidade: 60, unidade: 'ml' }]);
  });

  it('3. agenda -> comanda: a comanda nasce do agendamento com os insumos da ficha', async () => {
    const ag = await request(app).post('/api/agendamentos').set(auth(recep.token))
      .send({ clienteId, servicoId, profissionalId: parceiraId, inicio: inicio.toISOString() });
    expect(ag.status).toBe(201);
    agendamentoId = ag.body.id;

    const co = await request(app).post('/api/comandas').set(auth(recep.token)).send({ agendamentoId });
    expect(co.status).toBe(201);
    comandaId = co.body.id;
    const prod = await request(app).post(`/api/comandas/${comandaId}/produtos`).set(auth(recep.token))
      .send({ codigo: '7893333333333', quantidade: 1 });
    expect(prod.status).toBe(201);

    const det = await request(app).get(`/api/comandas/${comandaId}`).set(auth(recep.token));
    expect(det.body.valorTotal).toBe('240.00'); // 200 serviço + 40 shampoo
    expect(det.body.itens).toHaveLength(1);
    const { rows: snap } = await queryWithTenant(
      salaoId,
      `SELECT produto_id, quantidade_consumida FROM comanda_item_produtos WHERE comanda_item_id = $1`,
      [det.body.itens[0].id]
    );
    expect(snap.map((r) => [r.produto_id, Number(r.quantidade_consumida)])).toEqual([[oxidanteId, 60]]);
  });

  let pixPagamentoId: number;
  it('4. fechamento: Pix + crédito; conclui o agendamento, gera comissão, baixa estoque, recebíveis e cashback', async () => {
    const det = await request(app).get(`/api/comandas/${comandaId}`).set(auth(recep.token));
    const fechar = await request(app).post(`/api/comandas/${comandaId}/fechar`).set(auth(recep.token)).send({
      valorConfirmado: 240,
      itens: [{ itemId: det.body.itens[0].id, produtos: [{ produtoId: oxidanteId, quantidade: 60 }] }],
      pagamentos: [{ forma: 'pix', valor: 100 }, { forma: 'credito', valor: 140, parcelas: 1, bandeira: 'visa' }],
    });
    expect(fechar.status).toBe(200);

    // Agenda
    const { rows: [ag] } = await queryWithTenant(salaoId, `SELECT status FROM agendamentos WHERE id = $1`, [agendamentoId]);
    expect(ag.status).toBe('concluido');

    // Comissão da parceira: (200 - 60 ml x 0,025) x 50% = 99,25.
    const { rows: com } = await queryWithTenant(salaoId, `SELECT valor, desconto_insumos FROM comissoes WHERE comanda_item_id IS NOT NULL`);
    expect(com.map((c) => [Number(c.valor), Number(c.desconto_insumos)])).toEqual([[99.25, 1.5]]);

    // Estoque: insumo pela ficha e revenda vendida.
    const { rows: est } = await queryWithTenant(salaoId, `SELECT id, quantidade_atual FROM produtos`);
    expect(Number(est.find((p) => p.id === oxidanteId).quantidade_atual)).toBe(1940);
    expect(Number(est.find((p) => p.id === shampooId).quantidade_atual)).toBe(5);
    const { rows: movs } = await queryWithTenant(salaoId, `SELECT tipo FROM estoque_movimentacoes WHERE comanda_id = $1 ORDER BY id`, [comandaId]);
    expect(movs.map((m) => m.tipo).sort()).toEqual(['consumo', 'venda']);

    // Recebíveis: Pix (aguardando conferência) e crédito com taxa de 3% em D+30.
    const cr = await request(app).get(`/api/erp/financeiro/contas-receber?de=${hoje}&ate=${ate}`).set(auth(dono.token));
    const pix = cr.body.itens.find((x: any) => x.origem === 'pix');
    const cartao = cr.body.itens.find((x: any) => x.origem === 'cartao');
    expect(pix).toMatchObject({ valorBruto: 100, status: 'aberto' });
    expect(cartao).toMatchObject({ valorBruto: 140, taxa: 4.2, valorLiquido: 135.8, status: 'aberto' });

    // CRM: cashback de 5% sobre 240.
    const cart = await request(app).get(`/api/erp/financeiro/carteira/${clienteId}`).set(auth(recep.token));
    expect(cart.body.saldo).toBe(12);

    const { rows: [pg] } = await queryWithTenant(salaoId, `SELECT id, status FROM pagamentos WHERE comanda_id = $1 AND forma = 'pix'`, [comandaId]);
    expect(pg.status).toBe('aguardando_validacao');
    pixPagamentoId = pg.id;
  });

  it('5. conferir o Pix na recepção concilia o recebível dele no Financeiro', async () => {
    expect((await request(app).put(`/api/pagamentos/${pixPagamentoId}/validar`).set(auth(recep.token))).status).toBe(204);
    const { rows: [cr] } = await queryWithTenant(
      salaoId,
      `SELECT status, valor_recebido FROM contas_receber WHERE pagamento_id = $1`,
      [pixPagamentoId]
    );
    expect(cr.status).toBe('recebido');
    expect(Number(cr.valor_recebido)).toBe(100);

    const fluxo = await request(app).get(`/api/erp/financeiro/fluxo-caixa?de=${hoje}&ate=${ate}`).set(auth(dono.token));
    expect(fluxo.body.totais.entradas).toBeCloseTo(100, 2);
    expect(fluxo.body.totais.entradasPrevistas).toBeCloseTo(135.8, 2);
  });

  it('6. DRE junta receita, cota-parte da parceira, taxa, custo da ficha e CMV da revenda', async () => {
    const d = inicio.toISOString().slice(0, 10);
    const dre = await request(app).get(`/api/erp/financeiro/dre?de=${d}&ate=${d}`).set(auth(dono.token));
    expect(dre.status).toBe(200);
    expect(dre.body.linhas).toMatchObject({
      receitaServicos: 200,
      receitaProdutos: 40,
      receitaBruta: 240,
      taxasCartao: -4.2,
      cotaParteParceiros: -99.25,
      custoInsumos: -1.5,
      cmvProdutos: -20,
    });
  });

  it('7. NFS-e da comanda leva a cota-parte da parceira (Lei do Salão Parceiro)', async () => {
    const r = await request(app).post(`/api/fiscal/comandas/${comandaId}/nfse`).set(auth(recep.token));
    expect(r.status).toBe(201);
    expect(r.body.notas[0]).toMatchObject({ codigoTributacaoNacional: '060101', valor: 200 });
    const { rows: [nota] } = await queryWithTenant(salaoId, `SELECT status, xml_gerado FROM notas_fiscais WHERE id = $1`, [r.body.notas[0].id]);
    expect(nota.status).toBe('pendente');
    expect(nota.xml_gerado).toContain('11.444.777/0001-61 - PAULA PARCEIRA MEI NO VALOR DE R$ 99,25');
    expect(nota.xml_gerado).toContain('<toma><CPF>12345678909</CPF><xNome>Marta Cliente</xNome>');
  });

  it('8. NFS-e viva bloqueia reabrir e excluir a comanda (financeiro e fiscal não divergem)', async () => {
    const re = await request(app).post(`/api/comandas/${comandaId}/reabrir`).set(auth(dono.token));
    expect(re.status).toBe(400);
    expect(re.body.error).toMatch(/NFS-e/);
    const ex = await request(app).delete(`/api/comandas/${comandaId}`).set(auth(dono.token));
    expect(ex.status).toBe(400);
    const { rows: [c] } = await queryWithTenant(salaoId, `SELECT status FROM comandas WHERE id = $1`, [comandaId]);
    expect(c.status).toBe('fechada');
    expect((await queryWithTenant(salaoId, `SELECT count(*)::int AS n FROM comissoes`)).rows[0].n).toBe(1);
  });

  it('9. régua do CRM agenda o NPS do atendimento concluído', async () => {
    // O atendimento passa a ter terminado ontem.
    await queryWithTenant(
      salaoId,
      `UPDATE agendamentos SET inicio = now() - interval '25 hours', fim = now() - interval '24 hours' WHERE id = $1`,
      [agendamentoId]
    );
    const r = await request(app).post('/api/crm/regua/processar').set(auth(dono.token));
    expect(r.status).toBe(200);
    const { rows } = await queryWithTenant(salaoId, `SELECT tipo, status, texto FROM regua_envios WHERE agendamento_id = $1`, [agendamentoId]);
    expect(rows).toHaveLength(1);
    expect(rows[0].tipo).toBe('nps');
    expect(rows[0].status).toBe('sem_canal'); // sem WhatsApp configurado, fica para a recepção enviar
    expect(rows[0].texto).toMatch(/^Marta, obrigado pela visita/);
  });

  it('10. pagar a conta da NF-e sai no fluxo de caixa', async () => {
    const cp = await request(app).get(`/api/erp/financeiro/contas-pagar?de=${hoje}&ate=2026-12-31`).set(auth(dono.token));
    const conta = cp.body.itens.find((x: any) => x.categoria === 'compra_estoque');
    expect((await request(app).put(`/api/erp/financeiro/contas-pagar/${conta.id}/pagar`).set(auth(dono.token)).send({ data: hoje })).status).toBe(200);
    const fluxo = await request(app).get(`/api/erp/financeiro/fluxo-caixa?de=${hoje}&ate=${hoje}`).set(auth(dono.token));
    expect(fluxo.body.totais.saidas).toBeCloseTo(170, 2);
  });

  it('11. conciliar o Pix pelo Financeiro também confere o pagamento na recepção', async () => {
    // Segundo atendimento, pago só no Pix.
    const { rows: [ag] } = await queryWithTenant(
      salaoId,
      `INSERT INTO agendamentos (salao_id, cliente_id, servico_id, profissional_id, inicio, fim, valor)
       VALUES ($1, $2, $3, $4, now(), now() + interval '1 hour', 200) RETURNING id`,
      [salaoId, clienteId, servicoId, parceiraId]
    );
    const co = await request(app).post('/api/comandas').set(auth(recep.token)).send({ agendamentoId: ag.id });
    const det = await request(app).get(`/api/comandas/${co.body.id}`).set(auth(recep.token));
    expect((await request(app).post(`/api/comandas/${co.body.id}/fechar`).set(auth(recep.token)).send({
      valorConfirmado: 200,
      itens: [{ itemId: det.body.itens[0].id, semProdutos: true }],
      pagamentos: [{ forma: 'pix', valor: 200 }],
    })).status).toBe(200);
    const { rows: [cr] } = await queryWithTenant(
      salaoId,
      `SELECT cr.id, cr.pagamento_id FROM contas_receber cr JOIN pagamentos p ON p.id = cr.pagamento_id WHERE p.comanda_id = $1`,
      [co.body.id]
    );
    expect((await request(app).put(`/api/erp/financeiro/contas-receber/${cr.id}/receber`).set(auth(dono.token)).send({})).status).toBe(200);
    const { rows: [pg] } = await queryWithTenant(salaoId, `SELECT status, validado_em FROM pagamentos WHERE id = $1`, [cr.pagamento_id]);
    expect(pg.status).toBe('confirmado');
    expect(pg.validado_em).not.toBeNull();
  });
});
