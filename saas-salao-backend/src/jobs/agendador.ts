import { pool, withTenantTransaction } from '../config/db';
import { processarAssinaturas } from '../assinaturas/assinaturas';
import { expirarCashbackDoSalao } from '../controllers/financeiroController';
import { rodarRegua } from '../regua/regua';

// Rotinas periódicas por unidade (salão), no mesmo processo do servidor:
//  - régua de WhatsApp a cada 10 minutos (lembretes precisam de precisão);
//  - assinaturas (cobranças, inadimplência, bloqueio) e expiração de
//    cashback a cada hora.
// Cada unidade roda isolada: a falha de uma não para as outras.
// Desligue com JOBS_DESATIVADOS=1 (ex.: mais de uma instância do backend).

const MIN = 60_000;

const unidades = async () => (await pool.query<{ id: number }>(`SELECT id FROM saloes ORDER BY id`)).rows.map((r) => r.id);

const porUnidade = async (nome: string, fn: (id: number) => Promise<unknown>) => {
  for (const id of await unidades()) {
    try {
      await fn(id);
    } catch (e) {
      console.error(`[jobs] ${nome} falhou na unidade ${id}:`, e);
    }
  }
};

export const rodarRotinasDiarias = () =>
  porUnidade('assinaturas/cashback', async (id) => {
    await withTenantTransaction(id, (client) => processarAssinaturas(client, id));
    await expirarCashbackDoSalao(id);
  });

export const rodarReguaEmTodas = () => porUnidade('régua', (id) => rodarRegua(id));

export const iniciarAgendador = () => {
  if (process.env.JOBS_DESATIVADOS === '1') return;
  let ocupado = false;
  const seguro = (fn: () => Promise<unknown>) => async () => {
    if (ocupado) return;
    ocupado = true;
    try {
      await fn();
    } finally {
      ocupado = false;
    }
  };
  setTimeout(seguro(async () => { await rodarRotinasDiarias(); await rodarReguaEmTodas(); }), 30_000).unref();
  setInterval(seguro(rodarReguaEmTodas), 10 * MIN).unref();
  setInterval(seguro(rodarRotinasDiarias), 60 * MIN).unref();
};
