// Client accounts on the public salão page (/s/:slug): the client's token
// is kept per salão, apart from the staff login's 'salao_token', and sent
// explicitly on the calls that need it.

const chave = (slug: string) => `cliente_token:${slug}`;

export function lerTokenCliente(slug: string): string | null {
  try {
    return localStorage.getItem(chave(slug));
  } catch {
    return null;
  }
}

export function salvarTokenCliente(slug: string, token: string | null) {
  try {
    if (token) localStorage.setItem(chave(slug), token);
    else localStorage.removeItem(chave(slug));
  } catch {
    // Private mode etc.: the client just logs in again next time.
  }
}

export const comTokenCliente = (token: string) => ({ headers: { Authorization: `Bearer ${token}` } });

// "123.456.789-09" as it's typed.
export function formatarCpf(valor: string): string {
  const d = valor.replace(/\D/g, '').slice(0, 11);
  if (d.length <= 3) return d;
  if (d.length <= 6) return `${d.slice(0, 3)}.${d.slice(3)}`;
  if (d.length <= 9) return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6)}`;
  return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}`;
}

// "***.456.789-**" — how a CPF shows on screen unless the person asks to see it.
export function mascararCpf(cpf: string | null): string {
  if (!cpf) return '';
  const d = cpf.replace(/\D/g, '');
  return `***.${d.slice(3, 6)}.${d.slice(6, 9)}-**`;
}

// Same check-digit rule as the backend (contas/contaCliente.ts), so a typo
// is caught before submitting.
export function cpfValido(valor: string): boolean {
  const cpf = valor.replace(/\D/g, '');
  if (!/^\d{11}$/.test(cpf) || /^(\d)\1{10}$/.test(cpf)) return false;
  const digito = (base: string) => {
    const soma = [...base].reduce((acc, d, i) => acc + Number(d) * (base.length + 1 - i), 0);
    const resto = (soma * 10) % 11;
    return resto === 10 ? 0 : resto;
  };
  return digito(cpf.slice(0, 9)) === Number(cpf[9]) && digito(cpf.slice(0, 10)) === Number(cpf[10]);
}

// "(11) 91234-5678" as the client types; the backend only keeps digits.
export function mascararTelefone(valor: string): string {
  const d = valor.replace(/\D/g, '').slice(0, 11);
  if (d.length <= 2) return d.length ? `(${d}` : '';
  if (d.length <= 6) return `(${d.slice(0, 2)}) ${d.slice(2)}`;
  if (d.length <= 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
  return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
}
