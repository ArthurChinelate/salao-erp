-- Desconto na comanda (2026-11-03, pedido do dono), em dois níveis, cada um
-- em % ou em R$:
--
-- 1. Por item (serviço): comanda_itens.desconto_tipo/desconto_entrada; o
--    valor em reais (desconto_proprio) é calculado pelo banco a partir do
--    valor do item. Vale só para aquele serviço e, portanto, só para a
--    comissão daquele profissional.
-- 2. Na comanda inteira: comandas.desconto_tipo/desconto_entrada; o valor em
--    reais (comandas.desconto) é calculado pelo banco sobre valor_total.
--
-- valor_total passa a ser a soma dos itens já com o desconto de cada item
-- (o subtotal sobre o qual o desconto da comanda incide), e o cliente paga
-- valor_total - desconto. No fechamento o desconto da comanda é rateado entre
-- os itens na proporção do valor (líquido) de cada um, e
-- comanda_itens.desconto grava o desconto total do item (o próprio + a parte
-- do da comanda): a comissão é calculada sobre valor - desconto.
ALTER TABLE comanda_itens
  ADD COLUMN desconto_tipo text CHECK (desconto_tipo IN ('percentual', 'valor')),
  ADD COLUMN desconto_entrada numeric(10, 2) CHECK (desconto_entrada > 0),
  ADD CONSTRAINT comanda_itens_desconto_completo CHECK ((desconto_tipo IS NULL) = (desconto_entrada IS NULL)),
  ADD CONSTRAINT comanda_itens_desconto_percentual_max CHECK (desconto_tipo IS DISTINCT FROM 'percentual' OR desconto_entrada <= 100),
  ADD COLUMN desconto_proprio numeric(10, 2) NOT NULL GENERATED ALWAYS AS (
    CASE desconto_tipo
      WHEN 'percentual' THEN round(valor * desconto_entrada / 100, 2)
      WHEN 'valor' THEN LEAST(desconto_entrada, GREATEST(valor, 0))
      ELSE 0
    END
  ) STORED,
  ADD COLUMN desconto numeric(10, 2) NOT NULL DEFAULT 0;

ALTER TABLE comandas
  ADD COLUMN desconto_tipo text CHECK (desconto_tipo IN ('percentual', 'valor')),
  ADD COLUMN desconto_entrada numeric(10, 2) CHECK (desconto_entrada > 0),
  ADD CONSTRAINT comandas_desconto_completo CHECK ((desconto_tipo IS NULL) = (desconto_entrada IS NULL)),
  ADD CONSTRAINT comandas_desconto_percentual_max CHECK (desconto_tipo IS DISTINCT FROM 'percentual' OR desconto_entrada <= 100),
  ADD COLUMN desconto numeric(10, 2) NOT NULL GENERATED ALWAYS AS (
    CASE desconto_tipo
      WHEN 'percentual' THEN round(valor_total * desconto_entrada / 100, 2)
      WHEN 'valor' THEN LEAST(desconto_entrada, GREATEST(valor_total, 0))
      ELSE 0
    END
  ) STORED;
