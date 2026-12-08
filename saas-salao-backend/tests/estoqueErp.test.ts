import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { app } from '../src/app';
import { queryWithTenant } from '../src/config/db';
import {
  createTestSalao,
  destroyTestSalao,
  createTestUsuarioPerfil,
  createTestServico,
  createTestProduto,
} from './helpers/tenant';
import { paraUnidadeBase, custoMedio } from '../src/estoque/unidades';
import { lerNfe } from '../src/estoque/nfe';

const CHAVE = '35261212345678000190550010000012341000012345';

const nfeXml = (chave = CHAVE) => `<?xml version="1.0" encoding="UTF-8"?>
<nfeProc xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00">
  <NFe><infNFe Id="NFe${chave}" versao="4.00">
    <ide><mod>55</mod><serie>1</serie><nNF>1234</nNF><dhEmi>2026-12-01T10:00:00-03:00</dhEmi></ide>
    <emit><CNPJ>12345678000190</CNPJ><xNome>Distribuidora Beleza Ltda</xNome></emit>
    <dest><CNPJ>98765432000110</CNPJ></dest>
    <det nItem="1"><prod>
      <cProd>OX-1L</cProd><cEAN>7891111111111</cEAN><xProd>OXIDANTE 20 VOL 1L</xProd><NCM>33059000</NCM>
      <uCom>FR</uCom><qCom>2.0000</qCom><vUnCom>25.00</vUnCom><vProd>50.00</vProd>
      <rastro><nLote>L123</nLote><qLote>2</qLote><dFab>2026-10-01</dFab><dVal>2027-10-01</dVal></rastro>
    </prod></det>
    <det nItem="2"><prod>
      <cProd>SH-500</cProd><cEAN>SEM GTIN</cEAN><xProd>SHAMPOO REVENDA 500ML</xProd><NCM>33051000</NCM>
      <uCom>UN</uCom><qCom>6</qCom><vUnCom>20.00</vUnCom><vProd>120.00</vProd>
    </prod></det>
    <total><ICMSTot><vNF>170.00</vNF></ICMSTot></total>
    <cobr><dup><nDup>001</nDup><dVenc>2027-01-05</dVenc><vDup>85.00</vDup></dup><dup><nDup>002</nDup><dVenc>2027-02-05</dVenc><vDup>85.00</vDup></dup></cobr>
  </infNFe></NFe>
</nfeProc>`;

describe('conversão de unidades e custo médio (puro)', () => {
  it('converte unidade de compra e métricas', () => {
    const tinta = { unidade: 'g', unidade_compra: 'tubo', fator_conversao: 60 };
    expect(paraUnidadeBase(2, 'tubo', tinta)).toBe(120);
    expect(paraUnidadeBase(0.5, 'kg', tinta)).toBe(500);
    expect(paraUnidadeBase(0.045, 'l', { unidade: 'ml' })).toBeCloseTo(45);
    expect(paraUnidadeBase(1, 'ml', tinta)).toBeNull();
  });
  it('custo médio ponderado', () => {
    expect(custoMedio(100, 0.5, 100, 70)).toBeCloseTo(0.6);
    expect(custoMedio(-5, 1, 10, 20)).toBe(2);
  });
  it('lê a NF-e', () => {
    const n = lerNfe(nfeXml());
    expect(n.chave).toBe(CHAVE);
    expect(n.itens).toHaveLength(2);
    expect(n.itens[0].lotes[0]).toMatchObject({ lote: 'L123', validade: '2027-10-01' });
    expect(n.itens[1].ean).toBeNull();
    expect(n.duplicatas.map((d) => d.valor)).toEqual([85, 85]);
    expect(() => lerNfe('<x/>')).toThrow();
  });
});

