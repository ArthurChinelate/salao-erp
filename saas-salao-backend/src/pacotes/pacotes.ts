import { PoolClient } from 'pg';

// Pacotes: a serviço of tipo 'pacote' grants `pacote_cargas` atendimentos of
// `pacote_servico_id`. Sold on a comanda (a cliente_pacotes row is born when
// that comanda closes) and consumed by comanda itens marked usa_pacote: at
// fechamento each one is tied to the cliente's oldest pacote with cargas
// left (cliente_pacote_id). A carga is "used" exactly while a comanda item
// points at the pacote, so reopening or deleting a comanda gives it back.

// Cargas still free per cliente_pacotes row: total minus the itens pointing
// at it. Usable inside a query as a subselect/CTE.
export const PACOTES_COM_SALDO_SQL = `SELECT cp.id, cp.cliente_id, cp.servico_id, cp.pacote_id, cp.cargas_total,
    cp.valor_carga, cp.criado_em,
    cp.cargas_total - (SELECT count(*) FROM comanda_itens u WHERE u.cliente_pacote_id = cp.id)::int AS restantes
  FROM cliente_pacotes cp`;

// Cargas a cliente can still use for a serviço, counting a pacote being sold
// on this same comanda (it only becomes a cliente_pacotes row at fechamento)
// and leaving out the itens of this comanda already marked usa_pacote (other
// than `exceptItemId`).
export const cargasDisponiveisNaComanda = async (
  client: PoolClient,
  comandaId: unknown,
  servicoId: number,
  exceptItemId: number | null = null
) => {
  const { rows } = await client.query(
    `WITH co AS (SELECT cliente_id, status FROM comandas WHERE id = $1)
     SELECT
       (SELECT COALESCE(SUM(GREATEST(p.restantes, 0)), 0)::int
          FROM (${PACOTES_COM_SALDO_SQL}) p, co
          WHERE p.cliente_id = co.cliente_id AND p.servico_id = $2) AS saldo,
       -- Pacotes vendidos nesta comanda ainda aberta (ainda sem cliente_pacotes).
       (SELECT COALESCE(SUM(s.pacote_cargas), 0)::int
          FROM comanda_itens ci JOIN servicos s ON s.id = ci.servico_id, co
          WHERE ci.comanda_id = $1 AND s.tipo = 'pacote' AND s.pacote_servico_id = $2
            AND co.status = 'aberta') AS vendidas_aqui,
       (SELECT count(*)::int FROM comanda_itens ci
          WHERE ci.comanda_id = $1 AND ci.servico_id = $2 AND ci.usa_pacote
            AND ci.cliente_pacote_id IS NULL AND ($3::int IS NULL OR ci.id <> $3)) AS reservadas`,
    [comandaId, servicoId, exceptItemId]
  );
  const r = rows[0];
  return Number(r.saldo) + Number(r.vendidas_aqui) - Number(r.reservadas);
};

// Undoes what fechamento did with pacotes on a comanda that is being reopened
// or deleted: frees the cargas its itens used and removes the pacotes it
// sold. A pacote sold here that another atendimento already used blocks it:
// the other comanda has to be reopened first, or its carga would vanish.
export const desfazerPacotesDaComanda = async (client: PoolClient, comandaId: unknown) => {
  await client.query(`UPDATE comanda_itens SET cliente_pacote_id = NULL WHERE comanda_id = $1`, [comandaId]);
  const usados = await client.query(
    `SELECT s.nome_mostra FROM cliente_pacotes cp
     JOIN comanda_itens venda ON venda.id = cp.comanda_item_id
     JOIN servicos s ON s.id = cp.pacote_id
     WHERE venda.comanda_id = $1
       AND EXISTS (SELECT 1 FROM comanda_itens u WHERE u.cliente_pacote_id = cp.id)`,
    [comandaId]
  );
  if (usados.rows.length > 0) {
    return `O pacote "${usados.rows[0].nome_mostra}" vendido nesta comanda já foi usado em outro atendimento. Reabra aquele atendimento antes.`;
  }
  await client.query(
    `DELETE FROM cliente_pacotes WHERE comanda_item_id IN (SELECT id FROM comanda_itens WHERE comanda_id = $1)`,
    [comandaId]
  );
  return null;
};
