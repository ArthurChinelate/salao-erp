import { FormEvent, useState } from 'react';
import { api } from '../services/api';
import CampoSenha from './CampoSenha';

interface Props {
  onClose: () => void;
}

const SENHA_MINIMA = 6;

export default function AlterarSenhaModal({ onClose }: Props) {
  const [senhaAtual, setSenhaAtual] = useState('');
  const [novaSenha, setNovaSenha] = useState('');
  const [confirmacao, setConfirmacao] = useState('');
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [concluido, setConcluido] = useState(false);

  const salvar = async (e: FormEvent) => {
    e.preventDefault();
    if (novaSenha.length < SENHA_MINIMA) {
      setErro(`A nova senha deve ter pelo menos ${SENHA_MINIMA} caracteres.`);
      return;
    }
    if (novaSenha !== confirmacao) {
      setErro('A confirmação não confere com a nova senha.');
      return;
    }
    setSalvando(true);
    setErro(null);
    try {
      await api.put('/auth/senha', { senhaAtual, novaSenha });
      setConcluido(true);
    } catch (err: any) {
      setErro(err?.response?.data?.error ?? 'Não foi possível alterar a senha.');
    } finally {
      setSalvando(false);
    }
  };

  const inputClass =
    'w-full rounded border border-slate-300 px-3 py-2 text-sm text-slate-800 focus:border-slate-500 focus:outline-none';

  return (
    <div className="fixed inset-0 z-30 !mt-0 flex items-center justify-center bg-black/30 p-4">
      <div className="modal-caixa rolagem w-full max-w-md overflow-y-auto rounded-lg bg-white p-6 shadow-xl">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold text-slate-800">Alterar minha senha</h2>
          <button onClick={onClose} className="text-slate-400 hover:text-slate-700">
            ✕
          </button>
        </div>

        {concluido ? (
          <>
            <p className="mt-3 text-sm text-slate-600">Senha alterada. Use a nova senha no próximo login.</p>
            <button
              onClick={onClose}
              className="mt-4 w-full rounded bg-slate-800 py-2.5 text-sm font-medium text-white hover:bg-slate-700"
            >
              Concluído
            </button>
          </>
        ) : (
          <form onSubmit={salvar} className="mt-4 space-y-3">
            <div>
              <label htmlFor="senha-atual" className="mb-1 block text-xs font-medium text-slate-500">
                Senha atual
              </label>
              <CampoSenha
                id="senha-atual"
                autoComplete="current-password"
                value={senhaAtual}
                onChange={(e) => setSenhaAtual(e.target.value)}
                className={inputClass}
              />
            </div>
            <div>
              <label htmlFor="nova-senha" className="mb-1 block text-xs font-medium text-slate-500">
                Nova senha
              </label>
              <CampoSenha
                id="nova-senha"
                autoComplete="new-password"
                value={novaSenha}
                onChange={(e) => setNovaSenha(e.target.value)}
                className={inputClass}
              />
            </div>
            <div>
              <label htmlFor="confirmar-senha" className="mb-1 block text-xs font-medium text-slate-500">
                Confirmar nova senha
              </label>
              <CampoSenha
                id="confirmar-senha"
                autoComplete="new-password"
                value={confirmacao}
                onChange={(e) => setConfirmacao(e.target.value)}
                className={inputClass}
              />
            </div>

            {erro && <p className="text-sm text-red-600">{erro}</p>}

            <button
              type="submit"
              disabled={salvando || !senhaAtual}
              className="w-full rounded bg-slate-800 py-2.5 text-sm font-medium text-white hover:bg-slate-700 disabled:opacity-50"
            >
              {salvando ? 'Salvando...' : 'Alterar senha'}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
