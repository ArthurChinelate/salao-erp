import { FormEvent, ReactNode, useEffect, useRef, useState } from 'react';
import { api } from '../../services/api';
import { formatTelefone } from '../../utils/format';
import { comTokenCliente, cpfValido, formatarCpf, mascararCpf, mascararTelefone } from '../../utils/contaCliente';
import { formatarDiaLongo } from './AgendamentoOnline';
import CampoSenha from '../../components/CampoSenha';

export interface Conta {
  nome: string;
  email: string;
  telefone: string;
  cpf: string;
  consentimentoEm: string;
  consentimentoVersao: string;
}

export interface Sessao {
  token: string;
  conta: Conta;
}

interface AgendamentoDaConta {
  id: number;
  inicio: string;
  servico: string;
  profissional: string;
}

const SERIF = { fontFamily: 'var(--pp-fonte-titulo)' };
const INFO = { fontFamily: 'var(--pp-fonte-info)' };
const ROTULO = 'text-[11px] uppercase tracking-[0.3em] text-pp-suave';
const BOTAO =
  'w-full bg-pp-tinta py-4 text-[11px] font-medium uppercase tracking-[0.3em] text-pp-fundo transition-colors hover:bg-pp-tinta-hover disabled:opacity-50';
const BOTAO_SECUNDARIO =
  'w-full border border-pp-tinta py-4 text-[11px] uppercase tracking-[0.3em] transition-colors hover:bg-pp-tinta hover:text-pp-fundo';
const CAMPO = 'mt-2 w-full border-b border-pp-tinta bg-transparent py-2 text-lg outline-none placeholder:text-pp-divisor';

const erroDe = (err: any, padrao: string) => err?.response?.data?.error ?? padrao;

export const linkPrivacidade = (slug: string) => `/s/${encodeURIComponent(slug)}/privacidade`;

export function Aviso({ children }: { children: ReactNode }) {
  return (
    <p role="alert" className="mt-4 border-l-2 border-pp-tinta bg-pp-fundo-alt px-4 py-3 text-sm">
      {children}
    </p>
  );
}

function Campo({ rotulo, children }: { rotulo: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className={ROTULO}>{rotulo}</span>
      {children}
    </label>
  );
}

// Nome, e-mail, celular and CPF: the fields an account needs (LGPD's
// data minimization — nothing else is asked).
function CamposDados({
  dados,
  onChange,
}: {
  dados: { nome: string; email: string; telefone: string; cpf: string };
  onChange: (campo: 'nome' | 'email' | 'telefone' | 'cpf', valor: string) => void;
}) {
  return (
    <>
      <Campo rotulo="Nome completo">
        <input
          required
          minLength={2}
          maxLength={100}
          autoComplete="name"
          value={dados.nome}
          onChange={(e) => onChange('nome', e.target.value)}
          className={CAMPO}
        />
      </Campo>
      <Campo rotulo="E-mail">
        <input
          required
          type="email"
          autoComplete="email"
          value={dados.email}
          onChange={(e) => onChange('email', e.target.value)}
          className={CAMPO}
        />
      </Campo>
      <Campo rotulo="Celular (WhatsApp)">
        <input
          required
          type="tel"
          inputMode="tel"
          autoComplete="tel-national"
          placeholder="(11) 91234-5678"
          pattern="\(\d{2}\) \d{4,5}-\d{4}"
          title="Informe o telefone com DDD"
          value={dados.telefone}
          onChange={(e) => onChange('telefone', mascararTelefone(e.target.value))}
          className={CAMPO}
        />
      </Campo>
      <Campo rotulo="CPF">
        <input
          required
          inputMode="numeric"
          placeholder="000.000.000-00"
          value={dados.cpf}
          onChange={(e) => onChange('cpf', formatarCpf(e.target.value))}
          className={CAMPO}
        />
      </Campo>
    </>
  );
}

