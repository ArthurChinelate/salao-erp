import { PoolClient } from 'pg';
import { withTenantTransaction } from '../config/db';
import { assinarXml } from './assinatura';
import { carregarCertificado } from './cofreCertificado';
import { AmbienteFiscal, gerarDps, gerarPedidoCancelamento, ItemDps, Regime } from './dps';
import { ClienteSefin, criarClienteSefin, Credencial, FalhaSefin, RejeicaoSefin } from './sefin';
import type { CertificadoA1 } from './certificado';
import type { NotaNaFila, Processador } from './worker';

// NFS-e Nacional (fase 1): da comanda fechada até a nota autorizada.
//
// - enfileirarNfseComanda: monta uma DPS por código de tributação nacional
//   (uma DPS só leva um cTribNac), reserva o número e grava 'pendente'.
// - criarProcessadorNfse: o worker assina, transmite e grava o resultado.
// - cancelarNfse: evento 101101, síncrono (a pessoa espera a resposta).

export class ErroEmissao extends Error {
  constructor(message: string, public readonly status = 400) {
    super(message);
  }
}

export type FabricaClienteSefin = (p: { ambiente: AmbienteFiscal; credencial: Credencial }) => ClienteSefin;

const credencialDe = (cert: CertificadoA1): Credencial => ({
  certPem: [cert.certPem, ...cert.cadeiaPem].join(''),
  chavePem: cert.chavePem,
});

// Produção emite nota de verdade: só com a chave ligada no servidor.
export const producaoLiberada = () => process.env.FISCAL_PERMITIR_PRODUCAO === 'true';

interface ItemComanda {
  item_id: number;
  descricao: string;
  valor: string;
  desconto: string;
  codigo_tributacao_nacional: string;
  codigo_nbs: string | null;
  parceiro_cnpj: string | null;
  parceiro_nome: string | null;
  cota_parte: string | null;
}

const lerConfig = async (client: PoolClient, salaoId: number, bloquear = false) => {
  const { rows } = await client.query(
    `SELECT * FROM salao_fiscal WHERE salao_id = $1${bloquear ? ' FOR UPDATE' : ''}`,
    [salaoId]
  );
  if (!rows[0]) throw new ErroEmissao('Preencha os dados fiscais do salão em Configurações > Fiscal.');
  return rows[0];
};

export interface NotaCriada {
  id: number;
  idDps: string;
  numero: number;
  codigoTributacaoNacional: string;
  valor: number;
}

