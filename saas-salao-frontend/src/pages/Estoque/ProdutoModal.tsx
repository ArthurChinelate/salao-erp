import { FormEvent, useState } from 'react';
import { api } from '../../services/api';
import { Produto } from './types';
import { formatQuantidade } from '../../utils/format';

interface Props {
  produto: Produto | null; // null = create mode
  onClose: () => void;
  onSalvo: () => void;
}

export default function ProdutoModal({ produto, onClose, onSalvo }: Props) {
  const modoEdicao = produto !== null;

  const [nome, setNome] = useState(produto?.nome ?? '');
  const [unidade, setUnidade] = useState(produto?.unidade ?? 'un');
  const [quantidadeAtual, setQuantidadeAtual] = useState(produto?.quantidade_atual ?? '0');
  const [quantidadeMinima, setQuantidadeMinima] = useState(produto?.quantidade_minima ?? '0');
  const [ativo, setAtivo] = useState(produto?.ativo ?? true);

  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  const salvar = async (e: FormEvent) => {
    e.preventDefault();
    if (!nome.trim()) {
      setErro('Nome é obrigatório.');
      return;
    }
    setSalvando(true);
    setErro(null);
    try {
      const payload = {
        nome: nome.trim(),
        unidade: unidade.trim() || 'un',
        quantidadeMinima: Number(quantidadeMinima),
        // Saldo only changes through movimentações once the produto exists,
        // so every change shows up in the history.
        ...(modoEdicao ? { ativo } : { quantidadeAtual: Number(quantidadeAtual) }),
      };
      if (modoEdicao) {
        await api.put(`/estoque/${produto.id}`, payload);
      } else {
        await api.post('/estoque', payload);
      }
      onSalvo();
      onClose();
    } catch (err: any) {
      setErro(err?.response?.data?.error ?? 'Não foi possível salvar o produto.');
    } finally {
      setSalvando(false);
    }
  };

  return (
    <div className="fixed inset-0 z-30 !mt-0 flex items-center justify-center bg-black/30 p-4">
      <div className="modal-caixa rolagem w-full max-w-md overflow-y-auto rounded-lg bg-white p-6 shadow-xl">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold text-slate-800">{modoEdicao ? nome : 'Novo produto'}</h2>
          <button onClick={onClose} className="text-slate-400 hover:text-slate-700">
            ✕
          </button>
        </div>

        <form onSubmit={salvar} className="mt-4 space-y-3">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-500" htmlFor="produtoNome">
              Nome
            </label>
            <input
              id="produtoNome"
              value={nome}
              onChange={(e) => setNome(e.target.value)}
              className="w-full rounded border border-slate-300 px-3 py-2 text-sm focus:border-slate-500 focus:outline-none"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-500" htmlFor="produtoUnidade">
              Unidade
            </label>
            <input
              id="produtoUnidade"
              value={unidade}
              onChange={(e) => setUnidade(e.target.value)}
              placeholder="un, ml, g..."
              className="w-full rounded border border-slate-300 px-3 py-2 text-sm focus:border-slate-500 focus:outline-none"
            />
          </div>
          <div className="flex gap-3">
            {!modoEdicao && (
              <div className="flex-1">
                <label className="mb-1 block text-xs font-medium text-slate-500" htmlFor="produtoQuantidadeAtual">
                  Quantidade inicial
                </label>
                <input
                  id="produtoQuantidadeAtual"
                  type="number"
                  min={0}
                  step="0.01"
                  value={quantidadeAtual}
                  onChange={(e) => setQuantidadeAtual(e.target.value)}
                  className="w-full rounded border border-slate-300 px-3 py-2 text-sm focus:border-slate-500 focus:outline-none"
                />
              </div>
            )}
            <div className="flex-1">
              <label className="mb-1 block text-xs font-medium text-slate-500" htmlFor="produtoQuantidadeMinima">
                Estoque mínimo
              </label>
              <input
                id="produtoQuantidadeMinima"
                type="number"
                min={0}
                step="0.01"
                value={quantidadeMinima}
                onChange={(e) => setQuantidadeMinima(e.target.value)}
                className="w-full rounded border border-slate-300 px-3 py-2 text-sm focus:border-slate-500 focus:outline-none"
              />
            </div>
          </div>
          {modoEdicao && (
            <p className="text-xs text-slate-500">
              Saldo atual: {formatQuantidade(produto.quantidade_atual)} {produto.unidade}. Para mudar o saldo, use
              Entrada, Saída ou Ajustar na lista de produtos.
            </p>
          )}

          {modoEdicao && (
            <label className="flex items-center gap-2 text-sm text-slate-600">
              <input
                type="checkbox"
                checked={ativo}
                onChange={(e) => setAtivo(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300"
              />
              Produto ativo (desmarcar remove das opções de vínculo com serviços)
            </label>
          )}

          {erro && <p className="text-sm text-red-600">{erro}</p>}

          <button
            type="submit"
            disabled={salvando}
            className="w-full rounded bg-slate-800 py-2.5 text-sm font-medium text-white hover:bg-slate-700 disabled:opacity-50"
          >
            {salvando ? 'Salvando...' : modoEdicao ? 'Salvar' : 'Cadastrar'}
          </button>
        </form>
      </div>
    </div>
  );
}
