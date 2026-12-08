import { request } from 'node:https';
import { gunzipSync, gzipSync } from 'node:zlib';
import type { AmbienteFiscal } from './dps';

// Cliente da Sefin Nacional (API REST da NFS-e padrão nacional). Toda chamada
// é mTLS com o A1 do salão. Os XMLs vão e voltam em gzip + base64 dentro de
// JSON (campos *XmlGZipB64).

export const HOSTS_SEFIN: Record<AmbienteFiscal, string> = {
  homologacao: 'https://sefin.producaorestrita.nfse.gov.br/SefinNacional',
  producao: 'https://sefin.nfse.gov.br/SefinNacional',
};

export interface RespostaHttp {
  status: number;
  body: Buffer;
}

export interface Credencial {
  certPem: string;
  chavePem: string;
}

export type Transporte = (
  url: string,
  opcoes: Credencial & { method?: 'GET' | 'POST'; json?: unknown; timeoutMs?: number }
) => Promise<RespostaHttp>;

export interface MensagemSefin {
  codigo: string;
  descricao: string;
  complemento?: string;
}

// A Sefin respondeu e recusou: a DPS não virou nota. Não adianta repetir.
export class RejeicaoSefin extends Error {
  constructor(
    public readonly status: number,
    public readonly erros: MensagemSefin[]
  ) {
    super(
      erros.length
        ? erros.map((e) => `${e.codigo}: ${e.descricao}${e.complemento ? ` (${e.complemento})` : ''}`).join(' | ')
        : `A Sefin recusou o pedido (HTTP ${status}).`
    );
    this.name = 'RejeicaoSefin';
  }
}

// Falha de rede, timeout ou 5xx: não se sabe se a Sefin processou. Repetir é
// seguro porque o worker primeiro pergunta pela DPS (o Id é fixo por nota).
export class FalhaSefin extends Error {
  constructor(mensagem: string, public readonly status?: number) {
    super(mensagem);
    this.name = 'FalhaSefin';
  }
}

// A Sefin exige a declaração com encoding UTF-8 (rejeição E1229). Ela fica
// fora do elemento assinado, então pode entrar depois da assinatura.
export const DECLARACAO_XML = '<?xml version="1.0" encoding="UTF-8"?>';
export const comDeclaracao = (xml: string) => (xml.startsWith('<?xml') ? xml : DECLARACAO_XML + xml);
export const empacotarXml = (xml: string) => gzipSync(Buffer.from(comDeclaracao(xml), 'utf8')).toString('base64');
export const desempacotarXml = (b64: string) => gunzipSync(Buffer.from(b64, 'base64')).toString('utf8');

export const transporteHttps: Transporte = (url, { certPem, chavePem, method = 'GET', json, timeoutMs = 60_000 }) => {
  const payload = json === undefined ? undefined : JSON.stringify(json);
  return new Promise((resolve, reject) => {
    const req = request(
      url,
      {
        method,
        key: chavePem,
        cert: certPem,
        minVersion: 'TLSv1.2',
        headers: {
          Accept: 'application/json',
          ...(payload ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } : {}),
        },
      },
      (res) => {
        const partes: Buffer[] = [];
        res.on('data', (p: Buffer) => partes.push(p));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, body: Buffer.concat(partes) }));
        res.on('error', (e) => reject(new FalhaSefin(`Resposta interrompida: ${e.message}`)));
      }
    );
    req.setTimeout(timeoutMs, () => req.destroy(new Error(`sem resposta em ${timeoutMs / 1000}s`)));
    req.on('error', (e) => reject(new FalhaSefin(`Falha de conexão com a Sefin: ${e.message}`)));
    req.end(payload);
  });
};

const lerJson = (r: RespostaHttp): Record<string, any> | null => {
  try {
    return JSON.parse(r.body.toString('utf8'));
  } catch {
    return null;
  }
};

// A API alterna Codigo/codigo e lista/objeto único conforme a rota.
const mensagens = (v: unknown): MensagemSefin[] => {
  if (!v) return [];
  return (Array.isArray(v) ? v : [v]).map((m: any) => ({
    codigo: String(m?.Codigo ?? m?.codigo ?? ''),
    descricao: String(m?.Descricao ?? m?.descricao ?? ''),
    complemento: m?.Complemento ?? m?.complemento ?? undefined,
  }));
};

