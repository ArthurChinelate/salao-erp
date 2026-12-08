// DPS (Declaração de Prestação de Serviço) da NFS-e Nacional, leiaute v1.01.
//
// O salão declara, a Sefin Nacional valida e devolve a NFS-e. Montada a partir
// dos XSDs oficiais (DPS_v1.01 / tiposComplexos_v1.01). Pontos que vieram de
// regras de rejeição conhecidas, não do XSD, estão comentados no lugar.

export const NAMESPACE_NFSE = 'http://www.sped.fazenda.gov.br/nfse';
export const VERSAO_LEIAUTE = '1.01';
const VER_APLIC = 'SALAOERP-1.0';

export type AmbienteFiscal = 'homologacao' | 'producao';
export type Regime = 'mei' | 'simples' | 'normal';

// Id = "DPS" + código IBGE do município emissor (7) + tipo de inscrição
// (1 = CPF, 2 = CNPJ) + inscrição (14) + série (5) + número (15) = 45 caracteres.
export const idDps = (codigoMunicipio: string, cnpj: string, serie: number, numero: number | bigint): string => {
  if (!/^\d{7}$/.test(codigoMunicipio)) throw new Error('Código de município (IBGE) inválido.');
  if (!/^\d{14}$/.test(cnpj)) throw new Error('CNPJ inválido.');
  const s = String(serie).padStart(5, '0');
  const n = String(numero).padStart(15, '0');
  if (s.length !== 5 || n.length !== 15) throw new Error('Série ou número fora do tamanho.');
  return `DPS${codigoMunicipio}2${cnpj}${s}${n}`;
};

export const escaparXml = (v: string) =>
  v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');

// O XSD não aceita "Z" nem milissegundos: data e hora com o fuso de Brasília.
// Recua um minuto, porque um relógio adiantado faz a Sefin recusar a DPS como
// emitida no futuro (rejeição E0008).
export const dataHoraBrasilia = (data = new Date()) => {
  const deslocada = new Date(data.getTime() - 3 * 3_600_000 - 60_000);
  return `${deslocada.toISOString().slice(0, 19)}-03:00`;
};

export const dataBrasilia = (data: Date) => new Date(data.getTime() - 3 * 3_600_000).toISOString().slice(0, 10);

const valor = (v: number) => (Math.round(v * 100) / 100).toFixed(2);

const brl = new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const cnpjFormatado = (c: string) => c.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5');

// Bloco que o salão põe na descrição do serviço quando há parceiro:
// "REPASSE AOS PROFISSIONAIS PARCEIROS:" e uma linha por CNPJ com o valor.
export const textoRepasse = (cotas: CotaParte[]) =>
  cotas.length
    ? 'REPASSE AOS PROFISSIONAIS PARCEIROS:\n\n' +
      cotas
        .map((c) => `${cnpjFormatado(c.cnpj)} - ${c.nome.trim().toLocaleUpperCase('pt-BR')} NO VALOR DE R$ ${brl.format(c.valor)}`)
        .join('\n')
    : '';

const tag = (nome: string, conteudo: string | number | undefined | null) =>
  conteudo === undefined || conteudo === null || conteudo === '' ? '' : `<${nome}>${conteudo}</${nome}>`;

const texto = (nome: string, v: string | undefined | null, max: number) =>
  v && v.trim() ? tag(nome, escaparXml(v.trim().replace(/\s+/g, ' ').slice(0, max))) : '';

const OP_SIMPLES: Record<Regime, number> = { normal: 1, mei: 2, simples: 3 };

export interface EmitenteDps {
  cnpj: string;
  codigoMunicipio: string;
  regime: Regime;
  regimeApuracaoSn: 1 | 2 | 3;
  aliquotaIss: number | null;
  percentualTributosSn: number | null;
  serie: number;
}

export interface TomadorDps {
  cpf?: string | null;
  cnpj?: string | null;
  nome: string;
  email?: string | null;
}

export interface ItemDps {
  descricao: string;
  valor: number; // bruto, antes do desconto
  desconto: number;
  // Lei do Salão Parceiro: a parte do profissional-parceiro neste item.
  parceiro?: { cnpj: string; nome: string; cotaParte: number } | null;
}

