import forge from 'node-forge';

// Leitura do certificado A1 (.pfx / PKCS#12) do salão. Usa node-forge porque o
// crypto do Node não abre PKCS#12 (só o https.Agent aceita pfx direto, que é
// o que a transmissão vai usar). Certificados ICP-Brasil antigos vêm com
// RC2/3DES, que o OpenSSL 3 só abre em modo legacy; o forge abre todos.

export interface CertificadoA1 {
  certPem: string;
  // Os outros certificados do arquivo (cadeia da AC), mandados junto no mTLS.
  cadeiaPem: string[];
  chavePem: string;
  titular: string;
  cnpj: string;
  emissor: string;
  serial: string;
  validoDe: Date;
  validoAte: Date;
}

export class CertificadoInvalidoError extends Error {}

// OID do CNPJ no otherName do SubjectAltName de um e-CNPJ ICP-Brasil.
const OID_CNPJ = '2.16.76.1.3.3';

const cnpjDoCertificado = (cert: forge.pki.Certificate, titular: string): string | null => {
  // e-CNPJ: o CN termina em ":<CNPJ>" (ex.: "SALAO EXEMPLO LTDA:11222333000181").
  const doCn = /:(\d{14})$/.exec(titular);
  if (doCn) return doCn[1];
  const san = cert.getExtension('subjectAltName') as { altNames?: { type: number; value: unknown }[] } | null;
  for (const alt of san?.altNames ?? []) {
    // type 0 = otherName; o forge entrega o ASN.1 cru.
    if (alt.type !== 0 || typeof alt.value !== 'object' || alt.value === null) continue;
    const asn1 = alt.value as forge.asn1.Asn1;
    const partes = Array.isArray(asn1.value) ? (asn1.value as forge.asn1.Asn1[]) : [];
    const oid = partes[0] && typeof partes[0].value === 'string' ? forge.asn1.derToOid(partes[0].value) : null;
    if (oid !== OID_CNPJ) continue;
    const texto = forge.asn1.toDer(asn1).getBytes();
    const digitos = /(\d{14})/.exec(texto);
    if (digitos) return digitos[1];
  }
  return null;
};

export const lerCertificadoA1 = (pfx: Buffer, senha: string): CertificadoA1 => {
  let p12: forge.pkcs12.Pkcs12Pfx;
  try {
    const asn1 = forge.asn1.fromDer(forge.util.createBuffer(pfx.toString('binary')));
    p12 = forge.pkcs12.pkcs12FromAsn1(asn1, false, senha);
  } catch (e) {
    const msg = e instanceof Error ? e.message : '';
    if (/password|MAC|decrypt/i.test(msg)) {
      throw new CertificadoInvalidoError('Senha do certificado incorreta.');
    }
    throw new CertificadoInvalidoError('Arquivo não é um certificado A1 (.pfx) válido.');
  }

  const chaves = [
    ...(p12.getBags({ bagType: forge.pki.oids.pkcs8ShroudedKeyBag })[forge.pki.oids.pkcs8ShroudedKeyBag] ?? []),
    ...(p12.getBags({ bagType: forge.pki.oids.keyBag })[forge.pki.oids.keyBag] ?? []),
  ];
  const chave = chaves.find((b) => b.key)?.key as forge.pki.rsa.PrivateKey | undefined;
  if (!chave) {
    throw new CertificadoInvalidoError('O arquivo não tem a chave privada. Exporte o A1 com a chave privada.');
  }

  // Com mais de um certificado no arquivo (a cadeia da AC vem junto), o do
  // titular é o que casa com a chave privada.
  const certs = (p12.getBags({ bagType: forge.pki.oids.certBag })[forge.pki.oids.certBag] ?? [])
    .map((b) => b.cert)
    .filter((c): c is forge.pki.Certificate => !!c);
  const cert = certs.find((c) => {
    const pub = c.publicKey as forge.pki.rsa.PublicKey;
    return pub.n && pub.n.equals(chave.n);
  });
  if (!cert) {
    throw new CertificadoInvalidoError('Não encontrei o certificado que corresponde à chave privada.');
  }

  const titular = String(cert.subject.getField('CN')?.value ?? '');
  const cnpj = cnpjDoCertificado(cert, titular);
  if (!cnpj) {
    throw new CertificadoInvalidoError('O certificado não é um e-CNPJ (não encontrei o CNPJ do titular).');
  }

  return {
    certPem: forge.pki.certificateToPem(cert),
    cadeiaPem: certs.filter((c) => c !== cert).map((c) => forge.pki.certificateToPem(c)),
    chavePem: forge.pki.privateKeyToPem(chave),
    titular: titular.replace(/:\d{14}$/, ''),
    cnpj,
    emissor: String(cert.issuer.getField('CN')?.value ?? ''),
    serial: cert.serialNumber,
    validoDe: cert.validity.notBefore,
    validoAte: cert.validity.notAfter,
  };
};
