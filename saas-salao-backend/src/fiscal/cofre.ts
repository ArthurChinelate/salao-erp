import crypto from 'crypto';

// Cofre dos segredos fiscais (o .pfx do A1, a senha dele, o CSC da NFC-e).
// AES-256-GCM com a chave mestra em FISCAL_MASTER_KEY (32 bytes em base64),
// que fica só na variável de ambiente do servidor, nunca no banco. Cada valor
// leva um IV próprio e um "contexto" (salão + campo) como dado autenticado,
// então um valor cifrado copiado para outro salão ou outro campo não abre.
//
// Formato: versão (1 byte) | IV (12) | tag (16) | texto cifrado.

const VERSAO = 1;

export class CofreIndisponivelError extends Error {
  constructor() {
    super('FISCAL_MASTER_KEY não configurada no servidor.');
  }
}

const chaveMestra = (): Buffer => {
  const bruta = process.env.FISCAL_MASTER_KEY;
  if (!bruta) throw new CofreIndisponivelError();
  const chave = Buffer.from(bruta, 'base64');
  if (chave.length !== 32) {
    throw new Error('FISCAL_MASTER_KEY precisa ter 32 bytes em base64 (gere com: openssl rand -base64 32).');
  }
  return chave;
};

export const cofreDisponivel = () => {
  try {
    chaveMestra();
    return true;
  } catch {
    return false;
  }
};

const contexto = (salaoId: number, campo: string) => Buffer.from(`erp-fiscal:${salaoId}:${campo}`);

export const cifrar = (salaoId: number, campo: string, valor: Buffer): Buffer => {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', chaveMestra(), iv);
  cipher.setAAD(contexto(salaoId, campo));
  const cifrado = Buffer.concat([cipher.update(valor), cipher.final()]);
  return Buffer.concat([Buffer.from([VERSAO]), iv, cipher.getAuthTag(), cifrado]);
};

export const decifrar = (salaoId: number, campo: string, pacote: Buffer): Buffer => {
  if (pacote.length < 29 || pacote[0] !== VERSAO) throw new Error('Valor cifrado em formato desconhecido.');
  const iv = pacote.subarray(1, 13);
  const tag = pacote.subarray(13, 29);
  const decipher = crypto.createDecipheriv('aes-256-gcm', chaveMestra(), iv);
  decipher.setAAD(contexto(salaoId, campo));
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(pacote.subarray(29)), decipher.final()]);
};
