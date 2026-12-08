import { useEffect, useState } from 'react';
import { api } from '../../services/api';
import { formatTelefone } from '../../utils/format';
import { Cliente } from './types';
import ClienteModal from './ClienteModal';

function iniciais(nome: string) {
  return nome.split(' ').filter(Boolean).slice(0, 2).map((p) => p[0].toUpperCase()).join('');
}

export default function Clientes() {
  const [busca, setBusca] = useState('');
  const [clientes, setClientes] = useState<Cliente[] | null>(null);
  const [clienteSelecionadoId, setClienteSelecionadoId] = useState<number | null>(null);
  const [modalNovoAberto, setModalNovoAberto] = useState(false);
  const [recarregar, setRecarregar] = useState(0);
  // LGPD deletion requests made on the public page, waiting for the recepção.
  const [exclusoesPendentes, setExclusoesPendentes] = useState<Cliente[]>([]);

  useEffect(() => {
    api
      .get<Cliente[]>('/clientes', { params: { exclusao: 'pendente' } })
      .then((res) => setExclusoesPendentes(Array.isArray(res.data) ? res.data.filter((c) => c.exclusao_solicitada) : []))
      .catch(() => setExclusoesPendentes([]));
  }, [recarregar]);

  useEffect(() => {
    const id = setTimeout(() => {
      api.get<Cliente[]>('/clientes', { params: { busca } }).then((res) => setClientes(res.data));
    }, 250);
    return () => clearTimeout(id);
  }, [busca, recarregar]);

  return (
    <div className="p-4 sm:p-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-semibold text-slate-800">Clientes</h1>
        <button
          onClick={() => setModalNovoAberto(true)}
          className="rounded bg-slate-800 px-3 py-1.5 text-sm font-medium text-white hover:bg-slate-700"
        >
          + Novo cliente
        </button>
      </div>

      {exclusoesPendentes.length > 0 && (
        <div className="mt-4 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">
          <p className="font-medium">
            {exclusoesPendentes.length === 1
              ? '1 cliente pediu a exclusão dos dados (LGPD).'
              : `${exclusoesPendentes.length} clientes pediram a exclusão dos dados (LGPD).`}
          </p>
          <div className="mt-1 flex flex-wrap gap-2">
            {exclusoesPendentes.map((c) => (
              <button key={c.id} onClick={() => setClienteSelecionadoId(c.id)} className="underline">
                {c.nome}
              </button>
            ))}
          </div>
        </div>
      )}

      <input
        value={busca}
        onChange={(e) => setBusca(e.target.value)}
        placeholder="Buscar por nome ou telefone"
        className="mt-4 w-full max-w-sm rounded border border-slate-300 px-3 py-2 text-sm focus:border-slate-500 focus:outline-none"
      />

      <div className="mt-4 overflow-hidden rounded-lg bg-white shadow-sm">
        {clientes === null ? (
          <p className="p-4 text-sm text-slate-400">Carregando...</p>
        ) : clientes.length === 0 ? (
          <p className="p-4 text-sm text-slate-500">Nenhum cliente encontrado.</p>
        ) : (
          <ul className="divide-y divide-slate-100">
            {clientes.map((c) => (
              <li key={c.id}>
                <button
                  onClick={() => setClienteSelecionadoId(c.id)}
                  className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-slate-50"
                >
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-slate-700 text-xs font-semibold text-white">
                    {iniciais(c.nome)}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="font-medium text-slate-800">{c.nome}</p>
                      {c.tem_conta && !c.exclusao_solicitada && (
                        <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-semibold text-emerald-700">
                          CONTA ONLINE
                        </span>
                      )}
                      {c.exclusao_solicitada && (
                        <span className="rounded-full bg-red-100 px-2 py-0.5 text-[10px] font-semibold text-red-700">
                          EXCLUSÃO SOLICITADA
                        </span>
                      )}
                      {(c.cargas_pacote ?? 0) > 0 && (
                        <span className="rounded-full bg-violet-100 px-2 py-0.5 text-[10px] font-semibold text-violet-700">
                          PACOTE · {c.cargas_pacote} {c.cargas_pacote === 1 ? 'CARGA' : 'CARGAS'}
                        </span>
                      )}
                      {c.atencao_especial && (
                        <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-700">
                          ATENÇÃO ESPECIAL
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-slate-400">
                      {formatTelefone(c.telefone)}
                      {c.email && <span> · {c.email}</span>}
                    </p>
                  </div>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      {clienteSelecionadoId !== null && (
        <ClienteModal
          clienteId={clienteSelecionadoId}
          onClose={() => setClienteSelecionadoId(null)}
          onSalvo={() => {
            setClienteSelecionadoId(null);
            setRecarregar((n) => n + 1);
          }}
        />
      )}

      {modalNovoAberto && (
        <ClienteModal
          clienteId={null}
          onClose={() => setModalNovoAberto(false)}
          onSalvo={() => {
            setModalNovoAberto(false);
            setRecarregar((n) => n + 1);
          }}
        />
      )}
    </div>
  );
}
