import { PoolClient } from 'pg';

// Taxas e prazos de liquidação de cartão/Pix (D+1, D+30, parcelado) e o
// cálculo de antecipação. Valores em centavos.

export interface TaxaCartao {
  forma: string;
  parcelasDe: number;
  parcelasAte: number;
  taxaPercentual: number;
  prazoDias: number;
  taxaAntecipacaoMensal: number;
}

export const carregarTaxas = async (client: PoolClient): Promise<TaxaCartao[]> => {
  const r = await client.query(`SELECT * FROM taxas_cartao`);
  return r.rows.map((t) => ({
    forma: t.forma,
    parcelasDe: t.parcelas_de,
    parcelasAte: t.parcelas_ate,
    taxaPercentual: Number(t.taxa_percentual),
    prazoDias: t.prazo_dias,
    taxaAntecipacaoMensal: Number(t.taxa_antecipacao_mensal),
  }));
};

export const taxaPara = (taxas: TaxaCartao[], forma: string, parcelas: number) =>
  taxas.find((t) => t.forma === forma && parcelas >= t.parcelasDe && parcelas <= t.parcelasAte) ?? null;

const addDias = (d: Date, dias: number) => {
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  x.setDate(x.getDate() + dias);
  return x;
};

export interface Parcela {
  parcela: number;
  bruto: number;
  taxa: number;
  liquido: number;
  vencimento: Date;
}

// Crédito parcelado: parcela n liquida em prazo + 30*(n-1) dias. Débito e
// Pix: uma parcela no prazo configurado. Sem taxa cadastrada: taxa zero e
// D+0 (Pix) / D+1 (débito) / D+30 (crédito), o padrão de mercado.
export const parcelasDoRecebivel = (
  taxas: TaxaCartao[],
  forma: 'credito' | 'debito' | 'pix',
  parcelas: number,
  bruto: number,
  dataVenda: Date
): Parcela[] => {
  const t = taxaPara(taxas, forma, parcelas);
  const prazo = t?.prazoDias ?? (forma === 'pix' ? 0 : forma === 'debito' ? 1 : 30);
  const n = forma === 'credito' ? parcelas : 1;
  const taxaTotal = Math.round((bruto * (t?.taxaPercentual ?? 0)) / 100);
  const out: Parcela[] = [];
  for (let i = 0; i < n; i++) {
    const brutoP = Math.floor(bruto / n) + (i < bruto % n ? 1 : 0);
    const taxaP = Math.floor(taxaTotal / n) + (i < taxaTotal % n ? 1 : 0);
    out.push({ parcela: i + 1, bruto: brutoP, taxa: taxaP, liquido: brutoP - taxaP, vencimento: addDias(dataVenda, prazo + 30 * i) });
  }
  return out;
};

export const taxaTotalDoPagamento = (taxas: TaxaCartao[], forma: string, parcelas: number, bruto: number) => {
  if (!['credito', 'debito', 'pix'].includes(forma)) return 0;
  const t = taxaPara(taxas, forma, parcelas);
  return Math.round((bruto * (t?.taxaPercentual ?? 0)) / 100);
};

// Antecipar um recebível: desconto = líquido * taxa mensal * dias/30.
export const custoAntecipacao = (liquido: number, taxaMensal: number, dias: number) =>
  dias <= 0 ? 0 : Math.round((liquido * taxaMensal * dias) / 30 / 100);
