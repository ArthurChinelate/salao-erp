import crypto from 'crypto';
import { readFileSync } from 'fs';
import path from 'path';
import { lerDadosDanfse, gerarDanfsePdf, XmlNaoENfseError } from '../src/fiscal/danfse';
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import request from 'supertest';
import { app } from '../src/app';
import { queryWithTenant } from '../src/config/db';
import { gerarDps, gerarPedidoCancelamento, DadosDps, dataHoraBrasilia, usaLeiauteNt009 } from '../src/fiscal/dps';
import {
  criarClienteSefin,
  desempacotarXml,
  empacotarXml,
  FalhaSefin,
  RejeicaoSefin,
  Transporte,
  ClienteSefin,
} from '../src/fiscal/sefin';
import { criarProcessadorNfse, FabricaClienteSefin } from '../src/fiscal/nfse';
import { processarFila } from '../src/fiscal/worker';
import { verificarAssinatura } from '../src/fiscal/assinatura';
import {
  createTestSalao,
  destroyTestSalao,
  createTestUsuario,
  createTestServico,
  createTestProfissional,
  createTestCliente,
  signTestToken,
} from './helpers/tenant';
import { gerarPfxTeste } from './helpers/certificado';

process.env.FISCAL_MASTER_KEY = crypto.randomBytes(32).toString('base64');

const CNPJ_SALAO = '11222333000181';
const CNPJ_PARCEIRO = '11222333000181';

const base: DadosDps = {
  ambiente: 'producao',
  emitente: {
    cnpj: CNPJ_SALAO,
    codigoMunicipio: '2606002',
    regime: 'simples',
    regimeApuracaoSn: 1,
    aliquotaIss: null,
    percentualTributosSn: 6,
    serie: 900,
  },
  numero: 5,
  competencia: new Date('2026-11-30T15:00:00Z'),
  agora: new Date('2026-11-30T15:00:00Z'),
  tomador: { cpf: '12345678909', nome: 'Maria & Filhas', email: 'maria@x.com' },
  codigoTributacaoNacional: '060101',
  itens: [
    { descricao: 'Corte', valor: 100, desconto: 10, parceiro: { cnpj: CNPJ_PARCEIRO, nome: 'Ana MEI', cotaParte: 40 } },
    { descricao: 'Escova', valor: 50, desconto: 0, parceiro: { cnpj: CNPJ_PARCEIRO, nome: 'Ana MEI', cotaParte: 20 } },
  ],
};

