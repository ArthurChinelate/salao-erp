// Rateia o desconto da comanda (em centavos) entre os itens, na proporção do
// valor de cada um, para a comissão de cada profissional refletir a parte
// dele. Maior resto: os centavos que sobram do arredondamento vão para os
// itens com a maior fração, em ordem, então a soma dos descontos dos itens é
// sempre exatamente o desconto da comanda e nenhum item fica negativo.
export const ratearDesconto = (valoresCentavos: number[], descontoCentavos: number): number[] => {
  const subtotal = valoresCentavos.reduce((soma, v) => soma + v, 0);
  if (descontoCentavos <= 0 || subtotal <= 0) return valoresCentavos.map(() => 0);
  const desconto = Math.min(descontoCentavos, subtotal);

  const partes = valoresCentavos.map((v, i) => {
    const exato = (v * desconto) / subtotal;
    return { i, base: Math.floor(exato), resto: exato - Math.floor(exato) };
  });
  let sobra = desconto - partes.reduce((soma, p) => soma + p.base, 0);
  const porResto = [...partes].sort((a, b) => b.resto - a.resto || a.i - b.i);
  for (const p of porResto) {
    if (sobra <= 0) break;
    p.base += 1;
    sobra -= 1;
  }
  return partes.map((p) => p.base);
};
