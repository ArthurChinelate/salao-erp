import { SignedXml } from 'xml-crypto';
import { DOMParser } from '@xmldom/xmldom';

// Assinatura XMLDSig envelopada, o formato da DPS da NFS-e Nacional (sobre
// infDPS) e da NF-e/NFC-e (sobre infNFe). A Signature entra logo depois do
// elemento assinado, como irmã dele, e carrega o X509 do titular no KeyInfo.
//
// Algoritmo: a NF-e/NFC-e (leiaute 4.00) usa RSA-SHA1; para a DPS o padrão
// aqui é RSA-SHA256. Confirmar contra a documentação técnica vigente na fase 1
// (gov.br/nfse) antes de transmitir.

export type AlgoritmoAssinatura = 'sha1' | 'sha256';

const ALGORITMOS = {
  sha1: {
    assinatura: 'http://www.w3.org/2000/09/xmldsig#rsa-sha1',
    digest: 'http://www.w3.org/2000/09/xmldsig#sha1',
  },
  sha256: {
    assinatura: 'http://www.w3.org/2001/04/xmldsig-more#rsa-sha256',
    digest: 'http://www.w3.org/2001/04/xmlenc#sha256',
  },
} as const;

const C14N = 'http://www.w3.org/TR/2001/REC-xml-c14n-20010315';
const ENVELOPED = 'http://www.w3.org/2000/09/xmldsig#enveloped-signature';

const xpathDo = (elemento: string) => `//*[local-name(.)='${elemento}']`;

export interface OpcoesAssinatura {
  elemento: string; // ex.: 'infDPS', 'infNFe' — precisa ter atributo Id
  chavePem: string;
  certPem: string;
  algoritmo: AlgoritmoAssinatura;
}

export const assinarXml = (xml: string, { elemento, chavePem, certPem, algoritmo }: OpcoesAssinatura): string => {
  const doc = new DOMParser().parseFromString(xml, 'text/xml');
  const alvos = doc.getElementsByTagNameNS('*', elemento);
  if (alvos.length !== 1) {
    throw new Error(`O XML precisa ter exatamente um elemento ${elemento} (tem ${alvos.length}).`);
  }
  if (!alvos[0].getAttribute('Id')) {
    throw new Error(`O elemento ${elemento} precisa do atributo Id.`);
  }

  const alg = ALGORITMOS[algoritmo];
  const sig = new SignedXml({
    privateKey: chavePem,
    publicCert: certPem,
    signatureAlgorithm: alg.assinatura,
    canonicalizationAlgorithm: C14N,
  });
  sig.addReference({
    xpath: xpathDo(elemento),
    transforms: [ENVELOPED, C14N],
    digestAlgorithm: alg.digest,
  });
  sig.computeSignature(xml, { location: { reference: xpathDo(elemento), action: 'after' } });
  return sig.getSignedXml();
};

export interface ResultadoVerificacao {
  valida: boolean;
  erro?: string;
}

// Confere a assinatura usando o certificado que veio no próprio KeyInfo — é o
// que o governo faz do outro lado. Não confere a cadeia ICP-Brasil.
export const verificarAssinatura = (xml: string): ResultadoVerificacao => {
  try {
    const doc = new DOMParser().parseFromString(xml, 'text/xml');
    const assinaturas = doc.getElementsByTagNameNS('http://www.w3.org/2000/09/xmldsig#', 'Signature');
    if (assinaturas.length !== 1) {
      return { valida: false, erro: `Esperava uma assinatura, encontrei ${assinaturas.length}.` };
    }
    const sig = new SignedXml({ getCertFromKeyInfo: SignedXml.getCertFromKeyInfo });
    sig.loadSignature(assinaturas[0] as unknown as Parameters<SignedXml["loadSignature"]>[0]);
    const valida = sig.checkSignature(xml);
    return valida ? { valida } : { valida, erro: 'Assinatura não confere.' };
  } catch (e) {
    return { valida: false, erro: e instanceof Error ? e.message : String(e) };
  }
};
