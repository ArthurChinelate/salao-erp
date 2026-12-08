// Motor de comissionamento dinâmico (puro, sem banco — testável à parte).
//
// Regras parametrizáveis por profissional, categoria ou serviço. A mais
// específica vence: serviço+profissional > serviço > categoria+profissional >
// categoria > profissional > percentual padrão do profissional. Cada regra
// pode descontar, antes do percentual, a taxa da maquininha (a parte da
// taxa que cabe ao item) e o custo dos insumos aplicados.

export interface RegraComissao {
  id: number;
  profissionalId: number | null;
  categoria: string | null;
  servicoId: number | null;
  percentual: number;
  descontarTaxaCartao: boolean;
  descontarInsumos: boolean;
}

export interface ContextoItem {
  profissionalId: number;
  servicoId: number | null;
  categoria: string | null;
}

const pontuacao = (r: RegraComissao, c: ContextoItem): number => {
  if (r.servicoId !== null && r.servicoId !== c.servicoId) return -1;
  if (r.categoria !== null && r.categoria !== c.categoria) return -1;
  if (r.profissionalId !== null && r.profissionalId !== c.profissionalId) return -1;
  const prof = r.profissionalId !== null ? 1 : 0;
  if (r.servicoId !== null) return 5 + prof;
  if (r.categoria !== null) return 3 + prof;
  if (r.profissionalId !== null) return 2;
  return 1; // regra geral da unidade
};

export const escolherRegra = (regras: RegraComissao[], c: ContextoItem): RegraComissao | null => {
  let melhor: RegraComissao | null = null;
  let melhorPontos = 0;
  for (const r of regras) {
    const p = pontuacao(r, c);
    if (p > melhorPontos) {
      melhor = r;
      melhorPontos = p;
    }
  }
  return melhor;
};

export interface CalculoComissao {
  regraId: number | null;
  percentual: number;
  baseBruta: number; // centavos
  descontoTaxa: number; // centavos
  descontoInsumos: number; // centavos
  baseCalculo: number; // centavos
  valor: number; // centavos
}

// Valores em centavos. A base nunca fica negativa (insumo caro num serviço
// barato zera a comissão, não a torna dívida do profissional).
export const calcularComissao = (
  regra: RegraComissao | null,
  percentualPadrao: number,
  { baseBruta, taxaDoItem, insumosDoItem }: { baseBruta: number; taxaDoItem: number; insumosDoItem: number }
): CalculoComissao => {
  const percentual = regra ? regra.percentual : percentualPadrao;
  const descontoTaxa = regra?.descontarTaxaCartao ? Math.min(taxaDoItem, baseBruta) : 0;
  const descontoInsumos = regra?.descontarInsumos ? Math.min(insumosDoItem, baseBruta - descontoTaxa) : 0;
  const baseCalculo = baseBruta - descontoTaxa - descontoInsumos;
  return {
    regraId: regra?.id ?? null,
    percentual,
    baseBruta,
    descontoTaxa,
    descontoInsumos,
    baseCalculo,
    valor: Math.round((baseCalculo * percentual) / 100),
  };
};

// Reparte um total (centavos) proporcionalmente aos pesos, com a sobra dos
// arredondamentos nos maiores restos — a soma bate sempre.
export const ratear = (total: number, pesos: number[]): number[] => {
  const soma = pesos.reduce((a, b) => a + b, 0);
  if (soma <= 0 || total === 0) return pesos.map(() => 0);
  const brutos = pesos.map((p) => (total * p) / soma);
  const partes = brutos.map(Math.floor);
  let sobra = total - partes.reduce((a, b) => a + b, 0);
  const ordem = brutos.map((b, i) => [b - Math.floor(b), i] as const).sort((a, b) => b[0] - a[0]);
  for (const [, i] of ordem) {
    if (sobra <= 0) break;
    partes[i] += 1;
    sobra -= 1;
  }
  return partes;
};