// "Entrar" / "Criar conta" — used on its own (Minha conta) and inside the
// online booking, which requires an account.
export function AcessoConta({
  slug,
  nomeSalao,
  modoInicial = 'entrar',
  onEntrou,
}: {
  slug: string;
  nomeSalao: string;
  modoInicial?: 'entrar' | 'cadastrar';
  onEntrou: (sessao: Sessao) => void;
}) {
  const [modo, setModo] = useState(modoInicial);
  const [dados, setDados] = useState({ nome: '', email: '', telefone: '', cpf: '' });
  const [senha, setSenha] = useState('');
  const [consentimento, setConsentimento] = useState(false);
  const [aviso, setAviso] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const base = `/public/saloes/${encodeURIComponent(slug)}/conta`;

  const enviar = async (e: FormEvent) => {
    e.preventDefault();
    setAviso(null);
    if (modo === 'cadastrar') {
      if (!cpfValido(dados.cpf)) return setAviso('Confira o CPF: ele não parece válido.');
      if (!consentimento) return setAviso('Para criar a conta, é preciso concordar com o aviso de privacidade.');
    }
    setEnviando(true);
    try {
      const res =
        modo === 'cadastrar'
          ? await api.post<Sessao>(base, { ...dados, senha, consentimento })
          : await api.post<Sessao>(`${base}/login`, { email: dados.email, senha });
      onEntrou({ token: res.data.token, conta: res.data.conta });
    } catch (err) {
      setAviso(erroDe(err, 'Não foi possível continuar agora. Tente de novo em instantes.'));
    } finally {
      setEnviando(false);
    }
  };

  const trocar = (novo: 'entrar' | 'cadastrar') => {
    setModo(novo);
    setAviso(null);
  };

  return (
    <div>
      <div className="mt-6 grid grid-cols-2 border border-pp-borda" role="tablist">
        {(['entrar', 'cadastrar'] as const).map((m) => (
          <button
            key={m}
            type="button"
            role="tab"
            aria-selected={modo === m}
            onClick={() => trocar(m)}
            className={`py-3 text-[11px] uppercase tracking-[0.25em] transition-colors ${
              modo === m ? 'bg-pp-tinta text-pp-fundo' : 'hover:bg-pp-fundo-alt'
            }`}
          >
            {m === 'entrar' ? 'Entrar' : 'Criar conta'}
          </button>
        ))}
      </div>

      {aviso && <Aviso>{aviso}</Aviso>}

      <form onSubmit={enviar} className="mt-6 space-y-6">
        {modo === 'cadastrar' ? (
          <CamposDados dados={dados} onChange={(campo, valor) => setDados((d) => ({ ...d, [campo]: valor }))} />
        ) : (
          <Campo rotulo="E-mail">
            <input
              required
              type="email"
              autoComplete="email"
              value={dados.email}
              onChange={(e) => setDados((d) => ({ ...d, email: e.target.value }))}
              className={CAMPO}
            />
          </Campo>
        )}
        <Campo rotulo="Senha">
          <CampoSenha
            required
            minLength={modo === 'cadastrar' ? 6 : undefined}
            autoComplete={modo === 'cadastrar' ? 'new-password' : 'current-password'}
            value={senha}
            onChange={(e) => setSenha(e.target.value)}
            className={CAMPO}
          />
        </Campo>

        {modo === 'cadastrar' && (
          <label className="flex items-start gap-3 text-sm font-light">
            <input
              type="checkbox"
              checked={consentimento}
              onChange={(e) => setConsentimento(e.target.checked)}
              className="mt-1 h-4 w-4 shrink-0 accent-current"
            />
            <span>
              Li e concordo com o{' '}
              <a href={linkPrivacidade(slug)} target="_blank" rel="noopener noreferrer" className="underline">
                aviso de privacidade
              </a>{' '}
              e autorizo o {nomeSalao} a usar meus dados para gerenciar meus agendamentos.
            </span>
          </label>
        )}

        <button type="submit" className={BOTAO} disabled={enviando}>
          {enviando ? 'Aguarde...' : modo === 'cadastrar' ? 'Criar conta' : 'Entrar'}
        </button>
        {modo === 'entrar' && (
          <p className="text-xs font-light text-pp-suave">
            Esqueceu a senha? Fale com o salão para redefini-la.
          </p>
        )}
      </form>
    </div>
  );
}