const extrairTag = (xml: string, nome: string) => xml.match(new RegExp(`<(?:\\w+:)?${nome}>([^<]*)</`))?.[1] ?? null;

export interface NfseAutorizada {
  chave: string;
  numero: string | null;
  xml: string;
  alertas: MensagemSefin[];
}

export const lerNfse = (xml: string, alertas: MensagemSefin[] = []): NfseAutorizada => {
  const id = xml.match(/<infNFSe[^>]*\sId="NFS(\d{50})"/)?.[1];
  if (!id) throw new FalhaSefin('A Sefin devolveu um XML de NFS-e sem chave de acesso.');
  return { chave: id, numero: extrairTag(xml, 'nNFSe'), xml, alertas };
};

export const criarClienteSefin = ({
  ambiente,
  credencial,
  transporte = transporteHttps,
  host = process.env.FISCAL_SEFIN_URL || HOSTS_SEFIN[ambiente],
}: {
  ambiente: AmbienteFiscal;
  credencial: Credencial;
  transporte?: Transporte;
  host?: string;
}) => {
  const chamar = async (caminho: string, method: 'GET' | 'POST' = 'GET', json?: unknown) => {
    const r = await transporte(`${host}${caminho}`, { ...credencial, method, json });
    if (r.status >= 500 || r.status === 0 || r.status === 429) {
      throw new FalhaSefin(`A Sefin respondeu HTTP ${r.status}.`, r.status);
    }
    return { status: r.status, corpo: lerJson(r) };
  };

  const recusa = (status: number, corpo: Record<string, any> | null) =>
    new RejeicaoSefin(status, mensagens(corpo?.erros ?? corpo?.Erros ?? corpo?.erro));

  const obterNfse = async (chave: string): Promise<NfseAutorizada> => {
    const { status, corpo } = await chamar(`/nfse/${chave}`);
    if (status !== 200 || !corpo?.nfseXmlGZipB64) throw recusa(status, corpo);
    return lerNfse(desempacotarXml(corpo.nfseXmlGZipB64));
  };

  return {
    // Transmite a DPS assinada. Devolve a NFS-e ou lança RejeicaoSefin/FalhaSefin.
    async emitir(dpsAssinada: string): Promise<NfseAutorizada> {
      const { status, corpo } = await chamar('/nfse', 'POST', { dpsXmlGZipB64: empacotarXml(dpsAssinada) });
      if (status >= 200 && status < 300 && corpo?.nfseXmlGZipB64) {
        return lerNfse(desempacotarXml(corpo.nfseXmlGZipB64), mensagens(corpo.alertas));
      }
      if (status >= 200 && status < 300) throw new FalhaSefin('A Sefin aceitou o envio mas não devolveu a NFS-e.');
      throw recusa(status, corpo);
    },

    // NFS-e gerada a partir desta DPS, ou null se a DPS não virou nota.
    async consultarDps(idDps: string): Promise<NfseAutorizada | null> {
      const { status, corpo } = await chamar(`/dps/${idDps}`);
      if (status === 404) return null;
      if (status !== 200) throw recusa(status, corpo);
      return corpo?.chaveAcesso ? obterNfse(String(corpo.chaveAcesso)) : null;
    },

    obterNfse,

    // Registra um evento (cancelamento) assinado. Devolve o XML do evento.
    async registrarEvento(chave: string, pedidoAssinado: string): Promise<string> {
      const { status, corpo } = await chamar(`/nfse/${chave}/eventos`, 'POST', {
        pedidoRegistroEventoXmlGZipB64: empacotarXml(pedidoAssinado),
      });
      if (status >= 200 && status < 300 && corpo?.eventoXmlGZipB64) return desempacotarXml(corpo.eventoXmlGZipB64);
      if (status >= 200 && status < 300) throw new FalhaSefin('A Sefin aceitou o evento mas não devolveu o XML.');
      throw recusa(status, corpo);
    },
  };
};

export type ClienteSefin = ReturnType<typeof criarClienteSefin>;
