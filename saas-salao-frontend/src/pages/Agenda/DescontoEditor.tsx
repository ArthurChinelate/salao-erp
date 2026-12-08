import { useEffect, useState } from 'react';
import { formatQuantidade } from '../../utils/format';
import { DescontoComanda } from './types';

type TipoDesconto = DescontoComanda['tipo'];

interface Props {
  // The desconto already saved, if any (pre-fills the form).
  atual: DescontoComanda | null;
  // Appended to the input's label, e.g. " em Corte", so several editors on
  // one screen stay distinguishable.
  sufixoRotulo?: string;
  salvando: boolean;
  onSalvar: (tipo: TipoDesconto, valor: number) => void;
  onRemover: () => void;
  onErro: (mensagem: string) => void;
}

// % / R$ toggle + value + Aplicar/Atualizar + Remover desconto. Used for the
// whole comanda and for each serviço in it.
export default function DescontoEditor({ atual, sufixoRotulo = '', salvando, onSalvar, onRemover, onErro }: Props) {
  const [tipo, setTipo] = useState<TipoDesconto>(atual?.tipo ?? 'percentual');
  const [valor, setValor] = useState(atual ? formatQuantidade(atual.valor) : '');

  useEffect(() => {
    setTipo(atual?.tipo ?? 'percentual');
    setValor(atual ? formatQuantidade(atual.valor) : '');
  }, [atual?.tipo, atual?.valor]);

  const aplicar = () => {
    const numero = Number(valor.replace(/\./g, '').replace(',', '.'));
    if (!(numero > 0)) {
      onErro('Informe o desconto.');
      return;
    }
    onSalvar(tipo, numero);
  };

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <div className="flex overflow-hidden rounded border border-slate-300 text-xs" role="group" aria-label={`Tipo de desconto${sufixoRotulo}`}>
        {(['percentual', 'valor'] as const).map((t) => (
          <button
            key={t}
            type="button"
            aria-pressed={tipo === t}
            onClick={() => setTipo(t)}
            className={`px-2 py-1 font-medium ${tipo === t ? 'bg-slate-800 text-white' : 'bg-white text-slate-600 hover:bg-slate-100'}`}
          >
            {t === 'percentual' ? '%' : 'R$'}
          </button>
        ))}
      </div>
      <input
        type="text"
        inputMode="decimal"
        value={valor}
        onChange={(e) => setValor(e.target.value)}
        placeholder={tipo === 'percentual' ? 'ex.: 10' : 'ex.: 15,00'}
        aria-label={`${tipo === 'percentual' ? 'Desconto em %' : 'Desconto em R$'}${sufixoRotulo}`}
        className="w-20 rounded border border-slate-300 bg-white px-2 py-1 text-right text-xs focus:border-slate-500 focus:outline-none"
      />
      <button
        type="button"
        onClick={aplicar}
        disabled={salvando}
        className="rounded bg-slate-800 px-2 py-1 text-xs font-medium text-white hover:bg-slate-700 disabled:opacity-50"
      >
        {atual ? 'Atualizar' : 'Aplicar'}
      </button>
      {atual && (
        <button
          type="button"
          onClick={onRemover}
          disabled={salvando}
          className="text-xs font-medium text-red-600 hover:text-red-700 disabled:opacity-50"
        >
          Remover desconto
        </button>
      )}
    </div>
  );
}