describe('DPS v1.01', () => {
  it('monta prestador, tomador, valores e a cota-parte do parceiro como dedução tipo 9', () => {
    const { id, xml, valorServicos, valorLiquido } = gerarDps(base);
    expect(id).toBe('DPS260600221122233300018100900000000000000005');
    expect(xml).toContain('<prest><CNPJ>11222333000181</CNPJ><regTrib><opSimpNac>3</opSimpNac><regApTribSN>1</regApTribSN>');
    expect(xml).not.toMatch(/<prest>.*<xNome>.*<\/prest>/); // E0121
    expect(xml).toContain('<toma><CPF>12345678909</CPF><xNome>Maria &amp; Filhas</xNome>');
    expect(xml).toContain('<vServ>150.00</vServ>');
    expect(xml).toContain('<vDescIncond>10.00</vDescIncond>');
    // Simples Nacional não informa dedução (E0441): a cota-parte fica só no texto.
    expect(xml).not.toContain('<vDedRed>');
    expect(xml).not.toContain('<vAjusteBC>');
    expect(xml).toContain('Lei 13.352/2016');
    // O repasse vai na descrição do serviço, com quebra de linha, uma linha por parceiro.
    expect(xml).toMatch(
      /<xDescServ>Corte; Escova\n\nREPASSE AOS PROFISSIONAIS PARCEIROS:\n\n\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2} - ANA MEI NO VALOR DE R\$ 60,00<\/xDescServ>/
    );
    // ISS pelo Simples: sem alíquota na nota; ME/EPP manda o percentual (E0712).
    expect(xml).not.toContain('<pAliq>');
    expect(xml).toContain('<pTotTribSN>6.00</pTotTribSN>');
    expect(xml).not.toContain('<finNFSe>');
    expect(valorServicos).toBe(150);
    expect(valorLiquido).toBe(140);
  });

  it('fora do Simples a cota-parte sai da base como dedução tipo 9, um documento por parceiro', () => {
    const normal = { ...base, emitente: { ...base.emitente, regime: 'normal' as const, aliquotaIss: 5 } };
    const { xml, valorLiquido } = gerarDps(normal);
    expect(xml.match(/<docDedRed>/g)).toHaveLength(1);
    expect(xml).toContain('<tpDedRed>9</tpDedRed>');
    expect(xml).toContain('<vDeducaoReducao>60.00</vDeducaoReducao>');
    expect(valorLiquido).toBe(80);
    const restrita = gerarDps({ ...normal, ambiente: 'homologacao' }).xml;
    expect(restrita).toContain('<vAjusteBC><documentos><docAjusteBC><tpAjusteBC>9</tpAjusteBC>');
    expect(restrita).not.toContain('<vDedRed>');
  });

  it('na produção restrita leva finNFSe, indDest e cNBS antes da descrição', () => {
    const { xml } = gerarDps({ ...base, ambiente: 'homologacao', codigoNbs: '126021000' });
    expect(xml).toContain('<tpAmb>2</tpAmb>');
    expect(xml).toContain('<tpEmit>1</tpEmit><finNFSe>0</finNFSe><cLocEmi>');
    expect(xml).toContain('<cNBS>126021000</cNBS><xDescServ>');
    expect(xml).toContain('</toma><indDest>0</indDest><serv>');
  });

  it('a produção passa para o leiaute da NT 009 em 07/12/2026, ou quando o servidor fixa', () => {
    const normal = { ...base, emitente: { ...base.emitente, regime: 'normal' as const, aliquotaIss: 5 } };
    const antes = gerarDps({ ...normal, agora: new Date('2026-12-07T02:59:00Z') }).xml; // 06/12 23:59 em Brasília
    expect(antes).toContain('<vDedRed>');
    expect(antes).not.toContain('<indDest>');
    const depois = gerarDps({ ...normal, agora: new Date('2026-12-07T03:00:00Z') }).xml;
    expect(depois).toContain('<tpAmb>1</tpAmb>');
    expect(depois).toContain('</toma><indDest>0</indDest><serv>');
    expect(depois).toContain('<vAjusteBC>');
    expect(depois).not.toContain('<vDedRed>');
    vi.stubEnv('FISCAL_LEIAUTE_PRODUCAO', 'nt009');
    expect(usaLeiauteNt009('producao', new Date('2026-12-01T12:00:00Z'))).toBe(true);
    vi.stubEnv('FISCAL_LEIAUTE_PRODUCAO', 'anterior');
    expect(usaLeiauteNt009('producao', new Date('2026-12-20T12:00:00Z'))).toBe(false);
    expect(usaLeiauteNt009('homologacao', new Date('2026-11-01T12:00:00Z'))).toBe(true);
    vi.unstubAllEnvs();
  });

  it('pede a alíquota quando o ISS é por fora do Simples, e omite tomador sem CPF', () => {
    expect(() => gerarDps({ ...base, emitente: { ...base.emitente, regimeApuracaoSn: 2 } })).toThrow(/alíquota/);
    const { xml } = gerarDps({
      ...base,
      emitente: { ...base.emitente, regime: 'normal', aliquotaIss: 5 },
      tomador: { nome: 'Sem CPF' },
    });
    expect(xml).toContain('<pAliq>5.00</pAliq>');
    expect(xml).toContain('<indTotTrib>0</indTotTrib>');
    expect(xml).not.toContain('<toma>');
    expect(xml).not.toContain('<regApTribSN>');
  });

  it('data e hora no formato do XSD, em Brasília e um minuto atrás (E0008)', () => {
    expect(dataHoraBrasilia(new Date('2026-11-30T15:00:30.123Z'))).toBe('2026-11-30T11:59:30-03:00');
  });

  it('pedido de cancelamento com Id PRE + chave + 101101 e justificativa mínima', () => {
    const chave = '1'.repeat(50);
    const p = gerarPedidoCancelamento({ ambiente: 'homologacao', cnpj: CNPJ_SALAO, chave, motivo: '2', justificativa: 'Serviço não foi realizado' });
    expect(p.id).toBe(`PRE${chave}101101`);
    expect(p.xml).toContain('<cMotivo>2</cMotivo>');
    expect(() =>
      gerarPedidoCancelamento({ ambiente: 'homologacao', cnpj: CNPJ_SALAO, chave, motivo: '1', justificativa: 'curta' })
    ).toThrow(/15 a 255/);
  });
});