// Leiaute da NT 009 (finNFSe e indDest em infDPS, cNBS antes de xDescServ,
// cota-parte em vAjusteBC). A produção restrita exige desde 20/10/2026; a
// produção troca na data abaixo (cronograma do portal de 25/11/2026: 07/12).
// Se a Sefin mudar a data, FISCAL_LEIAUTE_PRODUCAO=nt009 ou =anterior fixa o
// leiaute da produção sem esperar um deploy.
export const INICIO_NT009_PRODUCAO = '2026-12-07';
export const usaLeiauteNt009 = (ambiente: AmbienteFiscal, agora = new Date()) => {
  if (ambiente === 'homologacao') return true;
  const fixo = process.env.FISCAL_LEIAUTE_PRODUCAO;
  if (fixo === 'nt009') return true;
  if (fixo === 'anterior') return false;
  return dataBrasilia(agora) >= INICIO_NT009_PRODUCAO;
};

export interface DadosDps {
  ambiente: AmbienteFiscal;
  emitente: EmitenteDps;
  numero: number | bigint;
  competencia: Date;
  tomador?: TomadorDps | null;
  codigoTributacaoNacional: string;
  codigoNbs?: string | null;
  itens: ItemDps[];
  agora?: Date;
}

export interface CotaParte {
  cnpj: string;
  nome: string;
  valor: number;
}

// Soma as cotas-parte por parceiro: a DPS leva um documento de dedução por
// profissional-parceiro, não um por item.
export const cotasPorParceiro = (itens: ItemDps[]): CotaParte[] => {
  const porCnpj = new Map<string, CotaParte>();
  for (const i of itens) {
    if (!i.parceiro || i.parceiro.cotaParte <= 0) continue;
    const atual = porCnpj.get(i.parceiro.cnpj) ?? { cnpj: i.parceiro.cnpj, nome: i.parceiro.nome, valor: 0 };
    atual.valor = Math.round((atual.valor + i.parceiro.cotaParte) * 100) / 100;
    porCnpj.set(i.parceiro.cnpj, atual);
  }
  return [...porCnpj.values()];
};

const tomadorXml = (t: TomadorDps | null | undefined) => {
  if (!t) return '';
  const doc = t.cnpj ? tag('CNPJ', t.cnpj) : t.cpf ? tag('CPF', t.cpf) : '';
  // Sem CPF/CNPJ a DPS vai sem tomador (consumidor não identificado).
  if (!doc) return '';
  return `<toma>${doc}${texto('xNome', t.nome, 300)}${texto('email', t.email, 80)}</toma>`;
};

