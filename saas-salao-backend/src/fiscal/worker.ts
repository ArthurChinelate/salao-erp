import { pool, withTenantTransaction } from '../config/db';
import { assinarXml, verificarAssinatura } from './assinatura';
import { carregarCertificado } from './cofreCertificado';
import { cofreDisponivel } from './cofre';
import { criarProcessadorNfse } from './nfse';

// Worker fiscal: o único lugar que abre o certificado e (a partir da fase 1)
// fala com o governo. As telas só gravam uma linha 'pendente' em
// notas_fiscais; este loop pega, processa e grava o resultado.
//
// Cada nota passa por três transações curtas — pegar (pendente →
// processando), processar fora de transação (rede, assinatura) e gravar o
// resultado — para nunca segurar lock durante uma chamada externa.
//
// NFS-e: assinar e transmitir à Sefin Nacional (fase 1, src/fiscal/nfse.ts).
// NFC-e: por ora só assina e para em 'assinada' (a SEFAZ entra numa fase
// seguinte).

export interface NotaNaFila {
  id: number;
  salao_id: number;
  tipo: 'nfse' | 'nfce';
  ambiente: 'homologacao' | 'producao';
  id_dps: string | null;
  xml_gerado: string | null;
  tentativas: number;
}

export type ResultadoProcessamento =
  | { status: 'assinada'; xmlAssinado: string }
  | {
      status: 'autorizada';
      xmlAssinado: string;
      xmlAutorizado: string;
      chave: string;
      protocolo: string;
      numeroNfse?: string | null;
      alertas?: string | null;
    }
  | { status: 'rejeitada'; xmlAssinado?: string; motivo: string };

export type Processador = (nota: NotaNaFila) => Promise<ResultadoProcessamento>;

export const MAX_TENTATIVAS = 5;
// Uma nota presa em 'processando' (o processo caiu no meio) volta para a fila.
const PROCESSANDO_EXPIRA = "10 minutes";

const ELEMENTO_ASSINADO = { nfse: 'infDPS', nfce: 'infNFe' } as const;
const ALGORITMO = { nfse: 'sha256', nfce: 'sha1' } as const;

export const processarFase0: Processador = async (nota) => {
  if (!nota.xml_gerado) return { status: 'rejeitada', motivo: 'Nota sem XML gerado.' };
  const cert = await withTenantTransaction(nota.salao_id, (client) => carregarCertificado(client, nota.salao_id));
  const xmlAssinado = assinarXml(nota.xml_gerado, {
    elemento: ELEMENTO_ASSINADO[nota.tipo],
    chavePem: cert.chavePem,
    certPem: cert.certPem,
    algoritmo: ALGORITMO[nota.tipo],
  });
  const verificacao = verificarAssinatura(xmlAssinado);
  if (!verificacao.valida) throw new Error(`Assinatura gerada não confere: ${verificacao.erro}`);
  return { status: 'assinada', xmlAssinado };
};

const pegarPendentes = (salaoId: number, limite: number) =>
  withTenantTransaction(salaoId, async (client) => {
    await client.query(
      `UPDATE notas_fiscais SET status = 'pendente', processando_desde = NULL
       WHERE status = 'processando' AND processando_desde < now() - interval '${PROCESSANDO_EXPIRA}'`
    );
    const { rows } = await client.query(
      `UPDATE notas_fiscais SET status = 'processando', processando_desde = now(), tentativas = tentativas + 1,
              atualizado_em = now()
       WHERE id IN (
         SELECT id FROM notas_fiscais
         WHERE status = 'pendente' AND proxima_tentativa_em <= now()
         ORDER BY id
         FOR UPDATE SKIP LOCKED
         LIMIT $1
       )
       RETURNING id, salao_id, tipo, ambiente, id_dps, xml_gerado, tentativas`,
      [limite]
    );
    return rows as NotaNaFila[];
  });

