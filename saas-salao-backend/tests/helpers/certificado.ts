import forge from 'node-forge';

// Gera um "e-CNPJ A1" de teste (autoassinado, CN "<razão>:<CNPJ>" como os
// ICP-Brasil) em PKCS#12, para os testes nunca dependerem de um certificado real.
let chaves: forge.pki.rsa.KeyPair | null = null;
const parDeChaves = () => (chaves ??= forge.pki.rsa.generateKeyPair({ bits: 2048, e: 0x10001 }));

export function gerarPfxTeste({
  cnpj = '11222333000181',
  razao = 'SALAO TESTE LTDA',
  senha = 'senha-teste',
  diasValidade = 365,
  comCnpj = true,
}: { cnpj?: string; razao?: string; senha?: string; diasValidade?: number; comCnpj?: boolean } = {}) {
  const { privateKey, publicKey } = parDeChaves();
  const cert = forge.pki.createCertificate();
  cert.publicKey = publicKey;
  cert.serialNumber = '0' + Math.floor(Math.random() * 1e12).toString(16);
  cert.validity.notBefore = new Date(Date.now() - 86_400_000 * 2);
  cert.validity.notAfter = new Date(Date.now() + 86_400_000 * diasValidade);
  const subject = [{ name: 'commonName', value: comCnpj ? `${razao}:${cnpj}` : razao }, { name: 'countryName', value: 'BR' }];
  cert.setSubject(subject);
  cert.setIssuer([{ name: 'commonName', value: 'AC TESTE ERP' }]);
  cert.sign(privateKey, forge.md.sha256.create());
  const p12 = forge.pkcs12.toPkcs12Asn1(privateKey, [cert], senha, { algorithm: '3des' });
  return { pfx: Buffer.from(forge.asn1.toDer(p12).getBytes(), 'binary'), senha, cnpj };
}
