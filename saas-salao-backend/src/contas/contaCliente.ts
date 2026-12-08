import jwt from 'jsonwebtoken';
import { PoolClient } from 'pg';
import { queryWithTenant, withTenantTransaction } from '../config/db';
import { clientePorTelefone, telefoneParaSalvar } from '../agendamento/autoatendimento';

// Client accounts (contas_clientes, migration 0013): a client of one salão
// signs up on its public page, or the recepção creates the account for
// them. Separate from staff logins in every way — own table, own token
// audience, and staff routes refuse a client token (authMiddleware.ts).

// Bump when the privacy notice's text changes (frontend
// pages/PaginaPublica/Privacidade.tsx shows the same version), so each
// consent records which notice it was given to.
export const POLITICA_PRIVACIDADE_VERSAO = '2026-10-21';

export const SENHA_MINIMA_CLIENTE = 6;

// ---------- Validation ----------

export const somenteDigitos = (valor: unknown) => (typeof valor === 'string' ? valor.replace(/\D/g, '') : '');

// CPF check digits (mod 11). Eleven equal digits pass the math but aren't
// valid CPFs, so they're refused too.
export const cpfValido = (cpf: string) => {
  if (!/^\d{11}$/.test(cpf) || /^(\d)\1{10}$/.test(cpf)) return false;
  const digito = (base: string) => {
    const soma = [...base].reduce((acc, d, i) => acc + Number(d) * (base.length + 1 - i), 0);
    const resto = (soma * 10) % 11;
    return resto === 10 ? 0 : resto;
  };
  return digito(cpf.slice(0, 9)) === Number(cpf[9]) && digito(cpf.slice(0, 10)) === Number(cpf[10]);
};

// "***.456.789-**": enough for the recepção to tell two clientes apart,
// not enough to use the number.
export const mascararCpf = (cpf: string | null) => (cpf ? `***.${cpf.slice(3, 6)}.${cpf.slice(6, 9)}-**` : null);

export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export interface DadosConta {
  nome: string;
  email: string;
  telefone: string; // digits
  cpf: string; // 11 digits
}

// Nome, e-mail, telefone and CPF are all required for an account.
export const validarDadosConta = (body: any): { dados: DadosConta } | { erro: string } => {
  const nome = typeof body?.nome === 'string' ? body.nome.trim().replace(/\s+/g, ' ') : '';
  const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
  const telefone = somenteDigitos(body?.telefone);
  const cpf = somenteDigitos(body?.cpf);
  if (nome.length < 2 || nome.length > 100) return { erro: 'Informe seu nome.' };
  if (!EMAIL_RE.test(email) || email.length > 200) return { erro: 'Informe um e-mail válido.' };
  // DDD + number, with or without the country code.
  if (!/^(55)?\d{10,11}$/.test(telefone)) return { erro: 'Informe um telefone com DDD.' };
  if (!cpfValido(cpf)) return { erro: 'Informe um CPF válido.' };
  return { dados: { nome, email, telefone, cpf } };
};

// Unique-violation (23505) → the message a client or the recepção sees.
export const mensagemDeConflito = (error: any): string | null => {
  if (error?.code !== '23505') return null;
  switch (error.constraint) {
    case 'clientes_salao_cpf_key':
      return 'Esse CPF já está no cadastro de outro cliente do salão.';
    case 'clientes_salao_id_telefone_key':
      return 'Esse telefone já está no cadastro de outro cliente do salão.';
    case 'contas_clientes_salao_id_email_key':
      return 'Esse e-mail já é usado por outra conta neste salão.';
    case 'contas_clientes_cliente_id_key':
      return 'Esse cliente já tem uma conta.';
    default:
      return 'Esses dados já estão em outro cadastro do salão.';
  }
};

// Public address of a salão's privacy notice (frontend route
// /s/:slug/privacidade), for messages sent outside the page (WhatsApp bot).
export const linkAvisoPrivacidade = (slug: string) =>
  `${(process.env.PUBLIC_SITE_URL || 'http://localhost:5173').replace(/\/$/, '')}/s/${slug}/privacidade`;

// ---------- Token ----------

const AUDIENCIA = 'cliente';

export interface ClientePayload {
  tipo: 'cliente';
  contaId: number;
  clienteId: number;
  tenantId: number;
}

export const assinarTokenCliente = (payload: Omit<ClientePayload, 'tipo'>) =>
  jwt.sign({ ...payload, tipo: 'cliente' }, process.env.JWT_SECRET as string, {
    expiresIn: '30d',
    audience: AUDIENCIA,
  });

export const verificarTokenCliente = (token: string): ClientePayload | null => {
  try {
    const payload = jwt.verify(token, process.env.JWT_SECRET as string, { audience: AUDIENCIA }) as ClientePayload;
    return payload.tipo === 'cliente' ? payload : null;
  } catch {
    return null;
  }
};

// ---------- Sign-up from the page ----------

