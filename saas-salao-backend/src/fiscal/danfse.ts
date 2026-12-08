import PDFDocument from 'pdfkit';
import QRCode from 'qrcode';
import { DOMParser, Element } from '@xmldom/xmldom';

// DANFSe (Documento Auxiliar da NFS-e) gerado aqui a partir do XML
// autorizado: a API nacional que gerava o PDF foi suspensa em 03/08/2026, e o
// contribuinte passou a gerar o seu. Segue os blocos do leiaute DANFSe v2.0
// (NT 008): cabeçalho com QR Code e chave, identificação, emitente, tomador,
// intermediário, serviço, tributação municipal e federal, totais e
// informações complementares. Nota de homologação leva o aviso "sem validade
// jurídica"; nota cancelada leva a marca d'água "CANCELADA".

type El = Element;

// O XML da NFS-e não traz a inscrição municipal do prestador quando ele é o
// emitente (vem do cadastro nacional); o sistema completa com o que tem.
export interface ComplementoPrestador {
  inscricaoMunicipal?: string | null;
}

const filhos = (pai: El | null | undefined, nome: string): El[] => {
  if (!pai) return [];
  const lista = pai.getElementsByTagNameNS('*', nome);
  return Array.from({ length: lista.length }, (_, i) => lista.item(i) as El);
};

// Caminho "a/b/c" a partir de um elemento; o primeiro de cada nível.
const no = (pai: El | null | undefined, caminho: string): El | null => {
  let atual: El | null | undefined = pai;
  for (const parte of caminho.split('/')) {
    if (!atual) return null;
    const proximo: El | undefined = filhos(atual, parte).find((f) => f.parentNode === atual);
    atual = proximo ?? null;
  }
  return atual ?? null;
};

const txt = (pai: El | null | undefined, caminho: string): string | undefined => {
  const v = no(pai, caminho)?.textContent?.trim();
  return v ? v : undefined;
};

const TRACO = '-';

const brl = new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const dinheiro = (v?: string | number) =>
  v === undefined || v === '' || !Number.isFinite(Number(v)) ? TRACO : `R$ ${brl.format(Number(v))}`;
const percentual = (v?: string) => (v === undefined || !Number.isFinite(Number(v)) ? TRACO : `${brl.format(Number(v))} %`);

const data = (v?: string) => {
  const m = v && /^(\d{4})-(\d{2})-(\d{2})/.exec(v);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : TRACO;
};
const dataHora = (v?: string) => {
  const m = v && /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})/.exec(v);
  return m ? `${m[3]}/${m[2]}/${m[1]} ${m[4]}:${m[5]}:${m[6]}` : TRACO;
};

const documento = (pessoa: El | null) => {
  const cnpj = txt(pessoa, 'CNPJ');
  if (cnpj?.length === 14) return cnpj.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5');
  const cpf = txt(pessoa, 'CPF');
  if (cpf?.length === 11) return cpf.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4');
  return txt(pessoa, 'NIF') ?? TRACO;
};

const telefone = (v?: string) => {
  const d = (v ?? '').replace(/\D/g, '');
  if (d.length === 10) return d.replace(/^(\d{2})(\d{4})(\d{4})$/, '($1) $2-$3');
  if (d.length === 11) return d.replace(/^(\d{2})(\d{5})(\d{4})$/, '($1) $2-$3');
  return v || TRACO;
};

const cep = (v?: string) => (v?.length === 8 ? v.replace(/^(\d{2})(\d{3})(\d{3})$/, '$1.$2-$3') : v ?? TRACO);

