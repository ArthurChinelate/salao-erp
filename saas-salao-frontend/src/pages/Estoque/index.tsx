import { useEffect, useState } from 'react';
import { api } from '../../services/api';
import { buscaCombina, formatQuantidade } from '../../utils/format';
import CampoBusca from '../../components/CampoBusca';
import { Movimentacao, Produto, TipoMovimentacao } from './types';
import ProdutoModal from './ProdutoModal';
import MovimentacaoModal, { TipoManual } from './MovimentacaoModal';

type Filtro = 'ativos' | 'repor' | 'inativos';

const ROTULO_TIPO: Record<TipoMovimentacao, string> = {
  entrada: 'Entrada',
  saida: 'Saída',
  ajuste: 'Ajuste',
  consumo: 'Consumo',
};

const COR_TIPO: Record<TipoMovimentacao, string> = {
  entrada: 'bg-emerald-100 text-emerald-700',
  saida: 'bg-red-100 text-red-700',
  ajuste: 'bg-sky-100 text-sky-700',
  consumo: 'bg-slate-200 text-slate-600',
};

export const precisaRepor = (p: Produto) => p.ativo && Number(p.quantidade_atual) <= Number(p.quantidade_minima);

function formatDataHora(iso: string) {
  return new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
}

function formatDelta(valor: number) {
  return `${valor > 0 ? '+' : valor < 0 ? '−' : ''}${formatQuantidade(Math.abs(valor))}`;
}

