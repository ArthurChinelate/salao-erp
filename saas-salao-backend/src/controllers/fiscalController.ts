import { Request, Response } from 'express';
import { queryWithTenant, withTenantTransaction } from '../config/db';
import { cifrar, cofreDisponivel, CofreIndisponivelError } from '../fiscal/cofre';
import { CertificadoInvalidoError, lerCertificadoA1 } from '../fiscal/certificado';
import { carregarCertificado, salvarCertificado, SemCertificadoError } from '../fiscal/cofreCertificado';
import { assinarXml, verificarAssinatura } from '../fiscal/assinatura';
import { gerarDpsTeste } from '../fiscal/dps';
import { producaoLiberada } from '../fiscal/nfse';
import { cnpjValido, somenteDigitos } from '../utils/cnpj';

// Configurações > Fiscal (só gestor). O .pfx, a senha e o CSC entram por aqui
// e nunca saem: as respostas só trazem metadados.

class ErroValidacao extends Error {}

const REGIMES = ['mei', 'simples', 'normal'];
const AMBIENTES = ['homologacao', 'producao'];
const PFX_MAX_BYTES = 64 * 1024; // um A1 tem poucos KB

const texto = (v: unknown, max = 200) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);

const diasAte = (data: Date) => Math.floor((data.getTime() - Date.now()) / 86_400_000);

const metadadosCertificado = (c: any) =>
  c
    ? {
        titular: c.titular,
        cnpj: c.cnpj,
        emissor: c.emissor,
        validoDe: c.valido_de,
        validoAte: c.valido_ate,
        diasParaVencer: diasAte(new Date(c.valido_ate)),
        enviadoEm: c.enviado_em,
      }
    : null;