const OP_SIMPLES: Record<string, string> = {
  '1': 'Não Optante',
  '2': 'Optante - Microempreendedor Individual (MEI)',
  '3': 'Optante - Microempresa ou Empresa de Pequeno Porte (ME/EPP)',
};
const APURACAO_SN: Record<string, string> = {
  '1': 'Tributos federais e municipal pelo Simples Nacional',
  '2': 'Tributos federais pelo Simples Nacional; ISSQN por fora',
  '3': 'Tributos federais e municipal por fora do Simples Nacional',
};
const TRIB_ISSQN: Record<string, string> = {
  '1': 'Operação Tributável',
  '2': 'Imunidade',
  '3': 'Exportação de serviço',
  '4': 'Não Incidência',
};
const RET_ISSQN: Record<string, string> = { '1': 'Não Retido', '2': 'Retido pelo Tomador', '3': 'Retido pelo Intermediário' };
const REG_ESP: Record<string, string> = {
  '0': 'Nenhum',
  '1': 'Ato Cooperado',
  '2': 'Estimativa',
  '3': 'Microempresa Municipal',
  '4': 'Notário ou Registrador',
  '5': 'Profissional Autônomo',
  '6': 'Sociedade de Profissionais',
  '9': 'Outros',
};
const SITUACAO: Record<string, string> = {
  '100': 'NFS-e Gerada',
  '101': 'NFS-e de Substituição Gerada',
  '102': 'NFS-e de Decisão Judicial',
  '103': 'NFS-e Avulsa',
  '107': 'NFS-e MEI',
};
const EMITENTE: Record<string, string> = { '1': 'Prestador', '2': 'Tomador', '3': 'Intermediário' };
const desc = (tabela: Record<string, string>, v?: string) => (v === undefined ? TRACO : tabela[v] ?? v);

export class XmlNaoENfseError extends Error {}

export interface DadosDanfse {
  chave: string;
  urlConsulta: string;
  homologacao: boolean;
  municipioEmissor: string;
  numero: string;
  competencia: string;
  emitidaEm: string;
  numeroDps: string;
  serieDps: string;
  dpsEmitidaEm: string;
  emitente: string;
  situacao: string;
  prestador: Pessoa & { simples: string; apuracao: string };
  tomador: Pessoa | null;
  destinatario: string;
  intermediario: Pessoa | null;
  servico: { codigo: string; nbs: string; local: string; descricaoCodigo: string; descricao: string };
  municipal: Record<string, string> | null;
  federal: Record<string, string>;
  totais: Record<string, string>;
  informacoes: string;
}

interface Pessoa {
  documento: string;
  inscricaoMunicipal: string;
  telefone: string;
  nome: string;
  endereco: string;
  municipio: string;
  cep: string;
  email: string;
}

const pessoa = (p: El | null, municipioPadrao?: { codigo?: string; nome?: string }): Pessoa | null => {
  if (!p) return null;
  const end = no(p, 'end') ?? no(p, 'enderNac');
  const nac = no(end, 'endNac') ?? end;
  const codigo = txt(nac, 'cMun');
  const rua = [txt(end, 'xLgr'), txt(end, 'nro'), txt(end, 'xCpl'), txt(end, 'xBairro')].filter(Boolean).join(', ');
  const uf = txt(nac, 'UF');
  const nomeMunicipio = codigo && codigo === municipioPadrao?.codigo ? municipioPadrao.nome : undefined;
  return {
    documento: documento(p),
    inscricaoMunicipal: txt(p, 'IM') ?? TRACO,
    telefone: telefone(txt(p, 'fone')),
    nome: txt(p, 'xNome') ?? TRACO,
    endereco: rua || TRACO,
    municipio: nomeMunicipio ? `${nomeMunicipio}${uf ? ` / ${uf}` : ''}` : codigo ? `IBGE ${codigo}${uf ? ` / ${uf}` : ''}` : TRACO,
    cep: cep(txt(nac, 'CEP')),
    email: txt(p, 'email') ?? TRACO,
  };
};