// Módulo Estoque: saldo de cada produto, reposição (abaixo do mínimo) e o
// histórico de tudo que mexeu no saldo — entradas, saídas e ajustes
// lançados aqui, e o consumo automático no fechamento das comandas.
export default function Estoque() {
  const [produtos, setProdutos] = useState<Produto[] | null>(null);
  const [movimentacoes, setMovimentacoes] = useState<Movimentacao[] | null>(null);
  const [filtro, setFiltro] = useState<Filtro>('ativos');
  const [busca, setBusca] = useState('');
  const [buscaMov, setBuscaMov] = useState('');
  const [produtoHistorico, setProdutoHistorico] = useState<number | null>(null);
  const [editando, setEditando] = useState<Produto | null | undefined>(undefined); // undefined = closed
  const [movimentando, setMovimentando] = useState<{ produto: Produto; tipo: TipoManual } | null>(null);
  const [recarregar, setRecarregar] = useState(0);

  useEffect(() => {
    api.get<Produto[]>('/estoque', { params: { incluirInativos: true } }).then((res) => setProdutos(res.data));
  }, [recarregar]);

  useEffect(() => {
    api
      .get<Movimentacao[]>('/estoque/movimentacoes', {
        params: produtoHistorico === null ? {} : { produtoId: produtoHistorico },
      })
      .then((res) => setMovimentacoes(res.data));
  }, [recarregar, produtoHistorico]);

  const atualizar = () => setRecarregar((n) => n + 1);

  const todos = produtos ?? [];
  const ativos = todos.filter((p) => p.ativo);
  const aRepor = todos.filter(precisaRepor);
  const inativos = todos.filter((p) => !p.ativo);
  const porFiltro = filtro === 'ativos' ? ativos : filtro === 'repor' ? aRepor : inativos;
  const termo = busca.trim();
  const visiveis = porFiltro.filter((p) => buscaCombina(busca, p.nome));
  // Movimentações: busca pelo produto, quem lançou, cliente da comanda ou observação.
  const movVisiveis = (movimentacoes ?? []).filter((m) =>
    buscaCombina(buscaMov, m.produto.nome, m.usuarioNome, m.comanda?.clienteNome, m.observacao)
  );

  const chips: { label: string; valor: Filtro; contagem: number }[] = [
    { label: 'Ativos', valor: 'ativos', contagem: ativos.length },
    { label: 'Repor', valor: 'repor', contagem: aRepor.length },
    { label: 'Inativos', valor: 'inativos', contagem: inativos.length },
  ];

  return (
    <div className="space-y-6 p-4 sm:p-8">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-slate-800">Estoque</h1>
          <p className="mt-1 text-sm text-slate-500">
            Saldo dos produtos, reposição e histórico de movimentações. O consumo dos serviços é baixado
            automaticamente no fechamento da comanda.
          </p>
        </div>
        <button
          onClick={() => setEditando(null)}
          className="rounded bg-slate-800 px-3 py-1.5 text-sm font-medium text-white hover:bg-slate-700"
        >
          + Novo produto
        </button>
      </div>

      <div className="grid max-w-3xl grid-cols-2 gap-3">
        <div className="rounded-lg bg-white p-4 shadow-sm">
          <p className="text-xs font-medium uppercase text-slate-400">Produtos ativos</p>
          <p className="mt-1 text-2xl font-semibold text-slate-800">{produtos === null ? '–' : ativos.length}</p>
        </div>
        <div className="rounded-lg bg-white p-4 shadow-sm">
          <p className="text-xs font-medium uppercase text-slate-400">Abaixo do mínimo</p>
          <p className={`mt-1 text-2xl font-semibold ${aRepor.length > 0 ? 'text-amber-600' : 'text-slate-800'}`}>
            {produtos === null ? '–' : aRepor.length}
          </p>
        </div>
      </div>

      <div className="max-w-3xl">
        <div className="flex flex-wrap items-center gap-2">
          {chips.map((c) => (
            <button
              key={c.valor}
              onClick={() => setFiltro(c.valor)}
              className={`rounded-full px-3 py-1 text-sm font-medium ${
                filtro === c.valor ? 'bg-slate-800 text-white' : 'bg-white text-slate-600 shadow-sm hover:bg-slate-50'
              }`}
            >
              {c.label} ({c.contagem})
            </button>
          ))}
          <CampoBusca valor={busca} onChange={setBusca} placeholder="Buscar produto" className="w-full sm:ml-auto sm:w-56" />
        </div>

        <div className="mt-3 divide-y divide-slate-100 rounded-lg bg-white shadow-sm">
          {produtos === null ? (
            <p className="p-4 text-sm text-slate-500">Carregando...</p>
          ) : visiveis.length === 0 ? (
            <p className="p-4 text-sm text-slate-500">
              {todos.length === 0
                ? 'Nenhum produto cadastrado.'
                : filtro === 'repor' && !termo
                ? 'Nenhum produto abaixo do mínimo.'
                : 'Nenhum produto encontrado.'}
            </p>
          ) : (
            visiveis.map((p) => {
              const repor = precisaRepor(p);
              return (
                <div key={p.id} className="flex flex-wrap items-center justify-between gap-3 p-4">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <p className="font-medium text-slate-800">{p.nome}</p>
                      {repor && (
                        <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold uppercase text-amber-700">
                          Repor
                        </span>
                      )}
                      {!p.ativo && (
                        <span className="rounded-full bg-slate-200 px-2 py-0.5 text-[10px] font-semibold uppercase text-slate-500">
                          Inativo
                        </span>
                      )}
                    </div>
                    <p className={`text-sm ${repor ? 'font-medium text-amber-600' : 'text-slate-500'}`}>
                      {formatQuantidade(p.quantidade_atual)} {p.unidade} em estoque
                      <span className="font-normal text-slate-400"> · mínimo {formatQuantidade(p.quantidade_minima)}</span>
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-1.5 text-sm">
                    <button
                      onClick={() => setMovimentando({ produto: p, tipo: 'entrada' })}
                      className="rounded border border-slate-300 px-2.5 py-1 font-medium text-slate-700 hover:bg-slate-50"
                    >
                      Entrada
                    </button>
                    <button
                      onClick={() => setMovimentando({ produto: p, tipo: 'saida' })}
                      className="rounded border border-slate-300 px-2.5 py-1 font-medium text-slate-700 hover:bg-slate-50"
                    >
                      Saída
                    </button>
                    <button
                      onClick={() => setMovimentando({ produto: p, tipo: 'ajuste' })}
                      className="rounded border border-slate-300 px-2.5 py-1 font-medium text-slate-700 hover:bg-slate-50"
                    >
                      Ajustar
                    </button>
                    <button
                      onClick={() => {
                        setProdutoHistorico(p.id);
                        document.getElementById('movimentacoes')?.scrollIntoView?.({ behavior: 'smooth' });
                      }}
                      className="rounded px-2.5 py-1 font-medium text-slate-500 hover:bg-slate-50 hover:text-slate-700"
                    >
                      Histórico
                    </button>
                    <button
                      onClick={() => setEditando(p)}
                      className="rounded px-2.5 py-1 font-medium text-slate-500 hover:bg-slate-50 hover:text-slate-700"
                    >
                      Editar
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>

      <div id="movimentacoes" className="max-w-3xl">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm font-medium text-slate-700">Movimentações</p>
          <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
            <CampoBusca
              valor={buscaMov}
              onChange={setBuscaMov}
              placeholder="Buscar movimentação"
              className="w-full sm:w-56"
            />
            <select
              aria-label="Filtrar movimentações por produto"
              value={produtoHistorico ?? ''}
              onChange={(e) => setProdutoHistorico(e.target.value ? Number(e.target.value) : null)}
              className="rounded border border-slate-300 bg-white px-2 py-1 text-sm focus:border-slate-500 focus:outline-none"
            >
              <option value="">Todos os produtos</option>
              {todos.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.nome}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="mt-3 divide-y divide-slate-100 rounded-lg bg-white shadow-sm">
          {movimentacoes === null ? (
            <p className="p-4 text-sm text-slate-500">Carregando...</p>
          ) : movimentacoes.length === 0 ? (
            <p className="p-4 text-sm text-slate-500">Nenhuma movimentação registrada.</p>
          ) : movVisiveis.length === 0 ? (
            <p className="p-4 text-sm text-slate-500">Nenhuma movimentação encontrada.</p>
          ) : (
            movVisiveis.map((m) => (
              <div key={m.id} className="flex items-start justify-between gap-3 p-4 text-sm">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${COR_TIPO[m.tipo]}`}>
                      {ROTULO_TIPO[m.tipo]}
                    </span>
                    <span className="font-medium text-slate-800">{m.produto.nome}</span>
                  </div>
                  <p className="mt-1 text-xs text-slate-500">
                    {formatDataHora(m.criadoEm)}
                    {m.usuarioNome ? ` · ${m.usuarioNome}` : ''}
                    {m.comanda ? ` · Comanda de ${m.comanda.clienteNome ?? `#${m.comanda.id}`}` : ''}
                    {m.observacao ? ` · ${m.observacao}` : ''}
                  </p>
                </div>
                <div className="shrink-0 text-right">
                  <p className={`font-medium ${m.quantidade < 0 ? 'text-red-600' : 'text-emerald-700'}`}>
                    {formatDelta(m.quantidade)} {m.produto.unidade}
                  </p>
                  <p className="text-xs text-slate-400">
                    saldo {formatQuantidade(m.saldoApos)} {m.produto.unidade}
                  </p>
                </div>
              </div>
            ))
          )}
        </div>
      </div>

      {editando !== undefined && (
        <ProdutoModal produto={editando} onClose={() => setEditando(undefined)} onSalvo={atualizar} />
      )}
      {movimentando && (
        <MovimentacaoModal
          produto={movimentando.produto}
          tipo={movimentando.tipo}
          onClose={() => setMovimentando(null)}
          onSalvo={atualizar}
        />
      )}
    </div>
  );
}