describe('estoque ERP: ficha técnica, lotes, inventário e NF-e', () => {
  let salaoId: number;
  let dono: Awaited<ReturnType<typeof createTestUsuarioPerfil>>;
  let recep: Awaited<ReturnType<typeof createTestUsuarioPerfil>>;
  let tintaId: number;
  let oxidanteId: number;
  let servicoId: number;
  const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

  beforeAll(async () => {
    salaoId = await createTestSalao('EstoqueERP');
    dono = await createTestUsuarioPerfil(salaoId, 'dono');
    recep = await createTestUsuarioPerfil(salaoId, 'recepcionista');
    tintaId = await createTestProduto(salaoId, { nome: 'Tinta 7.0', unidade: 'g', quantidadeAtual: 0, quantidadeMinima: 60 });
    oxidanteId = await createTestProduto(salaoId, { nome: 'Oxidante 20 vol', unidade: 'ml', quantidadeAtual: 0, quantidadeMinima: 0 });
    servicoId = await createTestServico(salaoId, { nome: 'Coloração', valor: 100 });
  });

  afterAll(async () => {
    await destroyTestSalao(salaoId);
  });

  it('cadastra unidade de compra; recepção não altera custo', async () => {
    const r = await request(app).put(`/api/erp/estoque/produtos/${tintaId}`).set(auth(dono.token))
      .send({ unidadeCompra: 'tubo', fatorConversao: 60, controlaValidade: true, sku: 'TN-70' });
    expect(r.status).toBe(200);
    expect(Number(r.body.fator_conversao)).toBe(60);
    const neg = await request(app).put(`/api/erp/estoque/produtos/${tintaId}`).set(auth(recep.token)).send({ custoUnitario: 1 });
    expect(neg.status).toBe(403);
  });

  it('entrada em tubos com lote/validade e custo médio', async () => {
    const a = await request(app).post(`/api/erp/estoque/produtos/${tintaId}/entrada`).set(auth(dono.token))
      .send({ quantidade: 2, unidade: 'tubo', custoTotal: 60, lote: 'A', validade: '2027-06-01' });
    expect(a.status).toBe(201);
    expect(a.body.quantidadeBase).toBe(120);
    const b = await request(app).post(`/api/erp/estoque/produtos/${tintaId}/entrada`).set(auth(dono.token))
      .send({ quantidade: 1, unidade: 'tubo', custoTotal: 42, lote: 'B', validade: '2026-12-20' });
    expect(b.status).toBe(201);
    const { rows: [p] } = await queryWithTenant(salaoId, `SELECT quantidade_atual, custo_unitario FROM produtos WHERE id = $1`, [tintaId]);
    expect(Number(p.quantidade_atual)).toBe(180);
    expect(Number(p.custo_unitario)).toBeCloseTo(102 / 180, 3);
    const bad = await request(app).post(`/api/erp/estoque/produtos/${tintaId}/entrada`).set(auth(dono.token)).send({ quantidade: 1, unidade: 'ml' });
    expect(bad.status).toBe(400);
  });

  it('saída consome primeiro o lote que vence antes (FEFO) e alerta validade', async () => {
    const s = await request(app).post(`/api/estoque/${tintaId}/movimentacoes`).set(auth(dono.token)).send({ tipo: 'saida', quantidade: 80 });
    expect(s.status).toBe(201);
    const { rows } = await queryWithTenant(salaoId, `SELECT lote, quantidade FROM estoque_lotes WHERE produto_id = $1 ORDER BY lote`, [tintaId]);
    expect(rows.map((l) => [l.lote, Number(l.quantidade)])).toEqual([['A', 100], ['B', 0]]);
    const al = await request(app).get('/api/erp/estoque/alertas?dias=400').set(auth(recep.token));
    expect(al.status).toBe(200);
    expect(al.body.validade.map((l: any) => l.lote)).toEqual(['A']);
  });

  it('ficha técnica converte unidades e alerta custo acima do limite', async () => {
    await request(app).put(`/api/erp/estoque/produtos/${oxidanteId}`).set(auth(dono.token)).send({ custoUnitario: 0.05 });
    const f = await request(app).put(`/api/erp/estoque/fichas/${servicoId}`).set(auth(dono.token)).send({
      itens: [{ produtoId: tintaId, quantidade: 0.5, unidade: 'tubo' }, { produtoId: oxidanteId, quantidade: 0.045, unidade: 'l' }],
    });
    expect(f.status).toBe(200);
    let lista = await request(app).get('/api/erp/estoque/fichas').set(auth(dono.token));
    let ficha = lista.body.find((x: any) => x.servicoId === servicoId);
    expect(ficha.itens.map((i: any) => i.quantidade).sort((a: number, b: number) => a - b)).toEqual([30, 45]);
    // 30 g × 0,5667 + 45 ml × 0,05 ≈ 19,25 → 19,3% de R$ 100: abaixo dos 30%.
    expect(ficha.custoInsumos).toBeCloseTo(19.25, 1);
    expect(ficha.alerta).toBe(false);
    await queryWithTenant(salaoId, `UPDATE saloes SET alerta_custo_insumo_percentual = 15 WHERE id = $1`, [salaoId]);
    lista = await request(app).get('/api/erp/estoque/fichas').set(auth(dono.token));
    ficha = lista.body.find((x: any) => x.servicoId === servicoId);
    expect(ficha.alerta).toBe(true);
  });

  it('inventário: abre, conta, fecha e ajusta o saldo', async () => {
    const a = await request(app).post('/api/erp/estoque/inventarios').set(auth(recep.token)).send({});
    expect(a.status).toBe(201);
    expect((await request(app).post('/api/erp/estoque/inventarios').set(auth(recep.token)).send({})).status).toBe(409);
    const c = await request(app).put(`/api/erp/estoque/inventarios/${a.body.id}/contagens`).set(auth(recep.token))
      .send({ contagens: [{ produtoId: tintaId, quantidade: 90 }] });
    expect(c.status).toBe(204);
    const g = await request(app).get(`/api/erp/estoque/inventarios/${a.body.id}`).set(auth(recep.token));
    expect(g.body.itens.find((i: any) => i.produtoId === tintaId).diferenca).toBe(-10);
    expect((await request(app).post(`/api/erp/estoque/inventarios/${a.body.id}/fechar`).set(auth(recep.token))).status).toBe(403);
    const fe = await request(app).post(`/api/erp/estoque/inventarios/${a.body.id}/fechar`).set(auth(dono.token));
    expect(fe.body.ajustes).toBe(1);
    const { rows: [p] } = await queryWithTenant(salaoId, `SELECT quantidade_atual FROM produtos WHERE id = $1`, [tintaId]);
    expect(Number(p.quantidade_atual)).toBe(90);
  });

  it('NF-e: pré-visualiza, importa estoque + contas a pagar, e recusa duplicada', async () => {
    await request(app).put(`/api/erp/estoque/produtos/${oxidanteId}`).set(auth(dono.token)).send({ codigoBarras: '7891111111111' });
    const pv = await request(app).post('/api/erp/estoque/compras/nfe/previsualizar').set(auth(dono.token)).send({ xml: nfeXml() });
    expect(pv.status).toBe(200);
    expect(pv.body.itens[0].sugestao).toMatchObject({ produtoId: oxidanteId, motivo: 'código de barras' });
    expect(pv.body.itens[1].sugestao).toBeNull();

    const im = await request(app).post('/api/erp/estoque/compras/nfe/importar').set(auth(dono.token)).send({
      xml: nfeXml(),
      itens: [
        { numeroItem: 1, produtoId: oxidanteId, fator: 1000 },
        { numeroItem: 2, novoProduto: { nome: 'Shampoo Revenda 500ml', unidade: 'un', tipo: 'revenda' } },
      ],
    });
    expect(im.status).toBe(201);
    expect(im.body).toMatchObject({ itens: 2, contasPagar: 2 });

    const { rows: [ox] } = await queryWithTenant(salaoId, `SELECT quantidade_atual, custo_unitario FROM produtos WHERE id = $1`, [oxidanteId]);
    expect(Number(ox.quantidade_atual)).toBe(2000);
    expect(Number(ox.custo_unitario)).toBeCloseTo(0.025, 4);
    const { rows: lotes } = await queryWithTenant(salaoId, `SELECT lote, validade::text FROM estoque_lotes WHERE produto_id = $1`, [oxidanteId]);
    expect(lotes).toEqual([{ lote: 'L123', validade: '2027-10-01' }]);
    const { rows: [sh] } = await queryWithTenant(salaoId, `SELECT tipo, quantidade_atual FROM produtos WHERE nome = 'Shampoo Revenda 500ml'`);
    expect(sh.tipo).toBe('revenda');
    expect(Number(sh.quantidade_atual)).toBe(6);
    const { rows: cps } = await queryWithTenant(salaoId, `SELECT valor, vencimento::text FROM contas_pagar ORDER BY vencimento`);
    expect(cps.map((c) => [Number(c.valor), c.vencimento])).toEqual([[85, '2027-01-05'], [85, '2027-02-05']]);

    const dup = await request(app).post('/api/erp/estoque/compras/nfe/importar').set(auth(dono.token)).send({ xml: nfeXml() });
    expect(dup.status).toBe(409);

    // Segunda nota do mesmo fornecedor: o de-para aprendido sugere o produto e o fator.
    const pv2 = await request(app).post('/api/erp/estoque/compras/nfe/previsualizar').set(auth(dono.token))
      .send({ xml: nfeXml(CHAVE.slice(0, -1) + '9') });
    expect(pv2.body.itens[0].sugestao).toMatchObject({ produtoId: oxidanteId, fator: 1000, motivo: 'código do fornecedor' });

    const notas = await request(app).get('/api/erp/estoque/compras/notas').set(auth(dono.token));
    expect(notas.status).toBe(200);
    expect(notas.body).toHaveLength(1);
  });
});