export const gerarDps = (d: DadosDps): { id: string; xml: string; valorServicos: number; valorLiquido: number } => {
  const e = d.emitente;
  if (!/^\d{6}$/.test(d.codigoTributacaoNacional)) throw new Error('Código de tributação nacional inválido.');
  if (d.itens.length === 0) throw new Error('A DPS precisa de pelo menos um serviço.');
  const id = idDps(e.codigoMunicipio, e.cnpj, e.serie, d.numero);
  const homologacao = d.ambiente === 'homologacao';
  const nt009 = usaLeiauteNt009(d.ambiente, d.agora);

  const vServ = d.itens.reduce((s, i) => s + i.valor, 0);
  const vDesc = d.itens.reduce((s, i) => s + i.desconto, 0);
  const cotas = cotasPorParceiro(d.itens);
  const vCotas = cotas.reduce((s, c) => s + c.valor, 0);
  if (vDesc > vServ) throw new Error('Desconto maior que o valor dos serviços.');

  const meEpp = e.regime === 'simples';
  const issPeloSimples = e.regime === 'mei' || (meEpp && e.regimeApuracaoSn === 1);
  if (!issPeloSimples && (e.aliquotaIss === null || e.aliquotaIss === undefined)) {
    throw new Error('Informe a alíquota do ISS: com este regime ela vai na nota.');
  }

  const competencia = dataBrasilia(d.competencia);
  // xDescServ aceita quebra de linha (TSDesc2000); xInfComp não, por isso o
  // repasse aos parceiros vai na descrição, como o salão já fazia à mão.
  const repasse = textoRepasse(cotas);
  const servicos = d.itens
    .map((i) => i.descricao.trim().replace(/\s+/g, ' '))
    .join('; ')
    .slice(0, repasse ? Math.max(0, 2000 - repasse.length - 2) : 2000);
  const descricao = escaparXml(repasse ? `${servicos}\n\n${repasse}`.slice(0, 2000) : servicos);
  const infoParceria = cotas.length ? 'Lei 13.352/2016 (Salão Parceiro).' : '';

  // A cota-parte sai da base do ISS como dedução "Profissional parceiro"
  // (tipo 9). O esquema da produção restrita (2026-10) trocou vDedRed por
  // vAjusteBC; a produção ainda usa vDedRed.
  const fornec = (c: CotaParte) => `<fornec>${tag('CNPJ', c.cnpj)}${texto('xNome', c.nome, 300)}</fornec>`;
  const nDocParceria = (c: CotaParte) => escaparXml(`Contrato de parceria ${c.cnpj}`);
  // Simples Nacional (ME/EPP e MEI) não pode informar dedução/redução da base
  // (rejeição E0441): aí a cota-parte fica só no texto de repasse da descrição.
  const deduzCotas = cotas.length > 0 && e.regime === 'normal';
  const deducoes = !deduzCotas
    ? ''
    : nt009
      ? '<vAjusteBC><documentos>' +
        cotas
          .map(
            (c) =>
              '<docAjusteBC>' +
              tag('tpAjusteBC', 9) +
              tag('vTotDoc', valor(c.valor)) +
              tag('vAjusteAplic', valor(c.valor)) +
              tag('dtEmiDoc', competencia) +
              `<docOutro>${tag('nDoc', nDocParceria(c))}${tag('xDoc', 'Cota-parte Lei 13.352/2016')}</docOutro>` +
              fornec(c) +
              '</docAjusteBC>'
          )
          .join('') +
        '</documentos></vAjusteBC>'
      : '<vDedRed><documentos>' +
        cotas
          .map(
            (c) =>
              '<docDedRed>' +
              tag('nDoc', nDocParceria(c)) +
              tag('tpDedRed', 9) +
              tag('dtEmiDoc', competencia) +
              tag('vDedutivelRedutivel', valor(c.valor)) +
              tag('vDeducaoReducao', valor(c.valor)) +
              fornec(c) +
              '</docDedRed>'
          )
          .join('') +
        '</documentos></vDedRed>';

  // Total aproximado de tributos: ME/EPP e MEI informam o percentual do
  // Simples (a Sefin recusa o indicador 0 para ME/EPP, rejeição E0712).
  const totTrib =
    e.regime === 'normal'
      ? tag('indTotTrib', 0)
      : tag('pTotTribSN', valor(e.percentualTributosSn ?? 0));

  const xml =
    `<DPS xmlns="${NAMESPACE_NFSE}" versao="${VERSAO_LEIAUTE}">` +
    `<infDPS Id="${id}">` +
    tag('tpAmb', homologacao ? 2 : 1) +
    tag('dhEmi', dataHoraBrasilia(d.agora)) +
    tag('verAplic', VER_APLIC) +
    tag('serie', e.serie) +
    tag('nDPS', String(d.numero)) +
    tag('dCompet', competencia) +
    tag('tpEmit', 1) + // 1 = o próprio prestador emite
    // A produção restrita passou a exigir finNFSe aqui (esquema de 2026-10);
    // a produção ainda não. Conferir no primeiro envio de cada ambiente.
    (nt009 ? tag('finNFSe', 0) : '') +
    tag('cLocEmi', e.codigoMunicipio) +
    // Prestador = emitente: só o CNPJ e o regime. Nome e endereço vêm do
    // cadastro nacional (informar o nome dá a rejeição E0121).
    '<prest>' +
    tag('CNPJ', e.cnpj) +
    '<regTrib>' +
    tag('opSimpNac', OP_SIMPLES[e.regime]) +
    (meEpp ? tag('regApTribSN', e.regimeApuracaoSn) : '') +
    tag('regEspTrib', 0) +
    '</regTrib>' +
    '</prest>' +
    tomadorXml(d.tomador) +
    // Produção restrita, pacote de esquemas de 2026-11-24: indDest saiu do
    // grupo IBSCBS para infDPS e é obrigatório (sem ele, E1235). 0 = o
    // destinatário do serviço é o próprio tomador.
    (nt009 ? tag('indDest', 0) : '') +
    '<serv>' +
    `<locPrest>${tag('cLocPrestacao', e.codigoMunicipio)}</locPrest>` +
    '<cServ>' +
    tag('cTribNac', d.codigoTributacaoNacional) +
    // Esquema da produção restrita (2026-10): cNBS antes de xDescServ.
    (nt009
      ? tag('cNBS', d.codigoNbs) + tag('xDescServ', descricao)
      : tag('xDescServ', descricao) + tag('cNBS', d.codigoNbs)) +
    '</cServ>' +
    (infoParceria ? `<infoCompl>${texto('xInfComp', infoParceria, 2000)}</infoCompl>` : '') +
    '</serv>' +
    '<valores>' +
    `<vServPrest>${tag('vServ', valor(vServ))}</vServPrest>` +
    (vDesc > 0 ? `<vDescCondIncond>${tag('vDescIncond', valor(vDesc))}</vDescCondIncond>` : '') +
    deducoes +
    '<trib>' +
    '<tribMun>' +
    tag('tribISSQN', 1) + // operação tributável
    tag('tpRetISSQN', 1) + // não retido
    // Com o ISS no Simples a alíquota sai do PGDAS, não da nota.
    (issPeloSimples ? '' : tag('pAliq', valor(e.aliquotaIss!))) +
    '</tribMun>' +
    `<totTrib>${totTrib}</totTrib>` +
    '</trib>' +
    '</valores>' +
    '</infDPS>' +
    '</DPS>';

  return { id, xml, valorServicos: vServ, valorLiquido: Math.round((vServ - vDesc - (deduzCotas ? vCotas : 0)) * 100) / 100 };
};