export type ResultadoCadastro =
  | { ok: true; contaId: number; clienteId: number }
  | { ok: false; status: number; erro: string };

const PROCURE_O_SALAO = 'Encontramos um cadastro no salão que não bate com esses dados. Fale com o salão para criar sua conta.';

// Links the new account to the salão's existing CRM record when the CPF,
// e-mail or phone is already there, so the recepção keeps one cliente per
// person; otherwise creates the cliente. Refuses (and sends the client to
// the salão) when the data points at two different records, or at one
// whose saved CPF is someone else's.
export const cadastrarContaCliente = async (
  salaoId: number,
  dados: DadosConta,
  senhaHash: string
): Promise<ResultadoCadastro> => {
  const [porCpf, porEmail, porTelefone] = await Promise.all([
    queryWithTenant(salaoId, `SELECT id FROM clientes WHERE cpf = $1`, [dados.cpf]),
    queryWithTenant(salaoId, `SELECT id FROM clientes WHERE lower(email) = $1`, [dados.email]),
    clientePorTelefone(salaoId, dados.telefone),
  ]);
  const ids = new Set<number>([
    ...porCpf.rows.map((r) => r.id as number),
    ...porEmail.rows.map((r) => r.id as number),
    ...(porTelefone ? [porTelefone.id] : []),
  ]);
  if (ids.size > 1) return { ok: false, status: 409, erro: PROCURE_O_SALAO };
  const [existenteId] = [...ids];

  try {
    return await withTenantTransaction(salaoId, async (client) => {
      let clienteId: number;
      if (existenteId !== undefined) {
        const {
          rows: [atual],
        } = await client.query(`SELECT cpf FROM clientes WHERE id = $1 FOR UPDATE`, [existenteId]);
        if (atual.cpf && atual.cpf !== dados.cpf) return { ok: false, status: 409, erro: PROCURE_O_SALAO };
        const jaTem = await client.query(`SELECT 1 FROM contas_clientes WHERE cliente_id = $1`, [existenteId]);
        if (jaTem.rows.length > 0) {
          return { ok: false, status: 409, erro: 'Já existe uma conta com esses dados. Entre com seu e-mail e senha.' };
        }
        // The client is the source of truth for their own name and contact;
        // the record's phone is kept as the salão saved it.
        await client.query(`UPDATE clientes SET nome = $1, email = $2, cpf = $3 WHERE id = $4`, [
          dados.nome,
          dados.email,
          dados.cpf,
          existenteId,
        ]);
        clienteId = existenteId;
      } else {
        const {
          rows: [novo],
        } = await client.query(
          `INSERT INTO clientes (salao_id, nome, telefone, email, cpf) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
          [salaoId, dados.nome, telefoneParaSalvar(dados.telefone), dados.email, dados.cpf]
        );
        clienteId = novo.id;
      }
      const contaId = await inserirConta(client, salaoId, clienteId, dados.email, senhaHash, null);
      return { ok: true, contaId, clienteId };
    });
  } catch (error) {
    const mensagem = mensagemDeConflito(error);
    if (mensagem) return { ok: false, status: 409, erro: mensagem };
    throw error;
  }
};

export const inserirConta = async (
  client: PoolClient,
  salaoId: number,
  clienteId: number,
  email: string,
  senhaHash: string,
  registradoPor: number | null
) => {
  const {
    rows: [conta],
  } = await client.query(
    `INSERT INTO contas_clientes
       (salao_id, cliente_id, email, senha_hash, consentimento_em, consentimento_versao, consentimento_registrado_por)
     VALUES ($1, $2, $3, $4, now(), $5, $6)
     RETURNING id`,
    [salaoId, clienteId, email, senhaHash, POLITICA_PRIVACIDADE_VERSAO, registradoPor]
  );
  return conta.id as number;
};

// LGPD deletion: the cliente record stays (agendamentos, comandas and
// receita still point at it) but carries nothing that identifies the
// person; WhatsApp message texts go too, and the account is removed.
export const anonimizarCliente = (salaoId: number, clienteId: number) =>
  withTenantTransaction(salaoId, async (client) => {
    const { rowCount } = await client.query(
      `UPDATE clientes SET nome = 'Cliente excluído', telefone = 'excluido-' || id, email = NULL, cpf = NULL,
         observacoes = NULL, atencao_especial = false, consentimento_em = NULL, consentimento_versao = NULL
       WHERE id = $1`,
      [clienteId]
    );
    if (!rowCount) return false;
    await client.query(
      `UPDATE mensagens SET texto = '[mensagem removida a pedido do cliente]'
       WHERE conversa_id IN (SELECT id FROM conversas WHERE cliente_id = $1)`,
      [clienteId]
    );
    await client.query(`UPDATE conversas SET bot_estado = '{}', motivo = NULL WHERE cliente_id = $1`, [clienteId]);
    await client.query(`DELETE FROM contas_clientes WHERE cliente_id = $1`, [clienteId]);
    return true;
  });
