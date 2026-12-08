// Conversão de unidades do estoque fracionado. Cada produto tem uma
// unidade de baixa (g, ml ou un) e, opcionalmente, uma unidade de compra
// (tubo, frasco, litro, caixa...) com o fator: quantas unidades de baixa
// vêm em uma de compra. Unidades métricas convertem sozinhas.

const METRICAS: Record<string, { base: string; fator: number }> = {
  mg: { base: 'g', fator: 0.001 },
  g: { base: 'g', fator: 1 },
  kg: { base: 'g', fator: 1000 },
  ml: { base: 'ml', fator: 1 },
  l: { base: 'ml', fator: 1000 },
  lt: { base: 'ml', fator: 1000 },
  un: { base: 'un', fator: 1 },
  und: { base: 'un', fator: 1 },
  pc: { base: 'un', fator: 1 },
};

const norm = (u: string) => u.trim().toLowerCase().replace(/\.$/, '');

export interface ProdutoUnidades {
  unidade: string; // unidade de baixa
  unidade_compra?: string | null;
  fator_conversao?: number | string | null;
}

// Converte `quantidade` em `unidade` para a unidade de baixa do produto.
// null = não há como converter (unidades incompatíveis).
export const paraUnidadeBase = (quantidade: number, unidade: string, p: ProdutoUnidades): number | null => {
  const u = norm(unidade);
  const base = norm(p.unidade);
  if (u === base) return quantidade;
  if (p.unidade_compra && u === norm(p.unidade_compra)) return quantidade * Number(p.fator_conversao ?? 1);
  const m = METRICAS[u];
  const mb = METRICAS[base];
  if (m && mb && m.base === mb.base) return (quantidade * m.fator) / mb.fator;
  return null;
};

// Custo médio ponderado depois de uma entrada (por unidade de baixa).
export const custoMedio = (saldoAtual: number, custoAtual: number, entrada: number, custoTotalEntrada: number) => {
  const saldo = Math.max(saldoAtual, 0);
  const total = saldo + entrada;
  if (total <= 0) return custoAtual;
  return (saldo * custoAtual + custoTotalEntrada) / total;
};