// Fase 0: DPS mínima só para provar a assinatura. Nunca é transmitida.
export interface DadosDpsTeste {
  codigoMunicipio: string;
  cnpj: string;
  razaoSocial: string;
  serie: number;
  numero: number;
}

export const gerarDpsTeste = (d: DadosDpsTeste, agora = new Date()): { id: string; xml: string } => {
  const id = idDps(d.codigoMunicipio, d.cnpj, d.serie, d.numero);
  const xml =
    `<DPS xmlns="${NAMESPACE_NFSE}" versao="${VERSAO_LEIAUTE}">` +
    `<infDPS Id="${id}">` +
    `<tpAmb>2</tpAmb>` +
    `<dhEmi>${dataHoraBrasilia(agora)}</dhEmi>` +
    `<serie>${d.serie}</serie>` +
    `<nDPS>${d.numero}</nDPS>` +
    `<cLocEmi>${d.codigoMunicipio}</cLocEmi>` +
    `<prest><CNPJ>${d.cnpj}</CNPJ></prest>` +
    `</infDPS>` +
    `</DPS>`;
  return { id, xml };
};

// Pedido de cancelamento (evento 101101). Motivo: 1 = erro na emissão,
// 2 = serviço não prestado, 9 = outros. Justificativa de 15 a 255 caracteres.
export const gerarPedidoCancelamento = (p: {
  ambiente: AmbienteFiscal;
  cnpj: string;
  chave: string;
  motivo: '1' | '2' | '9';
  justificativa: string;
  agora?: Date;
}): { id: string; xml: string } => {
  const justificativa = p.justificativa.trim().replace(/\s+/g, ' ');
  if (justificativa.length < 15 || justificativa.length > 255) {
    throw new Error('A justificativa do cancelamento precisa ter de 15 a 255 caracteres.');
  }
  if (!/^\d{50}$/.test(p.chave)) throw new Error('Chave de acesso da NFS-e inválida.');
  const id = `PRE${p.chave}101101`;
  const xml =
    `<pedRegEvento xmlns="${NAMESPACE_NFSE}" versao="${VERSAO_LEIAUTE}">` +
    `<infPedReg Id="${id}">` +
    tag('tpAmb', p.ambiente === 'homologacao' ? 2 : 1) +
    tag('verAplic', VER_APLIC) +
    tag('dhEvento', dataHoraBrasilia(p.agora)) +
    tag('CNPJAutor', p.cnpj) +
    tag('chNFSe', p.chave) +
    '<e101101>' +
    tag('xDesc', 'Cancelamento de NFS-e') +
    tag('cMotivo', p.motivo) +
    tag('xMotivo', escaparXml(justificativa)) +
    '</e101101>' +
    '</infPedReg>' +
    '</pedRegEvento>';
  return { id, xml };
};