const gravarResultado = (nota: NotaNaFila, r: ResultadoProcessamento) =>
  withTenantTransaction(nota.salao_id, (client) =>
    client.query(
      `UPDATE notas_fiscais SET
         status = $2, xml_assinado = COALESCE($3, xml_assinado), xml_autorizado = $4, chave = $5, protocolo = $6,
         motivo = $7, numero_nfse = COALESCE($8, numero_nfse),
         autorizada_em = CASE WHEN $2::text = 'autorizada' THEN now() ELSE autorizada_em END,
         processando_desde = NULL, atualizado_em = now()
       WHERE id = $1`,
      [
        nota.id,
        r.status,
        r.xmlAssinado ?? null,
        r.status === 'autorizada' ? r.xmlAutorizado : null,
        r.status === 'autorizada' ? r.chave : null,
        r.status === 'autorizada' ? r.protocolo : null,
        r.status === 'rejeitada' ? r.motivo : r.status === 'autorizada' ? (r.alertas ?? null) : null,
        r.status === 'autorizada' ? (r.numeroNfse ?? null) : null,
      ]
    )
  );

// Falha técnica (rede, certificado, bug): tenta de novo com espera crescente
// (2, 4, 8, 16 min) e desiste em 'erro' depois de MAX_TENTATIVAS.
const gravarFalha = (nota: NotaNaFila, erro: unknown) => {
  const motivo = erro instanceof Error ? erro.message : String(erro);
  const desiste = nota.tentativas >= MAX_TENTATIVAS;
  return withTenantTransaction(nota.salao_id, (client) =>
    client.query(
      `UPDATE notas_fiscais SET status = $2, motivo = $3, processando_desde = NULL, atualizado_em = now(),
         proxima_tentativa_em = now() + make_interval(mins => $4)
       WHERE id = $1`,
      [nota.id, desiste ? 'erro' : 'pendente', motivo.slice(0, 1000), 2 ** nota.tentativas]
    )
  );
};

// NFS-e vai para a Sefin Nacional (fase 1); NFC-e ainda só é assinada.
export const processadorPadrao = (nfse: Processador = criarProcessadorNfse()): Processador => (nota) =>
  nota.tipo === 'nfse' ? nfse(nota) : processarFase0(nota);

export const processarFila = async ({
  processador = processadorPadrao(),
  limitePorSalao = 10,
  saloes,
}: { processador?: Processador; limitePorSalao?: number; saloes?: number[] } = {}) => {
  // saloes não tem RLS: dá para listar todos sem contexto de tenant. Cada
  // salão é lido no próprio contexto, então o RLS continua valendo na fila.
  const ids = saloes ?? (await pool.query('SELECT id FROM saloes ORDER BY id')).rows.map((r) => r.id as number);
  let processadas = 0;
  for (const salaoId of ids) {
    const notas = await pegarPendentes(salaoId, limitePorSalao);
    for (const nota of notas) {
      try {
        await gravarResultado(nota, await processador(nota));
      } catch (erro) {
        console.error(`[fiscal] nota ${nota.id} (salão ${salaoId}) falhou:`, erro instanceof Error ? erro.message : erro);
        await gravarFalha(nota, erro);
      }
      processadas++;
    }
  }
  return processadas;
};

// Loop do servidor. Liga sozinho quando FISCAL_MASTER_KEY existe; desliga com
// FISCAL_WORKER=off (ex.: num segundo processo que só serve a API).
export const iniciarWorkerFiscal = (intervaloMs = 15_000) => {
  if (process.env.FISCAL_WORKER === 'off' || !cofreDisponivel()) return null;
  let rodando = false;
  const timer = setInterval(async () => {
    if (rodando) return;
    rodando = true;
    try {
      await processarFila();
    } catch (e) {
      console.error('[fiscal] falha no loop do worker:', e);
    } finally {
      rodando = false;
    }
  }, intervaloMs);
  timer.unref();
  console.log('[INFO] Worker fiscal ligado.');
  return timer;
};