describe('DANFSe (PDF da NFS-e)', () => {
  // NFS-e de produção restrita, anonimizada (prestador, endereço e assinaturas removidos).
  const xml = readFileSync(path.join(__dirname, 'fixtures', 'nfse-homologacao.xml'), 'utf8');

  it('lê do XML autorizado o que vai no PDF', () => {
    const d = lerDadosDanfse(xml);
    expect(d).toMatchObject({
      chave: '26060022211222333000181000000000000126111756422176',
      homologacao: true,
      numero: '1',
      competencia: '27/11/2026',
      emitidaEm: '30/11/2026 09:19:07',
      numeroDps: '3',
      destinatario: 'O próprio tomador',
      intermediario: null,
    });
    expect(d.urlConsulta).toBe('https://www.nfse.gov.br/ConsultaPublica/?tpc=1&chave=26060022211222333000181000000000000126111756422176');
    expect(d.prestador).toMatchObject({ documento: '11.222.333/0001-81', nome: 'SALAO EXEMPLO LTDA', municipio: 'Garanhuns / PE', cep: '55.293-970' });
    expect(d.tomador).toMatchObject({ documento: '123.456.789-09', nome: 'Cliente Exemplo' });
    expect(d.servico).toMatchObject({ codigo: '06.01.01', descricaoCodigo: 'Barbearia, cabeleireiros, manicuros, pedicuros e congêneres.' });
    expect(d.totais['Valor líquido da NFS-e']).toBe('R$ 239,80');
    expect(d.informacoes).toContain('Simples Nacional: 6,00 %');
  });

  it('gera um PDF de uma página, e recusa XML que não é NFS-e', async () => {
    const pdf = await gerarDanfsePdf(xml, { cancelada: true, prestador: { inscricaoMunicipal: '123.456-0' } });
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(pdf.toString('latin1').match(/\/Type \/Page\b/g)).toHaveLength(1);
    await expect(gerarDanfsePdf('<DPS/>')).rejects.toThrow(XmlNaoENfseError);
  });
});

// --- Sefin simulada ---

const chaveDe = (n: number) => `2606002${CNPJ_SALAO}`.padEnd(49, '0') + String(n % 10);
const xmlNfse = (chave: string, nNFSe: number) =>
  `<NFSe xmlns="http://www.sped.fazenda.gov.br/nfse" versao="1.01"><infNFSe Id="NFS${chave}"><nNFSe>${nNFSe}</nNFSe></infNFSe></NFSe>`;

const json = (status: number, corpo: unknown) => ({ status, body: Buffer.from(JSON.stringify(corpo)) });

