import { FormEvent, useState } from 'react';
import { api } from '../../services/api';
import { formatQuantidade } from '../../utils/format';
import { Produto } from './types';

export type TipoManual = 'entrada' | 'saida' | 'ajuste';

const TEXTOS: Record<TipoManual, { titulo: string; rotulo: string; dica: string; botao: string }> = {
  entrada: {
    titulo: 'Registrar entrada',
    rotulo: 'Quantidade recebida',
    dica: 'Compra ou recebimento de mercadoria.',
    botao: 'Registrar entrada',
  },
  saida: {
    titulo: 'Registrar saída',
    rotulo: 'Quantidade retirada',
    dica: 'Perda, quebra, vencimento ou uso interno fora de um atendimento.',
    botao: 'Registrar saída',
  },
  ajuste: {
    titulo: 'Ajustar pela contagem',
    rotulo: 'Quantidade contada',
    dica: 'Informe quanto há na prateleira; o sistema registra a diferença.',
    botao: 'Salvar contagem',
  },
};

interface Props {
  produto: Produto;
  tipo: TipoManual;
  onClose: () => void;
  onSalvo: () => void;
}

export default function MovimentacaoModal({ produto, tipo, onClose, onSalvo }: Props) {
  const [quantidade, setQuantidade] = useState('');
  const [observacao, setObservacao] = useState('');
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  const textos = TEXTOS[tipo];
  const saldo = Number(produto.quantidade_atual);
  const qtd = Number(quantidade);
  const preenchido = quantidade.trim() !== '' && Number.isFinite(qtd);
  const novoSaldo = !preenchido ? null : tipo === 'entrada' ? saldo + qtd : tipo === 'saida' ? saldo - qtd : qtd;

  const salvar = async (e: FormEvent) => {
    e.preventDefault();
    if (!preenchido || (tipo === 'ajuste' ? qtd < 0 : qtd <= 0)) {
      setErro(tipo === 'ajuste' ? 'Informe a quantidade contada.' : 'Informe uma quantidade maior que zero.');
      return;
    }
    if (tipo === 'saida' && qtd > saldo) {
      setErro(`A saída não pode ser maior que o saldo atual (${formatQuantidade(saldo)} ${produto.unidade}).`);
      return;
    }
    setSalvando(true);
    setErro(null);
    try {
      await api.post(`/estoque/${produto.id}/movimentacoes`, {
        tipo,
        quantidade: qtd,
        observacao: observacao.trim() || undefined,
      });
      onSalvo();
      onClose();
    } catch (err: any) {
      setErro(err?.response?.data?.error ?? 'Não foi possível registrar a movimentação.');
    } finally {
      setSalvando(false);
    }
  };

  return (
    <div className="fixed inset-0 z-30 !mt-0 flex items-center justify-center bg-black/30 p-4">
      <div className="modal-caixa rolagem w-full max-w-md overflow-y-auto rounded-lg bg-white p-6 shadow-xl">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold text-slate-800">{textos.titulo}</h2>
            <p className="text-sm text-slate-500">
              {produto.nome} · saldo atual {formatQuantidade(saldo)} {produto.unidade}
            </p>
          </div>
          <button onClick={onClose} className="text-slate-400 hover:text-slate-700">
            ✕
          </button>
        </div>

        <form onSubmit={salvar} className="mt-4 space-y-3">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-500" htmlFor="movQuantidade">
              {textos.rotulo} ({produto.unidade})
            </label>
            <input
              id="movQuantidade"
              type="number"
              min={0}
              step="0.01"
              autoFocus
              value={quantidade}
              onChange={(e) => setQuantidade(e.target.value)}
              className="w-full rounded border border-slate-300 px-3 py-2 text-sm focus:border-slate-500 focus:outline-none"
            />
            <p className="mt-1 text-xs text-slate-400">{textos.dica}</p>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-500" htmlFor="movObservacao">
              Observação (opcional)
            </label>
            <input
              id="movObservacao"
              value={observacao}
              onChange={(e) => setObservacao(e.target.value)}
              placeholder={tipo === 'entrada' ? 'Ex: Compra — NF 1234' : tipo === 'saida' ? 'Ex: Frasco quebrado' : 'Ex: Contagem mensal'}
              className="w-full rounded border border-slate-300 px-3 py-2 text-sm focus:border-slate-500 focus:outline-none"
            />
          </div>

          {novoSaldo !== null && (
            <p className={`text-sm ${novoSaldo < 0 ? 'text-red-600' : 'text-slate-600'}`}>
              Novo saldo: <span className="font-medium">{formatQuantidade(novoSaldo)} {produto.unidade}</span>
            </p>
          )}

          {erro && <p className="text-sm text-red-600">{erro}</p>}

          <button
            type="submit"
            disabled={salvando}
            className="w-full rounded bg-slate-800 py-2.5 text-sm font-medium text-white hover:bg-slate-700 disabled:opacity-50"
          >
            {salvando ? 'Salvando...' : textos.botao}
          </button>
        </form>
      </div>
    </div>
  );
}
