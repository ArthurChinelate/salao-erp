import { useState } from 'react';
import { api } from '../../services/api';
import { formatBRL } from '../../utils/format';
import { mensagemDeErro } from '../../utils/erro';

// Checkout do ERP dentro da comanda: produtos de revenda (por SKU ou
// código de barras), gorjetas por profissional e pagamento dividido em
// várias formas/pessoas (divisão de conta). Nada passa por gateway: só
// registra como a cliente pagou.

export interface ProdutoVenda {
  id: number;
  produtoId: number;
  nome: string;
  sku: string | null;
  quantidade: number;
  valorUnitario: string;
}

export interface PagamentoLinha {
  forma: 'dinheiro' | 'credito' | 'debito' | 'pix' | 'cashback';
  valor: string;
  parcelas: number;
  pagadorNome: string;
}

interface Props {
  comandaId: number;
  total: number;
  produtosVenda: ProdutoVenda[];
  saldoCashback: number;
  profissionais: { id: number; nome: string }[];
  fechando: boolean;
  bloqueado: boolean;
  onMudou: () => void;
  onFechar: (pagamentos: { forma: string; valor: number; parcelas: number; pagadorNome?: string }[], gorjetas: { profissionalId: number; valor: number }[]) => void;
}

const FORMAS: { v: PagamentoLinha['forma']; label: string }[] = [
  { v: 'pix', label: 'PIX' },
  { v: 'dinheiro', label: 'Dinheiro' },
  { v: 'debito', label: 'Débito' },
  { v: 'credito', label: 'Crédito' },
  { v: 'cashback', label: 'Cashback' },
];

const num = (s: string) => Number(String(s).replace(',', '.')) || 0;
const input = 'min-w-0 rounded border border-slate-300 bg-white px-2 py-1 text-xs focus:border-slate-500 focus:outline-none';

