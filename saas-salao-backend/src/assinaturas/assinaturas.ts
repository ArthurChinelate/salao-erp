import { PoolClient } from 'pg';

// Motor de assinaturas: gera a cobrança mensal (e a conta a receber dela)
// no dia de vencimento e muda o status pela inadimplência:
//   em dia -> ativa; vencida -> inadimplente; vencida há mais que a
//   carência do plano -> bloqueada (sessões do plano não podem ser usadas).
// Idempotente: pode rodar quantas vezes quiser no dia (worker + manual).

const iso = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export const proximoVencimento = (de: Date, dia: number) => new Date(de.getFullYear(), de.getMonth() + 1, dia);

export const primeiraCobranca = (inicio: Date, dia: number) =>
  inicio.getDate() <= dia ? new Date(inicio.getFullYear(), inicio.getMonth(), dia) : proximoVencimento(inicio, dia);

export const statusPelaInadimplencia = (diasEmAtraso: number, carencia: number) =>
  diasEmAtraso <= 0 ? 'ativa' : diasEmAtraso > carencia ? 'bloqueada' : 'inadimplente';

const diaLocal = (v: Date | string) => {
  const d = new Date(v);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
};

export const processarAssinaturas = async (client: PoolClient, tenantId: number, hoje = new Date()) => {
  const hojeD = diaLocal(hoje);
  const { rows } = await client.query(
    `SELECT a.*, p.valor_mensal, p.dias_carencia, p.nome AS plano_nome
     FROM cliente_assinaturas a JOIN planos_assinatura p ON p.id = a.plano_id
     WHERE a.status <> 'cancelada' FOR UPDATE OF a`
  );
  let geradas = 0;
  for (const a of rows) {
    let proxima = diaLocal(a.proxima_cobranca);
    while (proxima <= hojeD) {
      const { rows: [cr] } = await client.query(
        `INSERT INTO contas_receber (salao_id, descricao, origem, cliente_id, valor_bruto, valor_liquido, vencimento)
         VALUES ($1, $2, 'assinatura', $3, $4, $4, $5) RETURNING id`,
        [tenantId, `Assinatura ${a.plano_nome} · ${iso(proxima).slice(0, 7)}`, a.cliente_id, a.valor_mensal, iso(proxima)]
      );
      await client.query(
        `INSERT INTO assinatura_cobrancas (salao_id, assinatura_id, competencia, vencimento, valor, conta_receber_id)
         VALUES ($1, $2, $3, $3, $4, $5) ON CONFLICT (assinatura_id, competencia) DO NOTHING`,
        [tenantId, a.id, iso(proxima), a.valor_mensal, cr.id]
      );
      geradas++;
      proxima = proximoVencimento(proxima, a.dia_vencimento);
    }
    await client.query(`UPDATE cliente_assinaturas SET proxima_cobranca = $2 WHERE id = $1`, [a.id, iso(proxima)]);
    await atualizarStatus(client, a.id, a.dias_carencia, hojeD);
  }
  return { assinaturas: rows.length, cobrancasGeradas: geradas };
};

export const atualizarStatus = async (client: PoolClient, assinaturaId: number, carencia: number, hoje = new Date()) => {
  const { rows: [v] } = await client.query(
    `SELECT MIN(vencimento) AS mais_antiga FROM assinatura_cobrancas WHERE assinatura_id = $1 AND status = 'pendente'`,
    [assinaturaId]
  );
  const atraso = v.mais_antiga
    ? Math.round((diaLocal(hoje).getTime() - diaLocal(v.mais_antiga).getTime()) / 86_400_000)
    : 0;
  const status = statusPelaInadimplencia(atraso, carencia);
  await client.query(`UPDATE cliente_assinaturas SET status = $2 WHERE id = $1 AND status <> 'cancelada'`, [assinaturaId, status]);
  return status;
};

// Sessões do plano já usadas no mês corrente (comandas abertas ou fechadas).
export const sessoesUsadasNoMes = async (client: PoolClient, assinaturaId: number, excluirItemId: number | null = null) => {
  const { rows: [r] } = await client.query(
    `SELECT count(*)::int AS n FROM comanda_itens ci JOIN comandas co ON co.id = ci.comanda_id
     WHERE ci.cliente_assinatura_id = $1 AND ($2::int IS NULL OR ci.id <> $2)
       AND date_trunc('month', COALESCE(co.fechada_em, co.aberta_em)) = date_trunc('month', now())`,
    [assinaturaId, excluirItemId]
  );
  return r.n as number;
};