// "Minha conta": the client sees and corrects their own data, sees their
// upcoming horários, logs out, or asks for the account to be deleted.
function MinhaConta({
  slug,
  sessao,
  onSessao,
  onSair,
}: {
  slug: string;
  sessao: Sessao;
  onSessao: (sessao: Sessao | null) => void;
  onSair: () => void;
}) {
  const base = `/public/saloes/${encodeURIComponent(slug)}/conta`;
  const [agendamentos, setAgendamentos] = useState<AgendamentoDaConta[] | null>(null);
  const [verCpf, setVerCpf] = useState(false);
  const [modo, setModo] = useState<'ver' | 'editar' | 'excluir' | 'excluida'>('ver');
  const [dados, setDados] = useState({ nome: '', email: '', telefone: '', cpf: '' });
  const [senhaAtual, setSenhaAtual] = useState('');
  const [novaSenha, setNovaSenha] = useState('');
  const [aviso, setAviso] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const { conta } = sessao;

  useEffect(() => {
    api
      .get<Conta & { proximosAgendamentos: AgendamentoDaConta[] }>(base, comTokenCliente(sessao.token))
      .then((res) => setAgendamentos(res.data.proximosAgendamentos))
      .catch((err) => {
        if (err?.response?.status === 401) onSessao(null);
        else setAgendamentos([]);
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [base, sessao.token]);

  const editar = () => {
    setDados({
      nome: conta.nome,
      email: conta.email,
      telefone: mascararTelefone(conta.telefone),
      cpf: formatarCpf(conta.cpf),
    });
    setSenhaAtual('');
    setNovaSenha('');
    setAviso(null);
    setModo('editar');
  };

  const salvar = async (e: FormEvent) => {
    e.preventDefault();
    if (!cpfValido(dados.cpf)) return setAviso('Confira o CPF: ele não parece válido.');
    setEnviando(true);
    setAviso(null);
    try {
      const res = await api.put<Conta>(
        base,
        { ...dados, ...(senhaAtual ? { senhaAtual } : {}), ...(novaSenha ? { novaSenha } : {}) },
        comTokenCliente(sessao.token)
      );
      onSessao({ token: sessao.token, conta: res.data });
      setModo('ver');
    } catch (err) {
      setAviso(erroDe(err, 'Não foi possível salvar agora.'));
    } finally {
      setEnviando(false);
    }
  };

  const excluir = async (e: FormEvent) => {
    e.preventDefault();
    setEnviando(true);
    setAviso(null);
    try {
      await api.post(`${base}/exclusao`, { senha: senhaAtual }, comTokenCliente(sessao.token));
      setModo('excluida');
    } catch (err) {
      setAviso(erroDe(err, 'Não foi possível enviar o pedido agora.'));
    } finally {
      setEnviando(false);
    }
  };

  if (modo === 'excluida') {
    return (
      <div className="mt-6 space-y-6 text-sm font-light">
        <p>
          Recebemos seu pedido. Sua conta já foi desativada e o salão vai concluir a exclusão dos seus dados pessoais.
          Registros financeiros dos atendimentos ficam guardados sem nada que identifique você.
        </p>
        <button type="button" className={BOTAO} onClick={() => onSessao(null)}>
          Voltar para a página
        </button>
      </div>
    );
  }

  if (modo === 'editar') {
    return (
      <form onSubmit={salvar} className="mt-6 space-y-6">
        {aviso && <Aviso>{aviso}</Aviso>}
        <CamposDados dados={dados} onChange={(campo, valor) => setDados((d) => ({ ...d, [campo]: valor }))} />
        <Campo rotulo="Nova senha (opcional)">
          <CampoSenha
            minLength={6}
            autoComplete="new-password"
            value={novaSenha}
            onChange={(e) => setNovaSenha(e.target.value)}
            className={CAMPO}
          />
        </Campo>
        {(novaSenha || dados.email.trim().toLowerCase() !== conta.email) && (
          <Campo rotulo="Senha atual">
            <CampoSenha
              required
              autoComplete="current-password"
              value={senhaAtual}
              onChange={(e) => setSenhaAtual(e.target.value)}
              className={CAMPO}
            />
          </Campo>
        )}
        <button type="submit" className={BOTAO} disabled={enviando}>
          {enviando ? 'Salvando...' : 'Salvar'}
        </button>
        <button type="button" className={BOTAO_SECUNDARIO} onClick={() => setModo('ver')}>
          Cancelar
        </button>
      </form>
    );
  }

  if (modo === 'excluir') {
    return (
      <form onSubmit={excluir} className="mt-6 space-y-6">
        {aviso && <Aviso>{aviso}</Aviso>}
        <p className="text-sm font-light">
          Sua conta será desativada na hora e o salão vai apagar seus dados pessoais (nome, e-mail, telefone e CPF).
          Horários já marcados não são cancelados automaticamente: se for o caso, fale com o salão.
        </p>
        <Campo rotulo="Confirme com sua senha">
          <CampoSenha
            required
            autoComplete="current-password"
            value={senhaAtual}
            onChange={(e) => setSenhaAtual(e.target.value)}
            className={CAMPO}
          />
        </Campo>
        <button type="submit" className={BOTAO} disabled={enviando}>
          {enviando ? 'Enviando...' : 'Excluir minha conta'}
        </button>
        <button type="button" className={BOTAO_SECUNDARIO} onClick={() => setModo('ver')}>
          Cancelar
        </button>
      </form>
    );
  }

  return (
    <div className="mt-6 space-y-8">
      <dl className="divide-y divide-pp-borda border-y border-pp-borda text-sm">
        {[
          ['Nome', conta.nome],
          ['E-mail', conta.email],
          ['Celular', formatTelefone(conta.telefone)],
        ].map(([rotulo, valor]) => (
          <div key={rotulo} className="flex items-baseline justify-between gap-4 py-3">
            <dt className={ROTULO}>{rotulo}</dt>
            <dd className="text-right">{valor}</dd>
          </div>
        ))}
        <div className="flex items-baseline justify-between gap-4 py-3">
          <dt className={ROTULO}>CPF</dt>
          <dd className="text-right">
            {verCpf ? formatarCpf(conta.cpf) : mascararCpf(conta.cpf)}{' '}
            <button type="button" onClick={() => setVerCpf((v) => !v)} className="ml-2 text-xs underline">
              {verCpf ? 'Ocultar' : 'Mostrar'}
            </button>
          </dd>
        </div>
      </dl>

      <div>
        <p className={ROTULO}>Próximos horários</p>
        {agendamentos === null ? (
          <p className="mt-3 text-sm font-light text-pp-suave">Carregando...</p>
        ) : agendamentos.length === 0 ? (
          <p className="mt-3 text-sm font-light text-pp-suave">Nenhum horário marcado.</p>
        ) : (
          <ul className="mt-3 space-y-3">
            {agendamentos.map((a) => {
              const inicio = new Date(a.inicio);
              const data = `${inicio.getFullYear()}-${String(inicio.getMonth() + 1).padStart(2, '0')}-${String(inicio.getDate()).padStart(2, '0')}`;
              const hora = `${String(inicio.getHours()).padStart(2, '0')}:${String(inicio.getMinutes()).padStart(2, '0')}`;
              return (
                <li key={a.id} className="border-l-2 border-pp-detalhe pl-4">
                  <p className="text-lg" style={INFO}>
                    {a.servico}
                  </p>
                  <p className="text-sm font-light">
                    {formatarDiaLongo(data)} às {hora} · com {a.profissional}
                  </p>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <div className="space-y-3">
        <button type="button" className={BOTAO_SECUNDARIO} onClick={editar}>
          Editar meus dados
        </button>
        <button type="button" className={BOTAO} onClick={onSair}>
          Sair
        </button>
      </div>

      <div className="border-t border-pp-borda pt-6 text-xs font-light text-pp-suave">
        <p>
          Você concordou com o{' '}
          <a href={linkPrivacidade(slug)} target="_blank" rel="noopener noreferrer" className="underline">
            aviso de privacidade
          </a>{' '}
          em {new Date(conta.consentimentoEm).toLocaleDateString('pt-BR')}.
        </p>
        <button
          type="button"
          onClick={() => {
            setSenhaAtual('');
            setAviso(null);
            setModo('excluir');
          }}
          className="mt-3 underline"
        >
          Excluir minha conta e meus dados
        </button>
      </div>
    </div>
  );
}

// Side panel (full screen on mobile) with either the login/sign-up or the
// logged-in client's own account.
export default function PainelConta({
  slug,
  nomeSalao,
  sessao,
  modoInicial = 'entrar',
  onSessao,
  onFechar,
}: {
  slug: string;
  nomeSalao: string;
  sessao: Sessao | null;
  // Which tab a logged-out client lands on ("Entrar" or "Criar conta").
  modoInicial?: 'entrar' | 'cadastrar';
  onSessao: (sessao: Sessao | null) => void;
  onFechar: () => void;
}) {
  const painel = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const aoTeclar = (e: KeyboardEvent) => e.key === 'Escape' && onFechar();
    document.addEventListener('keydown', aoTeclar);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', aoTeclar);
      document.body.style.overflow = overflow;
    };
  }, [onFechar]);

  return (
    <div className="fixed inset-0 z-40 flex justify-end">
      <button type="button" aria-label="Fechar minha conta" className="absolute inset-0 bg-pp-tinta/60" onClick={onFechar} />
      <div
        ref={painel}
        role="dialog"
        aria-modal="true"
        aria-labelledby="conta-cliente-titulo"
        className="rolagem relative flex h-full w-full flex-col overflow-y-auto overscroll-contain bg-pp-fundo text-pp-tinta shadow-2xl md:max-w-md"
      >
        <div className="sticky top-0 z-10 flex items-center justify-between border-b border-pp-borda bg-pp-fundo px-6 py-4">
          <span className={ROTULO}>{nomeSalao}</span>
          <button type="button" onClick={onFechar} aria-label="Fechar" className="text-2xl leading-none text-pp-suave hover:text-pp-tinta">
            ×
          </button>
        </div>
        <div className="flex-1 px-6 pb-10 pt-8">
          <h2 id="conta-cliente-titulo" className="text-3xl font-normal leading-tight" style={SERIF}>
            {sessao ? `Olá, ${sessao.conta.nome.split(' ')[0]}` : 'Sua conta de cliente'}
          </h2>
          {sessao ? (
            <MinhaConta
              slug={slug}
              sessao={sessao}
              onSessao={(nova) => {
                onSessao(nova);
                if (!nova) onFechar();
              }}
              onSair={() => {
                onSessao(null);
                onFechar();
              }}
            />
          ) : (
            <>
              <p className="mt-3 text-sm font-light text-pp-suave">
                Sua conta no {nomeSalao} para agendar online e acompanhar seus horários.
              </p>
              <AcessoConta key={modoInicial} slug={slug} nomeSalao={nomeSalao} modoInicial={modoInicial} onEntrou={onSessao} />
            </>
          )}
        </div>
      </div>
    </div>
  );
}