describe('cliente da Sefin', () => {
  const credencial = { certPem: 'c', chavePem: 'k' };

  it('emite: manda a DPS em gzip+base64 e lê a NFS-e devolvida', async () => {
    let enviado: any;
    const transporte: Transporte = async (url, o) => {
      enviado = { url, ...o };
      return json(201, { chaveAcesso: chaveDe(1), nfseXmlGZipB64: empacotarXml(xmlNfse(chaveDe(1), 42)), alertas: [{ Codigo: 'A1', Descricao: 'aviso' }] });
    };
    const sefin = criarClienteSefin({ ambiente: 'homologacao', credencial, transporte });
    const nfse = await sefin.emitir('<DPS/>');
    expect(enviado.url).toBe('https://sefin.producaorestrita.nfse.gov.br/SefinNacional/nfse');
    expect(enviado.method).toBe('POST');
    // Com a declaração UTF-8 na frente (rejeição E1229 sem ela).
    expect(desempacotarXml(enviado.json.dpsXmlGZipB64)).toBe('<?xml version="1.0" encoding="UTF-8"?><DPS/>');
    expect(nfse).toMatchObject({ chave: chaveDe(1), numero: '42', alertas: [{ codigo: 'A1', descricao: 'aviso' }] });
  });

  it('separa recusa (4xx com erros) de falha incerta (rede, 5xx)', async () => {
    const recusa = criarClienteSefin({
      ambiente: 'producao',
      credencial,
      transporte: async () => json(400, { erros: [{ Codigo: 'E0712', Descricao: 'Total de tributos' }] }),
    });
    await expect(recusa.emitir('<DPS/>')).rejects.toThrow(RejeicaoSefin);
    await expect(recusa.emitir('<DPS/>')).rejects.toThrow('E0712: Total de tributos');

    const fora = criarClienteSefin({ ambiente: 'producao', credencial, transporte: async () => json(503, {}) });
    await expect(fora.emitir('<DPS/>')).rejects.toThrow(FalhaSefin);
  });

  it('consulta a DPS: 404 é "não virou nota"', async () => {
    const sefin = criarClienteSefin({
      ambiente: 'producao',
      credencial,
      transporte: async (url) =>
        url.includes('/dps/')
          ? url.endsWith('X')
            ? json(404, {})
            : json(200, { chaveAcesso: chaveDe(3) })
          : json(200, { nfseXmlGZipB64: empacotarXml(xmlNfse(chaveDe(3), 9)) }),
    });
    expect(await sefin.consultarDps('X')).toBeNull();
    expect(await sefin.consultarDps('DPS1')).toMatchObject({ chave: chaveDe(3), numero: '9' });
  });
});

// --- Da comanda à nota ---

interface SefinFalsa {
  emitidas: Map<string, { chave: string; numero: number }>; // idDps → nota
  eventos: string[];
  modo: 'ok' | 'recusa' | 'cai-depois-de-emitir';
}

const criarSefinFalsa = (): { estado: SefinFalsa; fabrica: FabricaClienteSefin } => {
  const estado: SefinFalsa = { emitidas: new Map(), eventos: [], modo: 'ok' };
  const fabrica: FabricaClienteSefin = (): ClienteSefin => ({
    async emitir(xml) {
      expect(verificarAssinatura(xml).valida).toBe(true);
      if (estado.modo === 'recusa') throw new RejeicaoSefin(400, [{ codigo: 'E0008', descricao: 'Data no futuro' }]);
      const idDps = xml.match(/Id="(DPS\d+)"/)![1];
      const n = estado.emitidas.size + 1;
      const nota = { chave: chaveDe(n), numero: n };
      estado.emitidas.set(idDps, nota);
      if (estado.modo === 'cai-depois-de-emitir') throw new FalhaSefin('timeout');
      return { chave: nota.chave, numero: String(n), xml: xmlNfse(nota.chave, n), alertas: [] };
    },
    async consultarDps(idDps) {
      const nota = estado.emitidas.get(idDps);
      return nota ? { chave: nota.chave, numero: String(nota.numero), xml: xmlNfse(nota.chave, nota.numero), alertas: [] } : null;
    },
    async obterNfse() {
      throw new Error('não usado');
    },
    async registrarEvento(chave, xml) {
      expect(verificarAssinatura(xml).valida).toBe(true);
      estado.eventos.push(chave);
      return `<evento>${chave}</evento>`;
    },
  });
  return { estado, fabrica };
};

