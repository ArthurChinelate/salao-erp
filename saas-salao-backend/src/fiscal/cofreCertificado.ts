import { PoolClient } from 'pg';
import { cifrar, decifrar } from './cofre';
import { CertificadoA1, lerCertificadoA1 } from './certificado';

// Grava e lê o A1 de um salão. Sempre dentro de uma transação já com o
// tenant setado (withTenantTransaction), por causa do RLS.

export const salvarCertificado = async (
  client: PoolClient,
  salaoId: number,
  pfx: Buffer,
  senha: string,
  cert: CertificadoA1
) => {
  await client.query(
    `INSERT INTO certificados_fiscais
       (salao_id, pfx_cifrado, senha_cifrada, titular, cnpj, emissor, serial, valido_de, valido_ate, enviado_em)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, now())
     ON CONFLICT (salao_id) DO UPDATE SET
       pfx_cifrado = EXCLUDED.pfx_cifrado, senha_cifrada = EXCLUDED.senha_cifrada,
       titular = EXCLUDED.titular, cnpj = EXCLUDED.cnpj, emissor = EXCLUDED.emissor,
       serial = EXCLUDED.serial, valido_de = EXCLUDED.valido_de, valido_ate = EXCLUDED.valido_ate,
       enviado_em = now()`,
    [
      salaoId,
      cifrar(salaoId, 'pfx', pfx),
      cifrar(salaoId, 'senha_pfx', Buffer.from(senha, 'utf8')),
      cert.titular,
      cert.cnpj,
      cert.emissor,
      cert.serial,
      cert.validoDe,
      cert.validoAte,
    ]
  );
};

export class SemCertificadoError extends Error {
  constructor() {
    super('O salão não tem certificado A1 cadastrado.');
  }
}

export const carregarCertificado = async (client: PoolClient, salaoId: number): Promise<CertificadoA1> => {
  const { rows } = await client.query('SELECT pfx_cifrado, senha_cifrada FROM certificados_fiscais WHERE salao_id = $1', [
    salaoId,
  ]);
  if (rows.length === 0) throw new SemCertificadoError();
  const pfx = decifrar(salaoId, 'pfx', rows[0].pfx_cifrado);
  const senha = decifrar(salaoId, 'senha_pfx', rows[0].senha_cifrada).toString('utf8');
  return lerCertificadoA1(pfx, senha);
};
