import { DOMParser, Element, Document } from '@xmldom/xmldom';

// Leitor de NF-e (modelo 55) de fornecedor: o XML autorizado (nfeProc) ou
// só a NFe. Extrai o que a entrada de estoque e o contas a pagar precisam.

export interface ItemNfe {
  numeroItem: number;
  codigo: string;
  ean: string | null;
  descricao: string;
  ncm: string | null;
  unidade: string;
  quantidade: number;
  valorUnitario: number;
  valorTotal: number;
  lotes: { lote: string; quantidade: number; validade: string | null }[];
}

export interface Nfe {
  chave: string;
  numero: string;
  serie: string;
  dataEmissao: string | null;
  emitente: { cnpj: string | null; nome: string };
  destinatarioCnpj: string | null;
  valorTotal: number;
  itens: ItemNfe[];
  duplicatas: { numero: string; vencimento: string; valor: number }[];
}

const filhos = (el: Element | Document, nome: string): Element[] =>
  Array.from((el as Element).getElementsByTagNameNS('*', nome));
const um = (el: Element | Document | undefined, nome: string): Element | undefined => (el ? filhos(el, nome)[0] : undefined);
const txt = (el: Element | Document | undefined, nome: string): string | null => {
  const e = um(el, nome);
  return e?.textContent?.trim() || null;
};
const num = (v: string | null) => (v === null ? 0 : Number(v));

export class ErroNfe extends Error {}

export const lerNfe = (xml: string): Nfe => {
  if (typeof xml !== 'string' || xml.length > 5_000_000) throw new ErroNfe('XML inválido.');
  let doc: Document;
  try {
    doc = new DOMParser().parseFromString(xml, 'text/xml') as unknown as Document;
  } catch {
    throw new ErroNfe('Não foi possível ler o XML.');
  }
  const inf = um(doc, 'infNFe');
  if (!inf) throw new ErroNfe('O arquivo não é uma NF-e (infNFe ausente).');
  const id = inf.getAttribute('Id') ?? '';
  const chave = id.replace(/^NFe/, '');
  if (!/^\d{44}$/.test(chave)) throw new ErroNfe('Chave de acesso inválida.');
  const ide = um(inf, 'ide');
  if (txt(ide, 'mod') && txt(ide, 'mod') !== '55') throw new ErroNfe('Só NF-e modelo 55 (nota de fornecedor).');
  const emit = um(inf, 'emit');
  const dest = um(inf, 'dest');
  const itens: ItemNfe[] = filhos(inf, 'det').map((det) => {
    const prod = um(det, 'prod')!;
    const ean = txt(prod, 'cEAN');
    return {
      numeroItem: Number(det.getAttribute('nItem')),
      codigo: txt(prod, 'cProd') ?? '',
      ean: ean && ean !== 'SEM GTIN' ? ean : null,
      descricao: txt(prod, 'xProd') ?? '',
      ncm: txt(prod, 'NCM'),
      unidade: txt(prod, 'uCom') ?? 'un',
      quantidade: num(txt(prod, 'qCom')),
      valorUnitario: num(txt(prod, 'vUnCom')),
      valorTotal: num(txt(prod, 'vProd')),
      lotes: filhos(prod, 'rastro').map((r) => ({
        lote: txt(r, 'nLote') ?? '',
        quantidade: num(txt(r, 'qLote')),
        validade: txt(r, 'dVal'),
      })),
    };
  });
  if (itens.length === 0) throw new ErroNfe('A NF-e não tem itens.');
  const cobr = um(inf, 'cobr');
  return {
    chave,
    numero: txt(ide, 'nNF') ?? '',
    serie: txt(ide, 'serie') ?? '',
    dataEmissao: txt(ide, 'dhEmi') ?? txt(ide, 'dEmi'),
    emitente: { cnpj: txt(emit, 'CNPJ'), nome: txt(emit, 'xNome') ?? 'Fornecedor' },
    destinatarioCnpj: txt(dest, 'CNPJ'),
    valorTotal: num(txt(um(inf, 'ICMSTot'), 'vNF')),
    itens,
    duplicatas: cobr
      ? filhos(cobr, 'dup').map((d) => ({ numero: txt(d, 'nDup') ?? '', vencimento: txt(d, 'dVenc') ?? '', valor: num(txt(d, 'vDup')) }))
      : [],
  };
};
