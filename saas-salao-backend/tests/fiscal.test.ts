import crypto from 'crypto';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { app } from '../src/app';
import { queryWithTenant } from '../src/config/db';
import { cifrar, decifrar, CofreIndisponivelError } from '../src/fiscal/cofre';
import { lerCertificadoA1, CertificadoInvalidoError } from '../src/fiscal/certificado';
import { assinarXml, verificarAssinatura } from '../src/fiscal/assinatura';
import { gerarDpsTeste, idDps } from '../src/fiscal/dps';
import { processarFila, processarFase0, MAX_TENTATIVAS } from '../src/fiscal/worker';
import { cnpjValido } from '../src/utils/cnpj';
import { createTestSalao, destroyTestSalao, createTestUsuario, signTestToken } from './helpers/tenant';
import { gerarPfxTeste } from './helpers/certificado';

const CHAVE_TESTE = crypto.randomBytes(32).toString('base64');
process.env.FISCAL_MASTER_KEY = CHAVE_TESTE;

const configValida = {
  cnpj: '11.222.333/0001-81',
  razaoSocial: 'SALAO TESTE LTDA',
  nomeFantasia: 'Salão Teste',
  inscricaoMunicipal: '123.456-0',
  inscricaoEstadual: '1336586-00',
  regime: 'simples',
  logradouro: 'R Exemplo',
  numero: '100',
  bairro: 'Centro',
  cep: '55.293-970',
  codigoMunicipio: '2606002',
  municipio: 'Garanhuns',
  uf: 'pe',
};

describe('cofre fiscal', () => {
  it('cifra e decifra no mesmo salão e campo, e recusa outro contexto', () => {
    const pacote = cifrar(1, 'pfx', Buffer.from('segredo'));
    expect(pacote.includes(Buffer.from('segredo'))).toBe(false);
    expect(decifrar(1, 'pfx', pacote).toString()).toBe('segredo');
    expect(() => decifrar(2, 'pfx', pacote)).toThrow();
    expect(() => decifrar(1, 'senha_pfx', pacote)).toThrow();
  });

  it('exige FISCAL_MASTER_KEY', () => {
    delete process.env.FISCAL_MASTER_KEY;
    try {
      expect(() => cifrar(1, 'pfx', Buffer.from('x'))).toThrow(CofreIndisponivelError);
    } finally {
      process.env.FISCAL_MASTER_KEY = CHAVE_TESTE;
    }
  });
});

describe('certificado A1 e assinatura', () => {
  it('lê titular, CNPJ e validade do e-CNPJ', () => {
    const { pfx, senha } = gerarPfxTeste();
    const cert = lerCertificadoA1(pfx, senha);
    expect(cert.cnpj).toBe('11222333000181');
    expect(cert.titular).toBe('SALAO TESTE LTDA');
    expect(cert.validoAte.getTime()).toBeGreaterThan(Date.now());
  });

  it('recusa senha errada e certificado sem CNPJ', () => {
    const { pfx } = gerarPfxTeste();
    expect(() => lerCertificadoA1(pfx, 'errada')).toThrow(CertificadoInvalidoError);
    const semCnpj = gerarPfxTeste({ comCnpj: false });
    expect(() => lerCertificadoA1(semCnpj.pfx, semCnpj.senha)).toThrow(/e-CNPJ/);
    expect(() => lerCertificadoA1(Buffer.from('não é pfx'), 'x')).toThrow(CertificadoInvalidoError);
  });

  it('assina a DPS (sha256) e a NFC-e (sha1), e detecta adulteração', () => {
    const { pfx, senha } = gerarPfxTeste();
    const cert = lerCertificadoA1(pfx, senha);
    const dps = gerarDpsTeste({ codigoMunicipio: '2606002', cnpj: cert.cnpj, razaoSocial: 'X', serie: 900, numero: 1 });
    const assinado = assinarXml(dps.xml, { elemento: 'infDPS', chavePem: cert.chavePem, certPem: cert.certPem, algoritmo: 'sha256' });
    expect(assinado).toContain('<Signature');
    expect(assinado).toContain('rsa-sha256');
    expect(verificarAssinatura(assinado)).toEqual({ valida: true });
    expect(verificarAssinatura(assinado.replace('<tpAmb>2', '<tpAmb>1')).valida).toBe(false);

    const nfce = '<NFe xmlns="http://www.portalfiscal.inf.br/nfe"><infNFe Id="NFe123" versao="4.00"><x>1</x></infNFe></NFe>';
    const nfceAssinada = assinarXml(nfce, { elemento: 'infNFe', chavePem: cert.chavePem, certPem: cert.certPem, algoritmo: 'sha1' });
    expect(nfceAssinada).toContain('rsa-sha1');
    expect(verificarAssinatura(nfceAssinada).valida).toBe(true);
  });

  it('monta o Id da DPS no formato nacional (45 caracteres)', () => {
    const id = idDps('2606002', '11222333000181', 900, 1);
    expect(id).toBe('DPS260600221122233300018100900000000000000001');
    expect(id).toHaveLength(45);
  });

  it('valida CNPJ pelos dígitos verificadores', () => {
    expect(cnpjValido('11222333000181')).toBe(true);
    expect(cnpjValido('11444777000161')).toBe(true);
    expect(cnpjValido('11222333000180')).toBe(false);
    expect(cnpjValido('11111111111111')).toBe(false);
  });
});