describe('NFS-e de uma comanda', () => {
  let salaoId: number;
  let gestor: string;
  let recepcao: string;
  let profissional: string;
  let servicoId: number;
  let parceiroId: number;
  let clienteId: number;
  const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

  const novaComanda = async (fechada = true) => {
    const { rows } = await queryWithTenant(
      salaoId,
      `INSERT INTO comandas (salao_id, cliente_id, status, valor_total, fechada_em)
       VALUES ($1, $2, $3, 100, CASE WHEN $3 = 'fechada' THEN now() END) RETURNING id`,
      [salaoId, clienteId, fechada ? 'fechada' : 'aberta']
    );
    const comandaId = rows[0].id as number;
    const item = await queryWithTenant(
      salaoId,
      `INSERT INTO comanda_itens (salao_id, comanda_id, servico_id, profissional_id, valor, desconto)
       VALUES ($1, $2, $3, $4, 100, 10) RETURNING id`,
      [salaoId, comandaId, servicoId, parceiroId]
    );
    await queryWithTenant(
      salaoId,
      `INSERT INTO comissoes (salao_id, profissional_id, comanda_item_id, valor) VALUES ($1, $2, $3, 45)`,
      [salaoId, parceiroId, item.rows[0].id]
    );
    return comandaId;
  };
  const nota = async (id: number) => (await queryWithTenant(salaoId, 'SELECT * FROM notas_fiscais WHERE id = $1', [id])).rows[0];

  beforeAll(async () => {
    salaoId = await createTestSalao('NFS-e');
    const g = await createTestUsuario(salaoId, 'gestor');
    const r = await createTestUsuario(salaoId, 'recepcao');
    const p = await createTestUsuario(salaoId, 'profissional', { nome: 'Ana Souza' });
    gestor = signTestToken({ id: g.id, tenantId: salaoId, papel: 'gestor' });
    recepcao = signTestToken({ id: r.id, tenantId: salaoId, papel: 'recepcao' });
    profissional = signTestToken({ id: p.id, tenantId: salaoId, papel: 'profissional' });
    servicoId = await createTestServico(salaoId, { nome: 'Corte feminino', valor: 100 });
    parceiroId = await createTestProfissional(salaoId, p.id, { comissaoPercentual: 50 });
    clienteId = await createTestCliente(salaoId, { nome: 'Maria Cliente' });
    await queryWithTenant(salaoId, `UPDATE clientes SET cpf = '12345678909' WHERE id = $1`, [clienteId]);

    const cfg = await request(app).put('/api/fiscal/config').set(auth(gestor)).send({
      cnpj: CNPJ_SALAO,
      razaoSocial: 'SALAO TESTE LTDA',
      regime: 'simples',
      logradouro: 'R Exemplo',
      numero: '100',
      bairro: 'Centro',
      cep: '55293970',
      codigoMunicipio: '2606002',
      municipio: 'Garanhuns',
      uf: 'PE',
    });
    expect(cfg.status).toBe(200);
    const { pfx, senha } = gerarPfxTeste();
    const cert = await request(app)
      .post('/api/fiscal/certificado')
      .set(auth(gestor))
      .send({ arquivoBase64: pfx.toString('base64'), senha });
    expect(cert.status).toBe(201);
  });

  afterAll(async () => {
    await destroyTestSalao(salaoId);
  });

  it('sem percentual informado, vale 6% nos serviços e 8% nos produtos', async () => {
    const { body } = await request(app).get('/api/fiscal/config').set(auth(gestor));
    expect(body.config).toMatchObject({ percentualTributosSn: 6, percentualTributosProdutos: 8 });
  });

  it('gestor grava o CNPJ do parceiro e o código do serviço', async () => {
    const parc = await request(app)
      .put(`/api/fiscal/parceiros/${parceiroId}`)
      .set(auth(gestor))
      .send({ cnpj: '11.222.333/0001-81', razaoSocial: 'ANA SOUZA MEI' });
    expect(parc.status).toBe(200);
    expect((await request(app).put(`/api/fiscal/parceiros/${parceiroId}`).set(auth(gestor)).send({ cnpj: '11111111111111' })).status).toBe(400);
    // Volta a valer o CNPJ certo (o inválido não gravou).
    const lista = await request(app).get('/api/fiscal/parceiros').set(auth(gestor));
    expect(lista.body.profissionais[0]).toMatchObject({ parceiroCnpj: CNPJ_PARCEIRO, parceiroRazaoSocial: 'ANA SOUZA MEI' });

    const serv = await request(app).put(`/api/fiscal/servicos/${servicoId}`).set(auth(gestor)).send({ codigoTributacaoNacional: '06.01.01' });
    expect(serv.status).toBe(200);
    expect((await request(app).put(`/api/fiscal/servicos/${servicoId}`).set(auth(recepcao)).send({ codigoTributacaoNacional: '060101' })).status).toBe(403);

    // Troca em bloco por categoria: só os serviços da categoria mudam.
    const est1 = await createTestServico(salaoId, { nome: 'Limpeza de pele' });
    const est2 = await createTestServico(salaoId, { nome: 'Drenagem' });
    await queryWithTenant(salaoId, `UPDATE servicos SET categoria = 'Estética' WHERE id = ANY($1)`, [[est1, est2]]);
    const bloco = await request(app)
      .put('/api/fiscal/servicos/categoria')
      .set(auth(gestor))
      .send({ categoria: 'Estética', codigoTributacaoNacional: '06.02.01', codigoNbs: '' });
    expect(bloco.body).toEqual({ atualizados: 2 });
    const servs = (await request(app).get('/api/fiscal/servicos').set(auth(gestor))).body.servicos;
    expect(servs.filter((x: any) => x.categoria === 'Estética').map((x: any) => x.codigoTributacaoNacional)).toEqual(['060201', '060201']);
    expect(servs.find((x: any) => x.id === servicoId)).toMatchObject({ categoria: null, codigoTributacaoNacional: '060101' });
    const semCat = await request(app).put('/api/fiscal/servicos/categoria').set(auth(gestor)).send({ categoria: 'Nada', codigoTributacaoNacional: '060201' });
    expect(semCat.status).toBe(404);
    expect((await request(app).put('/api/fiscal/servicos/categoria').set(auth(gestor)).send({ categoria: 'Estética', codigoTributacaoNacional: '12' })).status).toBe(400);
    expect((await request(app).put('/api/fiscal/servicos/categoria').set(auth(recepcao)).send({ categoria: 'Estética', codigoTributacaoNacional: '060201' })).status).toBe(403);
    await queryWithTenant(salaoId, `UPDATE servicos SET removido_em = now() WHERE id = ANY($1)`, [[est1, est2]]);
  });

  it('recepção emite a NFS-e da comanda fechada; o worker autoriza na Sefin', async () => {
    const comandaId = await novaComanda();
    const res = await request(app).post(`/api/fiscal/comandas/${comandaId}/nfse`).set(auth(recepcao));
    expect(res.status).toBe(201);
    expect(res.body.notas).toHaveLength(1);
    const [criada] = res.body.notas;
    expect(criada).toMatchObject({ numero: 1, codigoTributacaoNacional: '060101', valor: 90 });

    const pendente = await nota(criada.id);
    expect(pendente.status).toBe('pendente');
    // Salão do Simples: sem dedução (E0441), o repasse ao parceiro vai na descrição.
    expect(pendente.xml_gerado).not.toContain('<vAjusteBC>');
    expect(pendente.xml_gerado).toContain('11.222.333/0001-81 - ANA SOUZA MEI NO VALOR DE R$ 45,00');
    expect(pendente.xml_gerado).toContain('<toma><CPF>12345678909</CPF><xNome>Maria Cliente</xNome>');

    // Repetir não duplica.
    expect((await request(app).post(`/api/fiscal/comandas/${comandaId}/nfse`).set(auth(recepcao))).status).toBe(409);

    const { estado, fabrica } = criarSefinFalsa();
    await processarFila({ saloes: [salaoId], processador: criarProcessadorNfse(fabrica) });
    const autorizada = await nota(criada.id);
    expect(autorizada).toMatchObject({ status: 'autorizada', chave: chaveDe(1), numero_nfse: '1' });
    expect(autorizada.autorizada_em).not.toBeNull();
    expect(estado.emitidas.size).toBe(1);

    const lista = await request(app).get(`/api/fiscal/notas?comandaId=${comandaId}`).set(auth(recepcao));
    expect(lista.body.notas[0]).toMatchObject({ status: 'autorizada', numeroNfse: '1', clienteNome: 'Maria Cliente' });
    const xml = await request(app).get(`/api/fiscal/notas/${criada.id}/xml`).set(auth(recepcao));
    expect(xml.status).toBe(200);
    expect(xml.text).toContain(`NFS${chaveDe(1)}`);
    const pdf = await request(app).get(`/api/fiscal/notas/${criada.id}/pdf`).set(auth(recepcao)).buffer(true).parse((r, cb) => {
      const partes: Buffer[] = [];
      r.on('data', (p: Buffer) => partes.push(p));
      r.on('end', () => cb(null, Buffer.concat(partes)));
    });
    expect(pdf.status).toBe(200);
    expect(pdf.headers['content-type']).toBe('application/pdf');
    expect((pdf.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');
    const imp = await request(app).get(`/api/fiscal/notas/${criada.id}/impressao`).set(auth(recepcao));
    expect(imp.status).toBe(200);
    expect(imp.body.dados).toMatchObject({ numero: '1', chave: chaveDe(1) });
    expect(imp.body.qrCode).toMatch(/^data:image\/png;base64,/);
    expect((await request(app).get(`/api/fiscal/notas/${criada.id}/impressao`).set(auth(profissional))).status).toBe(403);

    // Cancelamento: só gestor, com evento registrado.
    const corpo = { motivo: '1', justificativa: 'Valor do serviço lançado errado' };
    expect((await request(app).post(`/api/fiscal/notas/${criada.id}/cancelar`).set(auth(recepcao)).send(corpo)).status).toBe(403);
    // A rota fala com a Sefin de verdade; aqui só a validação (o fluxo vai no teste seguinte).
    const semMotivo = await request(app).post(`/api/fiscal/notas/${criada.id}/cancelar`).set(auth(gestor)).send({ justificativa: 'x' });
    expect(semMotivo.status).toBe(400);
  });

  it('cancela pela Sefin e registra o evento', async () => {
    const { cancelarNfse } = await import('../src/fiscal/nfse');
    const comandaId = await novaComanda();
    const { body } = await request(app).post(`/api/fiscal/comandas/${comandaId}/nfse`).set(auth(gestor));
    const { estado, fabrica } = criarSefinFalsa();
    await processarFila({ saloes: [salaoId], processador: criarProcessadorNfse(fabrica) });
    const id = body.notas[0].id;
    expect((await nota(id)).status).toBe('autorizada');

    await cancelarNfse(salaoId, id, { motivo: '2', justificativa: 'Cliente desistiu do serviço', usuarioId: 1 }, fabrica);
    const cancelada = await nota(id);
    expect(cancelada.status).toBe('cancelada');
    expect(cancelada.cancelada_em).not.toBeNull();
    expect(estado.eventos).toEqual([cancelada.chave]);
    const ev = await queryWithTenant(salaoId, 'SELECT * FROM eventos_fiscais WHERE nota_fiscal_id = $1', [id]);
    expect(ev.rows[0]).toMatchObject({ tipo: 'cancelamento', status: 'registrado', codigo_motivo: '2' });

    // Depois de cancelada, a comanda pode ter uma nota nova.
    expect((await request(app).post(`/api/fiscal/comandas/${comandaId}/nfse`).set(auth(gestor))).status).toBe(201);
  });

  it('recusa da Sefin vira rejeitada com o código, e libera emitir de novo com outro número', async () => {
    const comandaId = await novaComanda();
    const { body } = await request(app).post(`/api/fiscal/comandas/${comandaId}/nfse`).set(auth(gestor));
    const { estado, fabrica } = criarSefinFalsa();
    estado.modo = 'recusa';
    await processarFila({ saloes: [salaoId], processador: criarProcessadorNfse(fabrica) });
    const rejeitada = await nota(body.notas[0].id);
    expect(rejeitada).toMatchObject({ status: 'rejeitada', motivo: 'E0008: Data no futuro' });

    const de_novo = await request(app).post(`/api/fiscal/comandas/${comandaId}/nfse`).set(auth(gestor));
    expect(de_novo.status).toBe(201);
    expect(de_novo.body.notas[0].numero).toBe(body.notas[0].numero + 1);
  });

  it('resposta perdida: na tentativa seguinte o worker acha a nota pela DPS e não emite duas vezes', async () => {
    // Tira da fila as notas que os testes anteriores deixaram pendentes.
    await queryWithTenant(salaoId, `UPDATE notas_fiscais SET status = 'erro' WHERE status = 'pendente'`);
    const comandaId = await novaComanda();
    const { body } = await request(app).post(`/api/fiscal/comandas/${comandaId}/nfse`).set(auth(gestor));
    const id = body.notas[0].id;
    const { estado, fabrica } = criarSefinFalsa();
    estado.modo = 'cai-depois-de-emitir';
    const processador = criarProcessadorNfse(fabrica);
    await processarFila({ saloes: [salaoId], processador });
    expect(await nota(id)).toMatchObject({ status: 'pendente', tentativas: 1, motivo: 'timeout' });

    estado.modo = 'ok';
    await queryWithTenant(salaoId, 'UPDATE notas_fiscais SET proxima_tentativa_em = now() WHERE id = $1', [id]);
    await processarFila({ saloes: [salaoId], processador });
    expect(await nota(id)).toMatchObject({ status: 'autorizada', tentativas: 2 });
    expect(estado.emitidas.size).toBe(1);
  });

  it('recusa comanda aberta, profissional não emite, e produção fica travada sem a chave do servidor', async () => {
    const aberta = await novaComanda(false);
    const r1 = await request(app).post(`/api/fiscal/comandas/${aberta}/nfse`).set(auth(gestor));
    expect(r1.status).toBe(400);
    expect(r1.body.error).toMatch(/Feche a comanda/);

    const fechada = await novaComanda();
    expect((await request(app).post(`/api/fiscal/comandas/${fechada}/nfse`).set(auth(profissional))).status).toBe(403);

    await queryWithTenant(salaoId, `UPDATE salao_fiscal SET ambiente = 'producao'`);
    try {
      const r2 = await request(app).post(`/api/fiscal/comandas/${fechada}/nfse`).set(auth(gestor));
      expect(r2.status).toBe(400);
      expect(r2.body.error).toMatch(/produção/);
    } finally {
      await queryWithTenant(salaoId, `UPDATE salao_fiscal SET ambiente = 'homologacao'`);
    }
  });

  it('a nota de teste não impede emitir a nota real da mesma comanda', async () => {
    const comandaId = await novaComanda();
    const teste = await request(app).post(`/api/fiscal/comandas/${comandaId}/nfse`).set(auth(recepcao));
    expect(teste.status).toBe(201);
    expect((await request(app).post(`/api/fiscal/comandas/${comandaId}/nfse`).set(auth(recepcao))).status).toBe(409);
    const antes = await request(app).get('/api/fiscal/notas').query({ comandaId }).set(auth(recepcao));
    expect(antes.body.ambienteAtual).toBe('homologacao');

    await queryWithTenant(salaoId, `UPDATE salao_fiscal SET ambiente = 'producao'`);
    vi.stubEnv('FISCAL_PERMITIR_PRODUCAO', 'true');
    try {
      const real = await request(app).post(`/api/fiscal/comandas/${comandaId}/nfse`).set(auth(recepcao));
      expect(real.status).toBe(201);
      const lista = await request(app).get('/api/fiscal/notas').query({ comandaId }).set(auth(recepcao));
      expect(lista.body.ambienteAtual).toBe('producao');
      expect(lista.body.notas.map((n: any) => n.ambiente).sort()).toEqual(['homologacao', 'producao']);
      // Na produção também só uma viva.
      expect((await request(app).post(`/api/fiscal/comandas/${comandaId}/nfse`).set(auth(recepcao))).status).toBe(409);
      await queryWithTenant(salaoId, `DELETE FROM notas_fiscais WHERE comanda_id = $1 AND ambiente = 'producao'`, [comandaId]);
    } finally {
      vi.unstubAllEnvs();
      await queryWithTenant(salaoId, `UPDATE salao_fiscal SET ambiente = 'homologacao'`);
    }
  });

  it('reenviar só vale para nota com erro técnico', async () => {
    const comandaId = await novaComanda();
    const { body } = await request(app).post(`/api/fiscal/comandas/${comandaId}/nfse`).set(auth(gestor));
    const id = body.notas[0].id;
    expect((await request(app).post(`/api/fiscal/notas/${id}/reenviar`).set(auth(gestor))).status).toBe(409);
    await queryWithTenant(salaoId, `UPDATE notas_fiscais SET status = 'erro', tentativas = 5 WHERE id = $1`, [id]);
    expect((await request(app).post(`/api/fiscal/notas/${id}/reenviar`).set(auth(gestor))).status).toBe(200);
    expect(await nota(id)).toMatchObject({ status: 'pendente', tentativas: 1 });
  });
});