export default function CheckoutAvancado(p: Props) {
  const [codigo, setCodigo] = useState('');
  const [qtd, setQtd] = useState('1');
  const [erro, setErro] = useState<string | null>(null);
  const [gorjetas, setGorjetas] = useState<Record<number, string>>({});
  const [linhas, setLinhas] = useState<PagamentoLinha[]>([{ forma: 'pix', valor: '', parcelas: 1, pagadorNome: '' }]);

  const totalGorjetas = Object.values(gorjetas).reduce((t, v) => t + num(v), 0);
  const aPagar = Math.round((p.total + totalGorjetas) * 100) / 100;
  const informado = linhas.reduce((t, l) => t + num(l.valor), 0);
  const falta = Math.round((aPagar - informado) * 100) / 100;

  const addProduto = async () => {
    if (!codigo.trim()) return;
    setErro(null);
    try {
      await api.post(`/comandas/${p.comandaId}/produtos`, { codigo: codigo.trim(), quantidade: num(qtd) || 1 });
      setCodigo('');
      setQtd('1');
      p.onMudou();
    } catch (e) {
      setErro(mensagemDeErro(e, 'Produto não encontrado.'));
    }
  };

  const removerProduto = async (id: number) => {
    try {
      await api.delete(`/comandas/${p.comandaId}/produtos/${id}`);
      p.onMudou();
    } catch (e) {
      setErro(mensagemDeErro(e, 'Não foi possível remover.'));
    }
  };

  const mudar = (i: number, campo: Partial<PagamentoLinha>) =>
    setLinhas((ls) => ls.map((l, j) => (j === i ? { ...l, ...campo } : l)));

  const fechar = () => {
    if (Math.abs(falta) > 0.009) {
      setErro(falta > 0 ? `Faltam ${formatBRL(falta)} nos pagamentos.` : `Os pagamentos passam ${formatBRL(-falta)} do total.`);
      return;
    }
    setErro(null);
    p.onFechar(
      linhas.filter((l) => num(l.valor) > 0).map((l) => ({
        forma: l.forma, valor: num(l.valor), parcelas: l.forma === 'credito' ? l.parcelas : 1,
        ...(l.pagadorNome.trim() ? { pagadorNome: l.pagadorNome.trim() } : {}),
      })),
      Object.entries(gorjetas).filter(([, v]) => num(v) > 0).map(([id, v]) => ({ profissionalId: Number(id), valor: num(v) }))
    );
  };

  return (
    <div className="mt-3 space-y-3">
      <fieldset className="min-w-0 rounded border border-slate-200 bg-slate-50 p-2">
        <legend className="px-1 text-xs font-medium text-slate-500">Produtos de revenda</legend>
        {p.produtosVenda.length > 0 && (
          <ul className="mb-2 space-y-1 text-xs">
            {p.produtosVenda.map((v) => (
              <li key={v.id} className="flex items-center justify-between gap-2">
                <span className="min-w-0 truncate">{v.quantidade}× {v.nome}{v.sku ? ` · ${v.sku}` : ''}</span>
                <span className="flex items-center gap-2">
                  {formatBRL(v.quantidade * Number(v.valorUnitario))}
                  <button type="button" onClick={() => removerProduto(v.id)} className="text-red-500 hover:underline" aria-label={`Remover ${v.nome}`}>
                    remover
                  </button>
                </span>
              </li>
            ))}
          </ul>
        )}
        <div className="flex gap-1.5">
          <input
            value={codigo}
            onChange={(e) => setCodigo(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && addProduto()}
            placeholder="SKU ou código de barras"
            aria-label="SKU ou código de barras"
            className={`${input} flex-1`}
          />
          <input value={qtd} onChange={(e) => setQtd(e.target.value)} aria-label="Quantidade" className={`${input} w-12`} />
          <button type="button" onClick={addProduto} className="rounded bg-slate-800 px-2 text-xs font-medium text-white hover:bg-slate-700">
            Adicionar
          </button>
        </div>
      </fieldset>

      {p.profissionais.length > 0 && (
        <fieldset className="min-w-0 rounded border border-slate-200 bg-slate-50 p-2">
          <legend className="px-1 text-xs font-medium text-slate-500">Gorjetas</legend>
          <div className="grid gap-1.5 sm:grid-cols-2">
            {p.profissionais.map((pr) => (
              <label key={pr.id} className="flex items-center justify-between gap-2 text-xs text-slate-600">
                <span className="truncate">{pr.nome}</span>
                <input
                  value={gorjetas[pr.id] ?? ''}
                  onChange={(e) => setGorjetas((g) => ({ ...g, [pr.id]: e.target.value }))}
                  placeholder="0,00"
                  aria-label={`Gorjeta para ${pr.nome}`}
                  className={`${input} w-20 text-right`}
                />
              </label>
            ))}
          </div>
          <p className="mt-1 text-[11px] text-slate-400">Vai integral para o profissional e não entra na nota fiscal.</p>
        </fieldset>
      )}

      <fieldset className="min-w-0 rounded border border-slate-200 bg-slate-50 p-2">
        <legend className="px-1 text-xs font-medium text-slate-500">Pagamento dividido</legend>
        <div className="space-y-1.5">
          {linhas.map((l, i) => (
            <div key={i} className="flex flex-wrap items-center gap-1.5">
              <select value={l.forma} onChange={(e) => mudar(i, { forma: e.target.value as PagamentoLinha['forma'] })} aria-label="Forma" className={input}>
                {FORMAS.map((f) => (
                  <option key={f.v} value={f.v} disabled={f.v === 'cashback' && p.saldoCashback <= 0}>
                    {f.label}{f.v === 'cashback' ? ` (${formatBRL(p.saldoCashback)})` : ''}
                  </option>
                ))}
              </select>
              <input value={l.valor} onChange={(e) => mudar(i, { valor: e.target.value })} placeholder="Valor" aria-label="Valor" className={`${input} w-20 text-right`} />
              {l.forma === 'credito' && (
                <select value={l.parcelas} onChange={(e) => mudar(i, { parcelas: Number(e.target.value) })} aria-label="Parcelas" className={input}>
                  {Array.from({ length: 12 }, (_, k) => k + 1).map((n) => <option key={n} value={n}>{n}×</option>)}
                </select>
              )}
              <input value={l.pagadorNome} onChange={(e) => mudar(i, { pagadorNome: e.target.value })} placeholder="Quem paga (opcional)" aria-label="Quem paga" className={`${input} flex-1`} />
              {linhas.length > 1 && (
                <button type="button" onClick={() => setLinhas((ls) => ls.filter((_, j) => j !== i))} className="text-xs text-red-500" aria-label="Remover pagamento">
                  ×
                </button>
              )}
            </div>
          ))}
        </div>
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex gap-2">
            <button type="button" onClick={() => setLinhas((ls) => [...ls, { forma: 'dinheiro', valor: '', parcelas: 1, pagadorNome: '' }])} className="text-slate-600 hover:underline">
              + forma de pagamento
            </button>
            <button
              type="button"
              onClick={() => {
                const partes = linhas.length;
                const cada = Math.floor((aPagar / partes) * 100) / 100;
                setLinhas((ls) => ls.map((l, j) => ({ ...l, valor: (j === partes - 1 ? aPagar - cada * (partes - 1) : cada).toFixed(2) })));
              }}
              className="text-slate-600 hover:underline"
            >
              dividir igual
            </button>
          </div>
          <span className={Math.abs(falta) > 0.009 ? 'text-amber-700' : 'text-emerald-700'}>
            A pagar {formatBRL(aPagar)} · {Math.abs(falta) > 0.009 ? `falta ${formatBRL(falta)}` : 'fechado'}
          </span>
        </div>
        <button
          type="button"
          onClick={fechar}
          disabled={p.fechando || p.bloqueado}
          className="mt-2 w-full rounded bg-emerald-700 py-1.5 text-xs font-medium text-white hover:bg-emerald-600 disabled:opacity-50"
        >
          {p.fechando ? 'Fechando...' : 'Fechar com estes pagamentos'}
        </button>
      </fieldset>
      {erro && <p className="text-xs text-red-600">{erro}</p>}
    </div>
  );
}
