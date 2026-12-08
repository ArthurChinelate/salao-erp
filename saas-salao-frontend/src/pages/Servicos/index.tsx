import { useEffect, useState } from 'react';
import { api } from '../../services/api';
import { useAuth } from '../../contexts/AuthContext';
import { formatBRL, normalizarBusca } from '../../utils/format';
import { Servico } from '../Configuracoes/types';
import ServicoModal from './ServicoModal';

const SEM_CATEGORIA = '__sem_categoria__';

// Catálogo de serviços. Was a section of Configurações until it got its own
// sidebar item. The gestor edits it; the recepção only looks (no create,
// edit or remove, and the API refuses their writes too).
export default function Servicos() {
  const { usuario } = useAuth();
  const somenteLeitura = usuario?.papel !== 'gestor';
  const [servicos, setServicos] = useState<Servico[] | null>(null);
  const [selecionado, setSelecionado] = useState<Servico | null | undefined>(undefined); // undefined = closed
  const [busca, setBusca] = useState('');
  const [categoria, setCategoria] = useState(''); // '' = todas

  const carregar = () => {
    api.get<Servico[]>('/servicos', { params: { incluirInativos: true, incluirPacotes: true } }).then((res) => setServicos(res.data));
  };

  useEffect(carregar, []);

  const todos = servicos ?? [];
  const categorias = [...new Set(todos.map((s) => s.categoria).filter((c): c is string => !!c))].sort((a, b) =>
    a.localeCompare(b, 'pt-BR')
  );
  const temSemCategoria = todos.some((s) => !s.categoria);
  // Only the nome de mostra is shown (the list comes ordered by the nome de
  // consulta from the API); search matches either name.
  const termo = normalizarBusca(busca);
  const visiveis = todos.filter(
    (s) =>
      (!termo || normalizarBusca(s.nome_mostra).includes(termo) || normalizarBusca(s.nome_consulta).includes(termo)) &&
      (!categoria || (categoria === SEM_CATEGORIA ? !s.categoria : s.categoria === categoria))
  );

  return (
    <div className="p-4 sm:p-8">
      <div className="flex max-w-2xl items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-slate-800">Serviços</h1>
          <p className="mt-1 text-sm text-slate-500">
            Nomes, preços, duração, profissionais e produtos de cada serviço, e os pacotes vendidos na comanda.
          </p>
          {somenteLeitura && (
            <p className="mt-1 text-xs text-slate-400">Somente leitura: só o gestor cadastra ou altera serviços.</p>
          )}
        </div>
        {!somenteLeitura && (
          <button
            onClick={() => setSelecionado(null)}
            className="rounded bg-slate-800 px-3 py-1.5 text-sm font-medium text-white hover:bg-slate-700"
          >
            + Novo serviço
          </button>
        )}
      </div>

      {todos.length > 0 && (
        <div className="mt-6 flex max-w-2xl flex-wrap items-center gap-2">
          <input
            type="search"
            value={busca}
            onChange={(e) => setBusca(e.target.value)}
            placeholder="Buscar serviço"
            aria-label="Buscar serviço"
            className="w-full rounded border border-slate-300 px-3 py-1.5 text-sm focus:border-slate-500 focus:outline-none sm:w-64"
          />
          {categorias.length > 0 && (
            <select
              value={categoria}
              onChange={(e) => setCategoria(e.target.value)}
              aria-label="Filtrar por categoria"
              className="w-full rounded border border-slate-300 bg-white px-3 py-1.5 text-sm focus:border-slate-500 focus:outline-none sm:w-48"
            >
              <option value="">Todas as categorias</option>
              {categorias.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
              {temSemCategoria && <option value={SEM_CATEGORIA}>Sem categoria</option>}
            </select>
          )}
          {(termo || categoria) && (
            <span className="text-xs text-slate-500">
              {visiveis.length} de {todos.length}
            </span>
          )}
        </div>
      )}

      <div className="mt-3 max-w-2xl divide-y divide-slate-100 rounded-lg bg-white shadow-sm">
        {servicos === null ? (
          <p className="p-4 text-sm text-slate-500">Carregando...</p>
        ) : servicos.length === 0 ? (
          <p className="p-4 text-sm text-slate-500">Nenhum serviço cadastrado.</p>
        ) : visiveis.length === 0 ? (
          <p className="p-4 text-sm text-slate-500">Nenhum serviço encontrado.</p>
        ) : (
          visiveis.map((s) => (
            <button
              key={s.id}
              onClick={() => setSelecionado(s)}
              className="flex w-full items-center justify-between gap-3 p-4 text-left hover:bg-slate-50"
            >
              <div>
                <p className="font-medium text-slate-800">
                  {s.nome_mostra}
                  {s.tipo === 'pacote' && (
                    <span className="ml-2 rounded-full bg-violet-100 px-2 py-0.5 align-middle text-[10px] font-semibold uppercase text-violet-700">
                      Pacote
                    </span>
                  )}
                </p>
                <p className="text-xs text-slate-400">
                  {s.categoria ? `${s.categoria} · ` : ''}
                  {s.tipo === 'pacote'
                    ? `${s.pacote_cargas}× ${s.pacote_servico_nome ?? 'serviço'}`
                    : `${s.duracao_minutos} min`}
                </p>
              </div>
              <div className="flex items-center gap-3">
                <span className="text-sm font-medium text-slate-600">
                  {s.sob_consulta ? 'Sob consulta' : `${s.a_partir_de ? 'a partir de ' : ''}${formatBRL(Number(s.valor))}`}
                </span>
                <span
                  className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${
                    s.ativo ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-200 text-slate-500'
                  }`}
                >
                  {s.ativo ? 'Ativo' : 'Inativo'}
                </span>
              </div>
            </button>
          ))
        )}
      </div>

      {selecionado !== undefined && (
        <ServicoModal
          servico={selecionado}
          somenteLeitura={somenteLeitura}
          onClose={() => setSelecionado(undefined)} onSalvo={carregar} />
      )}
    </div>
  );
}