describe('/api/fiscal', () => {
  let salaoId: number;
  let outroSalaoId: number;
  let gestorToken: string;
  let recepcaoToken: string;

  beforeAll(async () => {
    salaoId = await createTestSalao();
    outroSalaoId = await createTestSalao();
    const gestor = await createTestUsuario(salaoId, 'gestor');
    gestorToken = signTestToken({ id: gestor.id, tenantId: salaoId, papel: 'gestor' });
    const recepcao = await createTestUsuario(salaoId, 'recepcao');
    recepcaoToken = signTestToken({ id: recepcao.id, tenantId: salaoId, papel: 'recepcao' });
  });

  afterAll(async () => {
    await destroyTestSalao(salaoId);
    await destroyTestSalao(outroSalaoId);
  });

  const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

  it('é só da gestão', async () => {
    const res = await request(app).get('/api/fiscal/config').set(auth(recepcaoToken));
    expect(res.status).toBe(403);
  });

  it('não aceita certificado antes dos dados fiscais', async () => {
    const { pfx, senha } = gerarPfxTeste();
    const res = await request(app)
      .post('/api/fiscal/certificado')
      .set(auth(gestorToken))
      .send({ arquivoBase64: pfx.toString('base64'), senha });
    expect(res.status).toBe(400);
  });

  it('valida e salva os dados fiscais', async () => {
    const ruim = await request(app).put('/api/fiscal/config').set(auth(gestorToken)).send({ ...configValida, cnpj: '11222333000180' });
    expect(ruim.status).toBe(400);
    expect(ruim.body.error).toMatch(/CNPJ/);

    const ok = await request(app).put('/api/fiscal/config').set(auth(gestorToken)).send(configValida);
    expect(ok.status).toBe(200);

    const lido = await request(app).get('/api/fiscal/config').set(auth(gestorToken));
    expect(lido.body.config).toMatchObject({
      cnpj: '11222333000181',
      cep: '55293970',
      uf: 'PE',
      ambiente: 'homologacao',
      serieDps: 900,
      proximoNumeroDps: 1,
    });
    expect(lido.body.certificado).toBeNull();
  });

  it('recusa certificado de outro CNPJ e com senha errada', async () => {
    const outro = gerarPfxTeste({ cnpj: '11444777000161' });
    const deOutro = await request(app)
      .post('/api/fiscal/certificado')
      .set(auth(gestorToken))
      .send({ arquivoBase64: outro.pfx.toString('base64'), senha: outro.senha });
    expect(deOutro.status).toBe(400);
    expect(deOutro.body.error).toMatch(/outro CNPJ/);

    const { pfx } = gerarPfxTeste();
    const senhaErrada = await request(app)
      .post('/api/fiscal/certificado')
      .set(auth(gestorToken))
      .send({ arquivoBase64: pfx.toString('base64'), senha: 'errada' });
    expect(senhaErrada.status).toBe(400);
    expect(senhaErrada.body.error).toMatch(/Senha/);
  });

  it('guarda o A1 cifrado e só devolve metadados', async () => {
    const { pfx, senha } = gerarPfxTeste();
    const res = await request(app)
      .post('/api/fiscal/certificado')
      .set(auth(gestorToken))
      .send({ arquivoBase64: pfx.toString('base64'), senha });
    expect(res.status).toBe(201);
    expect(res.body.certificado).toMatchObject({ cnpj: '11222333000181', titular: 'SALAO TESTE LTDA' });
    expect(JSON.stringify(res.body)).not.toContain(senha);

    const { rows } = await queryWithTenant(salaoId, 'SELECT pfx_cifrado, senha_cifrada FROM certificados_fiscais WHERE salao_id = $1', [salaoId]);
    expect(rows[0].pfx_cifrado.includes(pfx.subarray(0, 64))).toBe(false);
    expect(rows[0].senha_cifrada.toString('utf8')).not.toContain(senha);

    const lido = await request(app).get('/api/fiscal/config').set(auth(gestorToken));
    expect(lido.body.certificado.diasParaVencer).toBeGreaterThan(300);
    expect(JSON.stringify(lido.body)).not.toMatch(/pfx|senha/i);
  });

  it('não deixa trocar o CNPJ para um diferente do certificado', async () => {
    const res = await request(app).put('/api/fiscal/config').set(auth(gestorToken)).send({ ...configValida, cnpj: '11444777000161' });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/certificado/);
  });

  it('o certificado de um salão é invisível para outro (RLS)', async () => {
    const { rows } = await queryWithTenant(outroSalaoId, 'SELECT * FROM certificados_fiscais');
    expect(rows).toHaveLength(0);
  });

  it('assina uma DPS de teste com o A1 do salão (critério da fase 0)', async () => {
    const res = await request(app).post('/api/fiscal/teste-assinatura').set(auth(gestorToken));
    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
    expect(res.body.idDps).toBe('DPS260600221122233300018100900000000000000001');
    expect(verificarAssinatura(res.body.xmlAssinado).valida).toBe(true);
  });

  describe('worker fiscal', () => {
    const enfileirar = async (xml: string | null) => {
      const { rows } = await queryWithTenant(
        salaoId,
        `INSERT INTO notas_fiscais (salao_id, tipo, ambiente, xml_gerado) VALUES ($1, 'nfse', 'homologacao', $2) RETURNING id`,
        [salaoId, xml]
      );
      return rows[0].id as number;
    };
    const nota = async (id: number) =>
      (await queryWithTenant(salaoId, 'SELECT * FROM notas_fiscais WHERE id = $1', [id])).rows[0];

    it('pega a nota pendente, assina e deixa em assinada', async () => {
      const dps = gerarDpsTeste({ codigoMunicipio: '2606002', cnpj: '11222333000181', razaoSocial: 'X', serie: 900, numero: 2 });
      const id = await enfileirar(dps.xml);
      const n = await processarFila({ saloes: [salaoId], processador: processarFase0 });
      expect(n).toBe(1);
      const depois = await nota(id);
      expect(depois.status).toBe('assinada');
      expect(depois.tentativas).toBe(1);
      expect(verificarAssinatura(depois.xml_assinado).valida).toBe(true);
      // Já processada: uma segunda passada não pega de novo.
      expect(await processarFila({ saloes: [salaoId], processador: processarFase0 })).toBe(0);
    });

    it('nota sem XML é rejeitada com motivo', async () => {
      const id = await enfileirar(null);
      await processarFila({ saloes: [salaoId], processador: processarFase0 });
      expect(await nota(id)).toMatchObject({ status: 'rejeitada', motivo: 'Nota sem XML gerado.' });
    });

    it('falha técnica volta para a fila com espera e desiste em erro', async () => {
      const id = await enfileirar('<x/>');
      const falha = async () => {
        throw new Error('SEFAZ fora do ar');
      };
      await processarFila({ saloes: [salaoId], processador: falha });
      let n = await nota(id);
      expect(n).toMatchObject({ status: 'pendente', tentativas: 1, motivo: 'SEFAZ fora do ar' });
      expect(new Date(n.proxima_tentativa_em).getTime()).toBeGreaterThan(Date.now());

      // Simula o tempo passando até a última tentativa.
      for (let i = 1; i < MAX_TENTATIVAS; i++) {
        await queryWithTenant(salaoId, 'UPDATE notas_fiscais SET proxima_tentativa_em = now() WHERE id = $1', [id]);
        await processarFila({ saloes: [salaoId], processador: falha });
      }
      n = await nota(id);
      expect(n).toMatchObject({ status: 'erro', tentativas: MAX_TENTATIVAS });
    });
  });
});
