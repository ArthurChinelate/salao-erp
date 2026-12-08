-- Financeiro → "Todo o período" / períodos longos (2026-11-30): índices para
-- os filtros de data que o Financeiro usa, que até aqui só tinham índice por
-- status. Fechamentos filtra comandas por COALESCE(fechada_em, aberta_em);
-- a Receita soma descontos por agendado_para e comissões pagas por pago_em.
CREATE INDEX IF NOT EXISTS idx_comandas_salao_data
  ON comandas (salao_id, (COALESCE(fechada_em, aberta_em)));
CREATE INDEX IF NOT EXISTS idx_comandas_salao_agendado_para
  ON comandas (salao_id, agendado_para) WHERE status = 'fechada';
CREATE INDEX IF NOT EXISTS idx_pagamentos_salao_registrado
  ON pagamentos (salao_id, registrado_em);
CREATE INDEX IF NOT EXISTS idx_comissoes_salao_profissional
  ON comissoes (salao_id, profissional_id, status, pago_em);
