import { FormEvent, useEffect, useState } from 'react';
import { api } from '../../services/api';
import { cpfValido, formatarCpf, mascararCpf } from '../../utils/contaCliente';
import { ContaClienteStaff } from './types';
import CampoSenha from '../../components/CampoSenha';

interface Props {
  clienteId: number;
  emailCliente: string | null;
  onAlterado: () => void;
}

const INPUT = 'w-full rounded border border-slate-300 px-3 py-2 text-sm focus:border-slate-500 focus:outline-none';
const ROTULO = 'mb-1 block text-xs font-medium text-slate-500';

// "Conta online" in the cliente's modal (gestor/recepção): the login the
// client uses on the salão's public page to book. The recepção can create
// it (recording that the client agreed to the privacy notice), change its
// e-mail/CPF, reset the password, remove it, and complete an LGPD deletion.
export default function ContaOnline({ clienteId, emailCliente, onAlterado }: Props) {
  const [dados, setDados] = useState<{ cpf: string | null; conta: ContaClienteStaff | null } | null>(null);
  const [editando, setEditando] = useState(false);
  const [email, setEmail] = useState('');
  const [cpf, setCpf] = useState('');
  const [senha, setSenha] = useState('');
  const [consentimento, setConsentimento] = useState(false);
  const [verCpf, setVerCpf] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);
  // The salão's public page slug, for the privacy-notice link.
  const [slugSalao, setSlugSalao] = useState<string | null>(null);

  const carregar = () =>
    api
      .get<{ cpf: string | null; conta: ContaClienteStaff | null }>(`/clientes/${clienteId}/conta`)
      .then((res) => setDados({ cpf: res.data?.cpf ?? null, conta: res.data?.conta ?? null }))
      .catch(() => setDados({ cpf: null, conta: null }));

  useEffect(() => {
    api
      .get<{ paginaPublica?: { slug: string | null } }>('/salao')
      .then((res) => setSlugSalao(res.data?.paginaPublica?.slug ?? null))
      .catch(() => {});
  }, []);

  useEffect(() => {
    carregar();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clienteId]);

  if (!dados) return <p className="mt-1 text-xs text-slate-400">Carregando...</p>;
  const { conta } = dados;

  const abrirEdicao = () => {
    setEmail(conta?.email ?? emailCliente ?? '');
    setCpf(dados.cpf ? formatarCpf(dados.cpf) : '');
    setSenha('');
    setConsentimento(false);
    setErro(null);
    setEditando(true);
  };

  const salvar = async (e: FormEvent) => {
    e.preventDefault();
    if (!email.trim()) return setErro('Informe o e-mail.');
    if (!cpfValido(cpf)) return setErro('Informe um CPF válido.');
    if (!conta && !senha) return setErro('Defina uma senha inicial para a conta.');
    if (!conta && !consentimento) return setErro('Confirme que o cliente concordou com o aviso de privacidade.');
    setSalvando(true);
    setErro(null);
    try {
      await api.put(`/clientes/${clienteId}/conta`, {
        email: email.trim(),
        cpf,
        ...(senha ? { senha } : {}),
        ...(conta ? {} : { consentimento: true }),
      });
      setEditando(false);
      await carregar();
      onAlterado();
    } catch (err: any) {
      setErro(err?.response?.data?.error ?? 'Não foi possível salvar a conta.');
    } finally {
      setSalvando(false);
    }
  };

  const remover = async () => {
    if (!window.confirm('Remover a conta online? O cliente não conseguirá mais entrar na página do salão. O cadastro e o histórico continuam.')) return;
    try {
      await api.delete(`/clientes/${clienteId}/conta`);
      await carregar();
      onAlterado();
    } catch (err: any) {
      setErro(err?.response?.data?.error ?? 'Não foi possível remover a conta.');
    }
  };

  const excluirDados = async () => {
    if (
      !window.confirm(
        'Excluir os dados pessoais deste cliente (LGPD)? Nome, telefone, e-mail, CPF, observações e mensagens serão apagados e a conta online removida. Agendamentos e comandas ficam, sem identificação. Isso não pode ser desfeito.'
      )
    )
      return;
    try {
      await api.post(`/clientes/${clienteId}/excluir-dados`);
      onAlterado();
    } catch (err: any) {
      setErro(err?.response?.data?.error ?? 'Não foi possível excluir os dados.');
    }
  };

  const linkAviso = slugSalao ? `/s/${slugSalao}/privacidade` : null;

  return (
    <div>
      {conta?.exclusaoSolicitadaEm && (
        <div className="mb-3 rounded border border-red-200 bg-red-50 p-3 text-xs text-red-700">
          <p className="font-semibold">
            Exclusão de dados solicitada em {new Date(conta.exclusaoSolicitadaEm).toLocaleDateString('pt-BR')}.
          </p>
          <p className="mt-1">
            A conta já está desativada. Confira se há agendamentos futuros a cancelar e conclua a exclusão.
          </p>
          <button
            type="button"
            onClick={excluirDados}
            className="mt-2 rounded bg-red-600 px-3 py-1.5 font-medium text-white hover:bg-red-700"
          >
            Concluir exclusão dos dados
          </button>
        </div>
      )}

      {editando ? (
        <form onSubmit={salvar} className="space-y-3">
          <div>
            <label className={ROTULO}>E-mail de acesso</label>
            <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} className={INPUT} />
          </div>
          <div>
            <label className={ROTULO}>CPF</label>
            <input
              value={cpf}
              onChange={(e) => setCpf(formatarCpf(e.target.value))}
              inputMode="numeric"
              placeholder="000.000.000-00"
              className={INPUT}
            />
          </div>
          <div>
            <label className={ROTULO}>{conta ? 'Nova senha (deixe vazio para manter)' : 'Senha inicial'}</label>
            <CampoSenha value={senha} onChange={(e) => setSenha(e.target.value)} autoComplete="new-password" className={INPUT} />
          </div>
          {!conta && (
            <label className="flex items-start gap-2 text-xs text-slate-600">
              <input
                type="checkbox"
                checked={consentimento}
                onChange={(e) => setConsentimento(e.target.checked)}
                className="mt-0.5 h-4 w-4 rounded border-slate-300"
              />
              <span>
                O cliente leu e concordou com o{' '}
                {linkAviso ? (
                  <a href={linkAviso} target="_blank" rel="noopener noreferrer" className="underline">
                    aviso de privacidade
                  </a>
                ) : (
                  'aviso de privacidade'
                )}{' '}
                do salão. Seu nome fica registrado como quem colheu o consentimento.
              </span>
            </label>
          )}
          {erro && <p className="text-sm text-red-600">{erro}</p>}
          <div className="flex gap-2">
            <button
              type="submit"
              disabled={salvando}
              className="rounded bg-slate-800 px-3 py-1.5 text-sm font-medium text-white hover:bg-slate-700 disabled:opacity-50"
            >
              {salvando ? 'Salvando...' : conta ? 'Salvar conta' : 'Criar conta'}
            </button>
            <button type="button" onClick={() => setEditando(false)} className="rounded px-3 py-1.5 text-sm text-slate-600 hover:bg-slate-100">
              Cancelar
            </button>
          </div>
        </form>
      ) : conta ? (
        <div className="space-y-1 text-xs text-slate-600">
          <p>
            <span className="font-medium">E-mail de acesso:</span> {conta.email}
          </p>
          <p>
            <span className="font-medium">CPF:</span> {verCpf ? formatarCpf(dados.cpf ?? '') : mascararCpf(dados.cpf)}{' '}
            <button type="button" onClick={() => setVerCpf((v) => !v)} className="ml-1 text-slate-500 underline">
              {verCpf ? 'ocultar' : 'mostrar'}
            </button>
          </p>
          <p>
            <span className="font-medium">Consentimento LGPD:</span>{' '}
            {new Date(conta.consentimentoEm).toLocaleDateString('pt-BR')} (aviso de {conta.consentimentoVersao.split('-').reverse().join('/')}),{' '}
            {conta.consentimentoRegistradoPor ? `registrado por ${conta.consentimentoRegistradoPor}` : 'aceito pelo cliente na página'}
          </p>
          {erro && <p className="text-sm text-red-600">{erro}</p>}
          <div className="flex flex-wrap gap-2 pt-2">
            <button type="button" onClick={abrirEdicao} className="rounded border border-slate-300 px-3 py-1.5 text-xs font-medium hover:bg-slate-50">
              Editar conta / redefinir senha
            </button>
            <button type="button" onClick={remover} className="rounded border border-slate-300 px-3 py-1.5 text-xs font-medium hover:bg-slate-50">
              Remover conta
            </button>
          </div>
        </div>
      ) : (
        <div className="text-xs text-slate-500">
          <p>Sem conta online. Com uma conta, o cliente agenda pela página do salão.</p>
          {erro && <p className="text-sm text-red-600">{erro}</p>}
          <button
            type="button"
            onClick={abrirEdicao}
            className="mt-2 rounded border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            Criar conta online
          </button>
        </div>
      )}

      {!conta?.exclusaoSolicitadaEm && !editando && (
        <button type="button" onClick={excluirDados} className="mt-3 text-xs text-red-600 underline">
          Excluir dados pessoais (LGPD)
        </button>
      )}
    </div>
  );
}