export const enfileirarNfseComanda = (salaoId: number, comandaId: number, agora = new Date()) =>
  withTenantTransaction(salaoId, async (client): Promise<NotaCriada[]> => {
    const comanda = (
      await client.query(
        `SELECT co.id, co.status, co.fechada_em, cl.nome, cl.cpf, cl.email
         FROM comandas co JOIN clientes cl ON cl.id = co.cliente_id
         WHERE co.id = $1`,
        [comandaId]
      )
    ).rows[0];
    if (!comanda) throw new ErroEmissao('Comanda não encontrada.', 404);
    if (comanda.status !== 'fechada') throw new ErroEmissao('Feche a comanda antes de emitir a nota.');

    // FOR UPDATE: duas emissões ao mesmo tempo não pegam o mesmo número.
    const config = await lerConfig(client, salaoId, true);
    if (config.ambiente === 'producao' && !producaoLiberada()) {
      throw new ErroEmissao('A emissão em produção ainda não está liberada neste servidor. Use homologação.');
    }
    const temCert = await client.query('SELECT 1 FROM certificados_fiscais WHERE salao_id = $1', [salaoId]);
    if (!temCert.rows[0]) throw new ErroEmissao('Envie o certificado A1 do salão antes de emitir.');

    // Cota-parte = comissão do item, quando o profissional é parceiro com CNPJ.
    const { rows: itens } = await client.query<ItemComanda>(
      `SELECT ci.id AS item_id, s.nome_mostra AS descricao, ci.valor, ci.desconto,
              s.codigo_tributacao_nacional, s.codigo_nbs,
              p.parceiro_cnpj, COALESCE(p.parceiro_razao_social, u.nome) AS parceiro_nome,
              (SELECT sum(cm.valor) FROM comissoes cm WHERE cm.comanda_item_id = ci.id) AS cota_parte
       FROM comanda_itens ci
       JOIN servicos s ON s.id = ci.servico_id
       JOIN profissionais p ON p.id = ci.profissional_id
       JOIN usuarios u ON u.id = p.usuario_id
       WHERE ci.comanda_id = $1
       ORDER BY ci.id`,
      [comandaId]
    );
    const cobrados = itens.filter((i) => Number(i.valor) - Number(i.desconto) > 0);
    if (cobrados.length === 0) throw new ErroEmissao('A comanda não tem serviço cobrado para a nota.');

    const vivas = await client.query(
      `SELECT codigo_tributacao_nacional FROM notas_fiscais
       WHERE comanda_id = $1 AND tipo = 'nfse' AND ambiente = $2 AND status NOT IN ('rejeitada', 'erro', 'cancelada')`,
      [comandaId, config.ambiente]
    );
    const jaEmitidos = new Set(vivas.rows.map((r) => r.codigo_tributacao_nacional));

    const grupos = new Map<string, ItemComanda[]>();
    for (const i of cobrados) {
      if (jaEmitidos.has(i.codigo_tributacao_nacional)) continue;
      grupos.set(i.codigo_tributacao_nacional, [...(grupos.get(i.codigo_tributacao_nacional) ?? []), i]);
    }
    if (grupos.size === 0) throw new ErroEmissao('Esta comanda já tem NFS-e emitida ou na fila.', 409);

    const tomador = comanda.cpf ? { cpf: comanda.cpf, nome: comanda.nome, email: comanda.email } : null;
    let numero = Number(config.proximo_numero_dps);
    const criadas: NotaCriada[] = [];

    for (const [cTribNac, grupo] of grupos) {
      const nbs = grupo.find((i) => i.codigo_nbs)?.codigo_nbs ?? null;
      const itensDps: ItemDps[] = grupo.map((i) => ({
        descricao: i.descricao,
        valor: Number(i.valor),
        desconto: Number(i.desconto),
        parceiro:
          i.parceiro_cnpj && Number(i.cota_parte) > 0
            ? { cnpj: i.parceiro_cnpj, nome: i.parceiro_nome ?? '', cotaParte: Number(i.cota_parte) }
            : null,
      }));
      let dps;
      try {
        dps = gerarDps({
          ambiente: config.ambiente,
          emitente: {
            cnpj: config.cnpj,
            codigoMunicipio: config.codigo_municipio,
            regime: config.regime as Regime,
            regimeApuracaoSn: config.regime_apuracao_sn,
            aliquotaIss: config.aliquota_iss === null ? null : Number(config.aliquota_iss),
            percentualTributosSn: config.percentual_tributos_sn === null ? null : Number(config.percentual_tributos_sn),
            serie: config.serie_dps,
          },
          numero,
          competencia: comanda.fechada_em ?? agora,
          tomador,
          codigoTributacaoNacional: cTribNac,
          codigoNbs: nbs,
          itens: itensDps,
          agora,
        });
      } catch (e) {
        throw new ErroEmissao(e instanceof Error ? e.message : String(e));
      }
      const valor = itensDps.reduce((s, i) => s + i.valor - i.desconto, 0);
      const { rows } = await client.query(
        `INSERT INTO notas_fiscais (salao_id, tipo, comanda_id, ambiente, serie, numero, id_dps,
           codigo_tributacao_nacional, valor, xml_gerado)
         VALUES ($1, 'nfse', $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
        [salaoId, comandaId, config.ambiente, config.serie_dps, numero, dps.id, cTribNac, valor.toFixed(2), dps.xml]
      );
      criadas.push({ id: rows[0].id, idDps: dps.id, numero, codigoTributacaoNacional: cTribNac, valor });
      numero++;
    }
    await client.query('UPDATE salao_fiscal SET proximo_numero_dps = $2, atualizado_em = now() WHERE salao_id = $1', [
      salaoId,
      numero,
    ]);
    return criadas;
  });

const carregarCert = (salaoId: number) =>
  withTenantTransaction(salaoId, (client) => carregarCertificado(client, salaoId));

// Processador do worker para NFS-e. Antes de reenviar uma nota que já foi
// tentada (a anterior pode ter chegado e a resposta se perdido), pergunta à
// Sefin pela DPS; a Sefin também recusa uma DPS repetida, então uma recusa
// passa pela mesma conferência antes de virar 'rejeitada'.
export const criarProcessadorNfse =
  (fabrica: FabricaClienteSefin = criarClienteSefin): Processador =>
  async (nota: NotaNaFila) => {
    if (!nota.xml_gerado || !nota.id_dps || !nota.ambiente) {
      return { status: 'rejeitada', motivo: 'Nota sem DPS gerada.' };
    }
    if (nota.ambiente === 'producao' && !producaoLiberada()) {
      throw new Error('Emissão em produção não liberada neste servidor (FISCAL_PERMITIR_PRODUCAO).');
    }
    const cert = await carregarCert(nota.salao_id);
    const xmlAssinado = assinarXml(nota.xml_gerado, {
      elemento: 'infDPS',
      chavePem: cert.chavePem,
      certPem: cert.certPem,
      algoritmo: 'sha256',
    });
    const sefin = fabrica({ ambiente: nota.ambiente, credencial: credencialDe(cert) });
    const autorizada = (n: Awaited<ReturnType<ClienteSefin['emitir']>>) =>
      ({
        status: 'autorizada',
        xmlAssinado,
        xmlAutorizado: n.xml,
        chave: n.chave,
        protocolo: n.chave,
        numeroNfse: n.numero,
        alertas: n.alertas.map((a) => `${a.codigo}: ${a.descricao}`).join(' | ') || null,
      }) as const;

    if (nota.tentativas > 1) {
      const existente = await sefin.consultarDps(nota.id_dps);
      if (existente) return autorizada(existente);
    }
    try {
      return autorizada(await sefin.emitir(xmlAssinado));
    } catch (e) {
      if (!(e instanceof RejeicaoSefin)) throw e;
      const existente = await sefin.consultarDps(nota.id_dps).catch(() => null);
      if (existente) return autorizada(existente);
      return { status: 'rejeitada', xmlAssinado, motivo: e.message };
    }
  };

export const MOTIVOS_CANCELAMENTO = { '1': 'Erro na emissão', '2': 'Serviço não prestado', '9': 'Outros' } as const;

export const cancelarNfse = async (
  salaoId: number,
  notaId: number,
  { motivo, justificativa, usuarioId }: { motivo: '1' | '2' | '9'; justificativa: string; usuarioId: number },
  fabrica: FabricaClienteSefin = criarClienteSefin
) => {
  const { nota, config, cert } = await withTenantTransaction(salaoId, async (client) => {
    const nota = (await client.query(`SELECT * FROM notas_fiscais WHERE id = $1 AND tipo = 'nfse'`, [notaId])).rows[0];
    if (!nota) throw new ErroEmissao('Nota não encontrada.', 404);
    if (nota.status !== 'autorizada' || !nota.chave) {
      throw new ErroEmissao('Só uma NFS-e autorizada pode ser cancelada.', 409);
    }
    return { nota, config: await lerConfig(client, salaoId), cert: await carregarCertificado(client, salaoId) };
  });

  let pedido;
  try {
    pedido = gerarPedidoCancelamento({ ambiente: nota.ambiente, cnpj: config.cnpj, chave: nota.chave, motivo, justificativa });
  } catch (e) {
    throw new ErroEmissao(e instanceof Error ? e.message : String(e));
  }
  const xmlEnviado = assinarXml(pedido.xml, {
    elemento: 'infPedReg',
    chavePem: cert.chavePem,
    certPem: cert.certPem,
    algoritmo: 'sha256',
  });
  const sefin = fabrica({ ambiente: nota.ambiente, credencial: credencialDe(cert) });

  const registrar = (status: 'registrado' | 'rejeitado', resposta: string | null, xmlRetorno: string | null) =>
    withTenantTransaction(salaoId, async (client) => {
      await client.query(
        `INSERT INTO eventos_fiscais (salao_id, nota_fiscal_id, tipo, status, codigo_motivo, motivo, resposta,
           xml_enviado, xml_retorno, usuario_id)
         VALUES ($1, $2, 'cancelamento', $3, $4, $5, $6, $7, $8, $9)`,
        [salaoId, notaId, status, motivo, justificativa.trim(), resposta, xmlEnviado, xmlRetorno, usuarioId]
      );
      if (status === 'registrado') {
        await client.query(
          `UPDATE notas_fiscais SET status = 'cancelada', cancelada_em = now(), atualizado_em = now() WHERE id = $1`,
          [notaId]
        );
      }
    });

  try {
    const xmlRetorno = await sefin.registrarEvento(nota.chave, xmlEnviado);
    await registrar('registrado', null, xmlRetorno);
  } catch (e) {
    if (e instanceof RejeicaoSefin) {
      await registrar('rejeitado', e.message, null);
      throw new ErroEmissao(`A Sefin recusou o cancelamento: ${e.message}`, 422);
    }
    if (e instanceof FalhaSefin) {
      throw new ErroEmissao('Não foi possível falar com a Sefin agora. Tente o cancelamento de novo em alguns minutos.', 502);
    }
    throw e;
  }
};