export const lerDadosDanfse = (xml: string): DadosDanfse => {
  const doc = new DOMParser().parseFromString(xml, 'text/xml');
  const inf = doc.documentElement ? filhos(doc.documentElement, 'infNFSe')[0] ?? null : null;
  const id = inf?.getAttribute('Id');
  if (!inf || !id) throw new XmlNaoENfseError('O XML não é de uma NFS-e nacional autorizada.');
  const chave = id.replace(/^NFS/, '');
  const dps = no(inf, 'DPS/infDPS');
  const emit = no(inf, 'emit');
  const regTrib = no(dps, 'prest/regTrib');
  const serv = no(dps, 'serv');
  const valDps = no(dps, 'valores');
  const tribMun = no(valDps, 'trib/tribMun');
  const tribFed = no(valDps, 'trib/tribFed');
  const valNfse = no(inf, 'valores');
  const totTrib = no(valDps, 'trib/totTrib');
  const cLocEmi = txt(dps, 'cLocEmi');
  const xLocEmi = txt(inf, 'xLocEmi');
  const ufEmit = txt(emit, 'enderNac/UF');
  const municipioEmissor = { codigo: cLocEmi, nome: xLocEmi };

  // Prestador emitente: nome e endereço vêm do cadastro nacional (emit).
  const prestador = pessoa(emit, municipioEmissor) ?? pessoa(no(dps, 'prest'), municipioEmissor)!;
  const tomadorEl = no(dps, 'toma');
  const tomador = pessoa(tomadorEl, municipioEmissor);
  const indDest = txt(dps, 'indDest') ?? txt(dps, 'IBSCBS/indDest');

  const cTribNac = txt(serv, 'cServ/cTribNac');
  const local = (nome?: string) => (nome ? `${nome}${ufEmit ? ` / ${ufEmit}` : ''} / BR` : TRACO);

  const tribIss = txt(tribMun, 'tribISSQN');
  const semIss = tribIss === undefined || tribIss === '4';

  const totais = [
    txt(totTrib, 'pTotTribSN') !== undefined ? `Simples Nacional: ${percentual(txt(totTrib, 'pTotTribSN'))}` : null,
    txt(totTrib, 'vTotTrib/vTotTribFed') !== undefined
      ? `Federais: ${dinheiro(txt(totTrib, 'vTotTrib/vTotTribFed'))}; Estaduais: ${dinheiro(txt(totTrib, 'vTotTrib/vTotTribEst'))}; Municipais: ${dinheiro(txt(totTrib, 'vTotTrib/vTotTribMun'))}`
      : null,
    txt(totTrib, 'pTotTrib/pTotTribFed') !== undefined
      ? `Federais: ${percentual(txt(totTrib, 'pTotTrib/pTotTribFed'))}; Estaduais: ${percentual(txt(totTrib, 'pTotTrib/pTotTribEst'))}; Municipais: ${percentual(txt(totTrib, 'pTotTrib/pTotTribMun'))}`
      : null,
  ].filter(Boolean);
  const informacoes = [
    txt(serv, 'infoCompl/xInfComp') ? `Inf. Cont.: ${txt(serv, 'infoCompl/xInfComp')}` : null,
    txt(inf, 'xOutInf') ? `Inf. A. T. Mun.: ${txt(inf, 'xOutInf')}` : null,
    totais.length ? `Totais aproximados dos tributos cfe. Lei nº 12.741/2012: ${totais.join('; ')}` : null,
  ]
    .filter(Boolean)
    .join(' | ');

  const deducoes = txt(valNfse, 'vDR') ?? txt(valDps, 'vDedRed/vDR');

  return {
    chave,
    urlConsulta: `https://www.nfse.gov.br/ConsultaPublica/?tpc=1&chave=${chave}`,
    homologacao: txt(dps, 'tpAmb') === '2' || txt(inf, 'ambGer') === '2' && txt(dps, 'tpAmb') !== '1',
    municipioEmissor: xLocEmi ? `${xLocEmi}${ufEmit ? ` - ${ufEmit}` : ''}` : TRACO,
    numero: txt(inf, 'nNFSe') ?? TRACO,
    competencia: data(txt(dps, 'dCompet')),
    emitidaEm: dataHora(txt(inf, 'dhProc')),
    numeroDps: txt(dps, 'nDPS') ?? TRACO,
    serieDps: txt(dps, 'serie') ?? TRACO,
    dpsEmitidaEm: dataHora(txt(dps, 'dhEmi')),
    emitente: desc(EMITENTE, txt(dps, 'tpEmit')),
    situacao: desc(SITUACAO, txt(inf, 'cStat')),
    prestador: {
      ...prestador,
      simples: desc(OP_SIMPLES, txt(regTrib, 'opSimpNac')),
      apuracao: desc(APURACAO_SN, txt(regTrib, 'regApTribSN')),
    },
    tomador,
    destinatario: indDest === '0' && tomador ? 'O próprio tomador' : indDest === '1' ? 'Outro (ver XML)' : TRACO,
    intermediario: pessoa(no(dps, 'interm'), municipioEmissor),
    servico: {
      codigo: cTribNac ? cTribNac.replace(/^(\d{2})(\d{2})(\d{2})$/, '$1.$2.$3') : TRACO,
      nbs: txt(serv, 'cServ/cNBS') ?? TRACO,
      local: local(txt(inf, 'xLocPrestacao')),
      descricaoCodigo: txt(inf, 'xTribMun') ?? txt(inf, 'xTribNac') ?? TRACO,
      descricao: txt(serv, 'cServ/xDescServ') ?? TRACO,
    },
    municipal: semIss
      ? null
      : {
          'Tributação do ISSQN': desc(TRIB_ISSQN, tribIss),
          'Município de incidência': local(txt(inf, 'xLocIncid')),
          'Regime especial': desc(REG_ESP, txt(regTrib, 'regEspTrib')),
          'Retenção do ISSQN': desc(RET_ISSQN, txt(tribMun, 'tpRetISSQN')),
          'Deduções / reduções': dinheiro(deducoes),
          'Desconto incondicionado': dinheiro(txt(valDps, 'vDescCondIncond/vDescIncond')),
          'Base de cálculo': dinheiro(txt(valNfse, 'vBC')),
          'Alíquota aplicada': percentual(txt(valNfse, 'pAliqAplic')),
          'ISSQN apurado': dinheiro(txt(valNfse, 'vISSQN')),
        },
    federal: {
      IRRF: dinheiro(txt(tribFed, 'vRetIRRF')),
      'Contribuição previdenciária': dinheiro(txt(tribFed, 'vRetCP')),
      CSLL: dinheiro(txt(tribFed, 'vRetCSLL')),
      PIS: dinheiro(txt(tribFed, 'piscofins/vPis')),
      COFINS: dinheiro(txt(tribFed, 'piscofins/vCofins')),
    },
    totais: {
      'Valor do serviço': dinheiro(txt(valDps, 'vServPrest/vServ')),
      'Desconto condicionado': dinheiro(txt(valDps, 'vDescCondIncond/vDescCond')),
      'Desconto incondicionado': dinheiro(txt(valDps, 'vDescCondIncond/vDescIncond')),
      'Retenções': dinheiro(txt(valNfse, 'vTotalRet')),
      'Valor líquido da NFS-e': dinheiro(txt(valNfse, 'vLiq')),
    },
    informacoes,
  };
};