export const getConfigFiscal = async (req: Request, res: Response) => {
  const tenantId = req.user!.tenantId;
  try {
    const [config, cert] = await Promise.all([
      queryWithTenant(tenantId, 'SELECT * FROM salao_fiscal WHERE salao_id = $1', [tenantId]),
      queryWithTenant(
        tenantId,
        'SELECT titular, cnpj, emissor, valido_de, valido_ate, enviado_em FROM certificados_fiscais WHERE salao_id = $1',
        [tenantId]
      ),
    ]);
    const c = config.rows[0];
    res.json({
      cofreDisponivel: cofreDisponivel(),
      producaoLiberada: producaoLiberada(),
      config: c
        ? {
            cnpj: c.cnpj,
            razaoSocial: c.razao_social,
            nomeFantasia: c.nome_fantasia,
            inscricaoMunicipal: c.inscricao_municipal,
            inscricaoEstadual: c.inscricao_estadual,
            regime: c.regime,
            logradouro: c.logradouro,
            numero: c.numero,
            complemento: c.complemento,
            bairro: c.bairro,
            cep: c.cep,
            codigoMunicipio: c.codigo_municipio,
            municipio: c.municipio,
            uf: c.uf,
            ambiente: c.ambiente,
            serieDps: c.serie_dps,
            proximoNumeroDps: Number(c.proximo_numero_dps),
            serieNfce: c.serie_nfce,
            proximoNumeroNfce: Number(c.proximo_numero_nfce),
            cscId: c.csc_id,
            cscConfigurado: !!c.csc_cifrado,
            regimeApuracaoSn: c.regime_apuracao_sn,
            aliquotaIss: c.aliquota_iss === null ? null : Number(c.aliquota_iss),
            percentualTributosSn: Number(c.percentual_tributos_sn),
            percentualTributosProdutos: Number(c.percentual_tributos_produtos),
          }
        : null,
      certificado: metadadosCertificado(cert.rows[0]),
    });
  } catch (error) {
    console.error('[ERROR] Falha ao buscar configuração fiscal:', error);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};

const inteiroEntre = (v: unknown, min: number, max: number) =>
  Number.isInteger(v) && (v as number) >= min && (v as number) <= max ? (v as number) : null;

export const updateConfigFiscal = async (req: Request, res: Response) => {
  const tenantId = req.user!.tenantId;
  const b = req.body as Record<string, unknown>;

  const cnpj = somenteDigitos(b.cnpj);
  const cep = somenteDigitos(b.cep);
  const codigoMunicipio = somenteDigitos(b.codigoMunicipio);
  const uf = typeof b.uf === 'string' ? b.uf.trim().toUpperCase() : '';
  const razaoSocial = texto(b.razaoSocial);
  const logradouro = texto(b.logradouro);
  const numero = texto(b.numero, 20);
  const bairro = texto(b.bairro, 100);
  const municipio = texto(b.municipio, 100);
  const ambiente = b.ambiente ?? 'homologacao';
  const serieDps = b.serieDps === undefined ? 900 : inteiroEntre(b.serieDps, 1, 99999);
  const proximoNumeroDps = b.proximoNumeroDps === undefined ? 1 : inteiroEntre(b.proximoNumeroDps, 1, 999_999_999_999_999);
  const serieNfce = b.serieNfce === undefined ? 1 : inteiroEntre(b.serieNfce, 0, 999);
  const proximoNumeroNfce = b.proximoNumeroNfce === undefined ? 1 : inteiroEntre(b.proximoNumeroNfce, 1, 999_999_999);

  const regimeApuracaoSn = b.regimeApuracaoSn === undefined ? 1 : inteiroEntre(b.regimeApuracaoSn, 1, 3);
  const percentual = (v: unknown, max: number) =>
    v === undefined || v === null || v === '' ? null : Number.isFinite(Number(v)) && Number(v) >= 0 && Number(v) <= max ? Number(v) : NaN;
  const aliquotaIss = percentual(b.aliquotaIss, 5);
  // Sem valor informado, valem os padrões: 6% serviços, 8% produtos.
  const percentualTributosSn = percentual(b.percentualTributosSn, 100) ?? 6;
  const percentualTributosProdutos = percentual(b.percentualTributosProdutos, 100) ?? 8;

  const erros: string[] = [];
  if (regimeApuracaoSn === null) erros.push('Regime de apuração do Simples deve ser 1, 2 ou 3.');
  if (Number.isNaN(aliquotaIss)) erros.push('Alíquota do ISS deve ficar entre 0 e 5%.');
  if (Number.isNaN(percentualTributosSn) || Number.isNaN(percentualTributosProdutos)) {
    erros.push('Percentual de tributos deve ficar entre 0 e 100%.');
  }
  if (!cnpjValido(cnpj)) erros.push('CNPJ inválido.');
  if (!razaoSocial) erros.push('Razão social é obrigatória.');
  if (!REGIMES.includes(b.regime as string)) erros.push('Regime deve ser mei, simples ou normal.');
  if (!logradouro || !numero || !bairro || !municipio) erros.push('Endereço incompleto (logradouro, número, bairro, município).');
  if (!/^\d{8}$/.test(cep)) erros.push('CEP deve ter 8 dígitos.');
  if (!/^\d{7}$/.test(codigoMunicipio)) erros.push('Código do município (IBGE) deve ter 7 dígitos.');
  if (!/^[A-Z]{2}$/.test(uf)) erros.push('UF inválida.');
  if (!AMBIENTES.includes(ambiente as string)) erros.push('Ambiente deve ser homologacao ou producao.');
  if (serieDps === null || proximoNumeroDps === null) erros.push('Série ou próximo número da DPS inválido.');
  if (serieNfce === null || proximoNumeroNfce === null) erros.push('Série ou próximo número da NFC-e inválido.');
  if (erros.length) return res.status(400).json({ error: erros.join(' ') });

  // CSC: string nova = troca; ausente/vazio = mantém o atual.
  const csc = texto(b.csc, 64);
  if (csc && !cofreDisponivel()) {
    return res.status(503).json({ error: 'O cofre fiscal não está configurado no servidor (FISCAL_MASTER_KEY).' });
  }

  try {
    await withTenantTransaction(tenantId, async (client) => {
      const cert = await client.query('SELECT cnpj FROM certificados_fiscais WHERE salao_id = $1', [tenantId]);
      if (cert.rows[0] && cert.rows[0].cnpj !== cnpj) {
        throw new ErroValidacao('O CNPJ não é o mesmo do certificado A1 cadastrado. Troque o certificado antes.');
      }
      await client.query(
        `INSERT INTO salao_fiscal (salao_id, cnpj, razao_social, nome_fantasia, inscricao_municipal, inscricao_estadual,
           regime, logradouro, numero, complemento, bairro, cep, codigo_municipio, municipio, uf, ambiente,
           serie_dps, proximo_numero_dps, serie_nfce, proximo_numero_nfce, csc_id, csc_cifrado,
           regime_apuracao_sn, aliquota_iss, percentual_tributos_sn, percentual_tributos_produtos, atualizado_em)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22,
           $23, $24, $25, $26, now())
         ON CONFLICT (salao_id) DO UPDATE SET
           cnpj = EXCLUDED.cnpj, razao_social = EXCLUDED.razao_social, nome_fantasia = EXCLUDED.nome_fantasia,
           inscricao_municipal = EXCLUDED.inscricao_municipal, inscricao_estadual = EXCLUDED.inscricao_estadual,
           regime = EXCLUDED.regime, logradouro = EXCLUDED.logradouro, numero = EXCLUDED.numero,
           complemento = EXCLUDED.complemento, bairro = EXCLUDED.bairro, cep = EXCLUDED.cep,
           codigo_municipio = EXCLUDED.codigo_municipio, municipio = EXCLUDED.municipio, uf = EXCLUDED.uf,
           ambiente = EXCLUDED.ambiente, serie_dps = EXCLUDED.serie_dps, proximo_numero_dps = EXCLUDED.proximo_numero_dps,
           serie_nfce = EXCLUDED.serie_nfce, proximo_numero_nfce = EXCLUDED.proximo_numero_nfce,
           csc_id = EXCLUDED.csc_id, csc_cifrado = COALESCE(EXCLUDED.csc_cifrado, salao_fiscal.csc_cifrado),
           regime_apuracao_sn = EXCLUDED.regime_apuracao_sn, aliquota_iss = EXCLUDED.aliquota_iss,
           percentual_tributos_sn = EXCLUDED.percentual_tributos_sn,
           percentual_tributos_produtos = EXCLUDED.percentual_tributos_produtos,
           atualizado_em = now()`,
        [
          tenantId,
          cnpj,
          razaoSocial,
          texto(b.nomeFantasia),
          texto(b.inscricaoMunicipal, 30),
          texto(b.inscricaoEstadual, 30),
          b.regime,
          logradouro,
          numero,
          texto(b.complemento, 100),
          bairro,
          cep,
          codigoMunicipio,
          municipio,
          uf,
          ambiente,
          serieDps,
          proximoNumeroDps,
          serieNfce,
          proximoNumeroNfce,
          texto(b.cscId, 10),
          csc ? cifrar(tenantId, 'csc', Buffer.from(csc, 'utf8')) : null,
          regimeApuracaoSn,
          aliquotaIss,
          percentualTributosSn,
          percentualTributosProdutos,
        ]
      );
    });
    res.json({ ok: true });
  } catch (error) {
    if (error instanceof ErroValidacao) return res.status(400).json({ error: error.message });
    console.error('[ERROR] Falha ao salvar configuração fiscal:', error);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};


export const uploadCertificado = async (req: Request, res: Response) => {
  const tenantId = req.user!.tenantId;
  const { arquivoBase64, senha } = req.body as { arquivoBase64?: unknown; senha?: unknown };

  if (!cofreDisponivel()) {
    return res.status(503).json({ error: 'O cofre fiscal não está configurado no servidor (FISCAL_MASTER_KEY).' });
  }
  if (typeof arquivoBase64 !== 'string' || !arquivoBase64) {
    return res.status(400).json({ error: 'Envie o arquivo .pfx do certificado A1.' });
  }
  if (typeof senha !== 'string' || !senha) {
    return res.status(400).json({ error: 'Informe a senha do certificado.' });
  }
  const pfx = Buffer.from(arquivoBase64.replace(/^data:[^,]*,/, ''), 'base64');
  if (pfx.length === 0 || pfx.length > PFX_MAX_BYTES) {
    return res.status(400).json({ error: 'Arquivo vazio ou grande demais para um certificado A1.' });
  }

  let cert;
  try {
    cert = lerCertificadoA1(pfx, senha);
  } catch (e) {
    if (e instanceof CertificadoInvalidoError) return res.status(400).json({ error: e.message });
    throw e;
  }
  if (cert.validoAte.getTime() < Date.now()) {
    return res.status(400).json({ error: `Este certificado venceu em ${cert.validoAte.toLocaleDateString('pt-BR')}.` });
  }

  try {
    await withTenantTransaction(tenantId, async (client) => {
      const config = await client.query('SELECT cnpj FROM salao_fiscal WHERE salao_id = $1', [tenantId]);
      if (!config.rows[0]) throw new ErroValidacao('Salve os dados fiscais (com o CNPJ) antes de enviar o certificado.');
      if (config.rows[0].cnpj !== cert.cnpj) {
        throw new ErroValidacao('Este certificado é de outro CNPJ, diferente do cadastrado nos dados fiscais.');
      }
      await salvarCertificado(client, tenantId, pfx, senha, cert);
    });
    res.status(201).json({
      certificado: {
        titular: cert.titular,
        cnpj: cert.cnpj,
        emissor: cert.emissor,
        validoDe: cert.validoDe,
        validoAte: cert.validoAte,
        diasParaVencer: diasAte(cert.validoAte),
      },
    });
  } catch (error) {
    if (error instanceof ErroValidacao) return res.status(400).json({ error: error.message });
    console.error('[ERROR] Falha ao salvar certificado:', error);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};

export const removerCertificado = async (req: Request, res: Response) => {
  const tenantId = req.user!.tenantId;
  try {
    await queryWithTenant(tenantId, 'DELETE FROM certificados_fiscais WHERE salao_id = $1', [tenantId]);
    res.json({ ok: true });
  } catch (error) {
    console.error('[ERROR] Falha ao remover certificado:', error);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};

// Critério de saída da fase 0: assinar uma DPS de teste com o A1 do salão e
// conferir a assinatura. Nada vai para o governo; o XML é sempre tpAmb 2.
export const testarAssinatura = async (req: Request, res: Response) => {
  const tenantId = req.user!.tenantId;
  try {
    const resultado = await withTenantTransaction(tenantId, async (client) => {
      const config = await client.query('SELECT * FROM salao_fiscal WHERE salao_id = $1', [tenantId]);
      if (!config.rows[0]) throw new ErroValidacao('Salve os dados fiscais antes de testar.');
      const cert = await carregarCertificado(client, tenantId);
      const c = config.rows[0];
      const dps = gerarDpsTeste({
        codigoMunicipio: c.codigo_municipio,
        cnpj: c.cnpj,
        razaoSocial: c.razao_social,
        serie: c.serie_dps,
        numero: 1,
      });
      const xmlAssinado = assinarXml(dps.xml, {
        elemento: 'infDPS',
        chavePem: cert.chavePem,
        certPem: cert.certPem,
        algoritmo: 'sha256',
      });
      return { idDps: dps.id, xmlAssinado, verificacao: verificarAssinatura(xmlAssinado) };
    });
    res.json({ ok: resultado.verificacao.valida, ...resultado });
  } catch (error) {
    if (error instanceof ErroValidacao || error instanceof SemCertificadoError) {
      return res.status(400).json({ error: error.message });
    }
    if (error instanceof CofreIndisponivelError) return res.status(503).json({ error: error.message });
    console.error('[ERROR] Falha no teste de assinatura:', error);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};
