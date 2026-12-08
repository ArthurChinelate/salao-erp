import { useEffect, useState } from 'react';
import { api } from '../../services/api';
import { formatBRL, formatEsperaDesde } from '../../utils/format';
import { PagamentoPendente } from './types';

interface Props {
  onClose: () => void;
  onValidado: () => void;
}

export default function PixValidacaoModal({ onClose, onValidado }: Props) {
  const [pagamentos, setPagamentos] = useState<PagamentoPendente[] | null>(null);
  const [validandoId, setValidandoId] = useState<number | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  const carregar = () => {
    api
      .get<PagamentoPendente[]>('/pagamentos', { params: { status: 'aguardando_validacao' } })
      .then((res) => setPagamentos(res.data));
  };

  useEffect(carregar, []);

  const validar = async (id: number) => {
    setValidandoId(id);
    setErro(null);
    try {
      await api.put(`/pagamentos/${id}/validar`);
      carregar();
      onValidado();
    } catch {
      setErro('Não foi possível validar este pagamento.');
    } finally {
      setValidandoId(null);
    }
  };

  return (
    <div className="fixed inset-0 z-30 !mt-0 flex items-center justify-center bg-black/30 p-4">
      <div className="modal-caixa rolagem w-full max-w-lg overflow-y-auto rounded-lg bg-white p-6 shadow-xl">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold text-slate-800">PIX para validar</h2>
          <button onClick={onClose} className="text-slate-400 hover:text-slate-700">
            ✕
          </button>
        </div>
        <p className="mt-1 text-xs text-slate-500">
          Confira o extrato bancário do salão antes de dar o check — nenhum gateway é consultado aqui.
        </p>

        {erro && <p className="mt-3 text-sm text-red-600">{erro}</p>}

        <div className="rolagem mt-4 max-h-96 space-y-2 overflow-y-auto">
          {pagamentos === null && <p className="text-sm text-slate-400">Carregando...</p>}
          {pagamentos?.length === 0 && <p className="text-sm text-slate-500">Nenhum PIX aguardando validação.</p>}
          {pagamentos?.map((p) => (
            <div key={p.id} className="flex items-center justify-between rounded border border-slate-200 p-3 text-sm">
              <div>
                <p className="font-medium text-slate-800">
                  {p.cliente.nome} <span className="font-normal text-slate-400">· {p.tipo === 'sinal' ? 'sinal' : 'fechamento'}</span>
                </p>
                <p className="text-xs text-slate-500">
                  {formatBRL(Number(p.valor))} · {formatEsperaDesde(p.registradoEm)}
                </p>
              </div>
              <button
                onClick={() => validar(p.id)}
                disabled={validandoId === p.id}
                className="rounded bg-slate-800 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-700 disabled:opacity-50"
              >
                {validandoId === p.id ? 'Validando...' : 'Validar'}
              </button>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
