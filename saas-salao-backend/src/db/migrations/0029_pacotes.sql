-- Pacotes (2026-11-30, pedido do dono): um serviço do tipo 'pacote' dá
-- direito a um número fixo de atendimentos (cargas) de um mesmo serviço.
--
-- * servicos.tipo = 'pacote': pacote_servico_id é o serviço incluído e
--   pacote_cargas quantas vezes ele vale; valor é o preço do pacote inteiro.
--   Um pacote não é agendado (não tem profissionais nem produtos): ele é
--   vendido como item de uma comanda.
-- * cliente_pacotes: um pacote vendido a uma cliente, criado quando a
--   comanda que o vendeu é fechada. valor_carga = valor líquido pago pelo
--   pacote / cargas; é a base da comissão de cada atendimento que consome
--   uma carga.
-- * comanda_itens.usa_pacote: o item é pago com uma carga (valor 0). No
--   fechamento, cliente_pacote_id grava de qual pacote a carga saiu. Cargas
--   usadas = itens de comandas fechadas apontando para o pacote, então
--   reabrir/excluir uma comanda devolve a carga sozinho.
ALTER TABLE servicos
  ADD COLUMN tipo text NOT NULL DEFAULT 'servico' CHECK (tipo IN ('servico', 'pacote')),
  ADD COLUMN pacote_servico_id integer,
  ADD COLUMN pacote_cargas integer CHECK (pacote_cargas >= 1),
  ADD CONSTRAINT servicos_pacote_completo CHECK (
    (tipo = 'pacote') = (pacote_servico_id IS NOT NULL)
    AND (tipo = 'pacote') = (pacote_cargas IS NOT NULL)
  ),
  ADD CONSTRAINT servicos_pacote_preco_fixo CHECK (tipo = 'servico' OR NOT (sob_consulta OR a_partir_de)),
  ADD CONSTRAINT servicos_pacote_servico_fk FOREIGN KEY (pacote_servico_id, salao_id) REFERENCES servicos (id, salao_id);

CREATE TABLE cliente_pacotes (
  id serial PRIMARY KEY,
  salao_id integer NOT NULL REFERENCES saloes(id),
  cliente_id integer NOT NULL,
  -- O serviço do tipo pacote que foi vendido, e o serviço que ele cobre
  -- (snapshot: editar o pacote depois não muda o que a cliente comprou).
  pacote_id integer NOT NULL,
  servico_id integer NOT NULL,
  cargas_total integer NOT NULL CHECK (cargas_total >= 1),
  valor_carga numeric(10, 2) NOT NULL CHECK (valor_carga >= 0),
  -- Item da comanda que vendeu o pacote.
  comanda_item_id integer NOT NULL UNIQUE,
  criado_em timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, salao_id),
  FOREIGN KEY (comanda_item_id, salao_id) REFERENCES comanda_itens (id, salao_id),
  FOREIGN KEY (cliente_id, salao_id) REFERENCES clientes (id, salao_id),
  FOREIGN KEY (pacote_id, salao_id) REFERENCES servicos (id, salao_id),
  FOREIGN KEY (servico_id, salao_id) REFERENCES servicos (id, salao_id)
);
CREATE INDEX cliente_pacotes_cliente_idx ON cliente_pacotes (cliente_id, servico_id);
ALTER TABLE cliente_pacotes ENABLE ROW LEVEL SECURITY;
ALTER TABLE cliente_pacotes FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON cliente_pacotes
  USING (salao_id = current_setting('app.current_tenant_id', true)::integer)
  WITH CHECK (salao_id = current_setting('app.current_tenant_id', true)::integer);

ALTER TABLE comanda_itens
  ADD COLUMN usa_pacote boolean NOT NULL DEFAULT false,
  ADD COLUMN cliente_pacote_id integer,
  ADD CONSTRAINT comanda_itens_cliente_pacote_fk FOREIGN KEY (cliente_pacote_id, salao_id)
    REFERENCES cliente_pacotes (id, salao_id),
  ADD CONSTRAINT comanda_itens_pacote_so_se_usa CHECK (cliente_pacote_id IS NULL OR usa_pacote);
CREATE INDEX comanda_itens_cliente_pacote_idx ON comanda_itens (cliente_pacote_id) WHERE cliente_pacote_id IS NOT NULL;