// --- Desenho ---

const MM = 72 / 25.4;
const MARGEM = 8 * MM;
const LARGURA = 595.28 - 2 * MARGEM;
const CINZA = '#f2f2f2';

export const gerarDanfsePdf = async (
  xml: string,
  { cancelada = false, prestador }: { cancelada?: boolean; prestador?: ComplementoPrestador } = {}
): Promise<Buffer> => {
  const d = lerDadosDanfse(xml);
  if (prestador?.inscricaoMunicipal && d.prestador.inscricaoMunicipal === TRACO) {
    d.prestador.inscricaoMunicipal = prestador.inscricaoMunicipal;
  }
  const qr = await QRCode.toBuffer(d.urlConsulta, { margin: 0, width: 240, errorCorrectionLevel: 'M' });

  const pdf = new PDFDocument({ size: 'A4', margin: MARGEM, info: { Title: `DANFSe ${d.numero}`, Subject: `NFS-e ${d.chave}`, Creator: 'Salão ERP' } });
  const partes: Buffer[] = [];
  pdf.on('data', (p: Buffer) => partes.push(p));
  const fim = new Promise<Buffer>((resolve) => pdf.on('end', () => resolve(Buffer.concat(partes))));

  let y = MARGEM;
  const x0 = MARGEM;

  const titulo = (texto: string) => {
    pdf.rect(x0, y, LARGURA, 12).fill(CINZA);
    pdf.fillColor('#000').font('Helvetica-Bold').fontSize(7.5).text(texto, x0 + 3, y + 3, { width: LARGURA - 6 });
    y += 13;
  };

  // Uma linha de até 4 campos (rótulo pequeno em cima, valor embaixo).
  const linha = (campos: [string, string][], colunas = 4) => {
    const w = LARGURA / colunas;
    let altura = 0;
    campos.forEach(([rotulo, valor], i) => {
      const span = campos.length === 1 ? colunas : i === campos.length - 1 ? colunas - i : 1;
      const largura = w * span - 4;
      pdf.font('Helvetica-Bold').fontSize(6);
      const hr = pdf.heightOfString(rotulo, { width: largura });
      pdf.font('Helvetica').fontSize(7.5);
      const hv = pdf.heightOfString(valor || TRACO, { width: largura });
      altura = Math.max(altura, hr + hv + 2);
    });
    campos.forEach(([rotulo, valor], i) => {
      const span = campos.length === 1 ? colunas : i === campos.length - 1 ? colunas - i : 1;
      const x = x0 + w * i + 2;
      const largura = w * span - 4;
      pdf.fillColor('#000').font('Helvetica-Bold').fontSize(6).text(rotulo, x, y, { width: largura });
      const hr = pdf.heightOfString(rotulo, { width: largura });
      pdf.font('Helvetica').fontSize(7.5).text(valor || TRACO, x, y + hr + 1, { width: largura });
    });
    y += altura + 3;
  };

  const separador = () => {
    pdf.moveTo(x0, y).lineTo(x0 + LARGURA, y).lineWidth(0.5).strokeColor('#999').stroke();
    y += 3;
  };

  // Cabeçalho
  const alturaCab = 78;
  pdf.rect(x0, y, LARGURA, alturaCab).lineWidth(0.8).strokeColor('#000').stroke();
  pdf.fillColor('#000').font('Helvetica-Bold').fontSize(11).text('DANFSe v2.0', x0 + 6, y + 8);
  pdf.font('Helvetica').fontSize(7.5).text('Documento Auxiliar da NFS-e', x0 + 6, y + 22);
  pdf.font('Helvetica-Bold').fontSize(8).text(`Município emissor: ${d.municipioEmissor}`, x0 + 6, y + 40, { width: 250 });
  if (d.homologacao) {
    pdf.fillColor('#d00000').font('Helvetica-Bold').fontSize(8)
      .text('NFS-E EMITIDA EM AMBIENTE DE HOMOLOGAÇÃO - SEM VALIDADE JURÍDICA', x0 + 6, y + 56, { width: 300 });
    pdf.fillColor('#000');
  }
  const qrTam = 66;
  const xQr = x0 + LARGURA - qrTam - 6;
  pdf.image(qr, xQr, y + 6, { width: qrTam, height: qrTam });
  pdf.font('Helvetica-Bold').fontSize(6).text('CHAVE DE ACESSO DA NFS-e', xQr - 230, y + 10, { width: 220, align: 'right' });
  pdf.font('Helvetica').fontSize(7).text(d.chave, xQr - 230, y + 18, { width: 220, align: 'right' });
  pdf.fontSize(6).text(
    'A autenticidade desta NFS-e pode ser verificada pela leitura deste código QR ou pela consulta da chave de acesso no portal nacional da NFS-e.',
    xQr - 190,
    y + 40,
    { width: 180, align: 'right' }
  );
  y += alturaCab + 4;

  titulo('IDENTIFICAÇÃO DA NFS-e');
  linha([
    ['Número da NFS-e', d.numero],
    ['Competência da NFS-e', d.competencia],
    ['Data e hora da emissão da NFS-e', d.emitidaEm],
    ['Situação', d.situacao],
  ]);
  linha([
    ['Número da DPS', d.numeroDps],
    ['Série da DPS', d.serieDps],
    ['Data e hora da emissão da DPS', d.dpsEmitidaEm],
    ['Emitente da NFS-e', d.emitente],
  ]);

  const blocoPessoa = (nome: string, p: Pessoa | null, extra?: [string, string][]) => {
    titulo(nome);
    if (!p) {
      linha([[nome.includes('INTERMEDIÁRIO') ? 'Intermediário' : 'Tomador', 'NÃO IDENTIFICADO NA NFS-e']]);
      return;
    }
    linha([
      ['CNPJ / CPF / NIF', p.documento],
      ['Inscrição municipal', p.inscricaoMunicipal],
      ['Telefone', p.telefone],
      ['E-mail', p.email],
    ]);
    linha([['Nome / Nome empresarial', p.nome]]);
    linha([
      ['Endereço', p.endereco],
      ['Município', p.municipio],
      ['CEP', p.cep],
    ], 3);
    if (extra) linha(extra, 2);
  };

  blocoPessoa('EMITENTE DA NFS-e (PRESTADOR DO SERVIÇO)', d.prestador, [
    ['Simples Nacional na data de competência', d.prestador.simples],
    ['Regime de apuração tributária pelo SN', d.prestador.apuracao],
  ]);
  blocoPessoa('TOMADOR DO SERVIÇO', d.tomador, [['Destinatário do serviço', d.destinatario]]);
  blocoPessoa('INTERMEDIÁRIO DO SERVIÇO', d.intermediario);

  titulo('SERVIÇO PRESTADO');
  linha([
    ['Código de tributação nacional', d.servico.codigo],
    ['Código NBS', d.servico.nbs],
    ['Local da prestação', d.servico.local],
  ], 3);
  linha([['Descrição do código de tributação', d.servico.descricaoCodigo]]);
  linha([['Descrição do serviço', d.servico.descricao]]);

  titulo('TRIBUTAÇÃO MUNICIPAL (ISSQN)');
  if (d.municipal) {
    const m = Object.entries(d.municipal);
    for (let i = 0; i < m.length; i += 3) linha(m.slice(i, i + 3) as [string, string][], 3);
  } else {
    linha([['ISSQN', 'Sem incidência de ISSQN na NFS-e']]);
  }

  titulo('TRIBUTAÇÃO FEDERAL');
  const f = Object.entries(d.federal) as [string, string][];
  linha(f.slice(0, 3), 3);
  linha(f.slice(3), 2);

  titulo('VALOR TOTAL DA NFS-e');
  const t = Object.entries(d.totais) as [string, string][];
  linha(t.slice(0, 3), 3);
  linha(t.slice(3), 2);

  titulo('INFORMAÇÕES COMPLEMENTARES');
  linha([['', d.informacoes || TRACO]]);
  separador();
  pdf.font('Helvetica').fontSize(6).fillColor('#555')
    .text(`Gerado pelo Salão ERP a partir do XML da NFS-e ${d.numero} · chave ${d.chave}`, x0, y, { width: LARGURA, align: 'center' });

  if (cancelada) {
    pdf.save();
    pdf.rotate(-35, { origin: [297, 420] });
    pdf.fillColor('#a6a6a6').opacity(0.45).font('Helvetica-Bold').fontSize(90).text('CANCELADA', 40, 380, { width: 520, align: 'center' });
    pdf.restore();
  }

  pdf.end();
  return fim;
};
