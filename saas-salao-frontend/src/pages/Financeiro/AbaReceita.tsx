import { useEffect, useState } from 'react';
import { api } from '../../services/api';
import { useAuth } from '../../contexts/AuthContext';
import { buscaCombina, formatBRL, formatDataCurtaComAno } from '../../utils/format';
import CampoBusca from '../../components/CampoBusca';
import { ReceitaGestor } from '../Receita/types';
import { Intervalo, Periodo } from './Periodo';

// /receita and its lançamentos take the same de/ate as the other abas;
// "Todo o período" goes as todo=1, since no de/ate there means "este mês".
const paramsDoIntervalo = (intervalo: Intervalo) => (intervalo.de || intervalo.ate ? intervalo : { todo: 1 });

// "pago este mês" / "pago no período" / "pago em todo o período".
const NO_PERIODO: Partial<Record<Periodo, string>> = { mes: 'este mês', todo: 'em todo o período' };
const noPeriodo = (periodo: Periodo) => NO_PERIODO[periodo] ?? 'no período';

interface LancamentoComissao {
  id: number;
  valor: string;
  percentual: string | null;
  status: 'pendente' | 'pago';
  criadoEm: string;
  pagoEm: string | null;
  servico: string | null;
  cliente: string | null;
}

// Os lançamentos de um profissional: pendentes e pagos no período. Recepção só
// lê; a gestão corrige o valor, marca ou desfaz o pagamento de cada um e
// exclui um lançamento indevido.
function Lancamentos({
  profissionalId,
  souGestor,
  periodo,
  intervalo,
  onAtualizado,
}: {
  profissionalId: number;
  souGestor: boolean;
  periodo: Periodo;
  intervalo: Intervalo;
  onAtualizado: () => void;
}) {
  const [lancamentos, setLancamentos] = useState<LancamentoComissao[] | null>(null);
  const [recarregar, setRecarregar] = useState(0);
  const [editando, setEditando] = useState<{ id: number; valor: string } | null>(null);
  const [busca, setBusca] = useState('');
  const [ocupado, setOcupado] = useState<number | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  useEffect(() => {
    api
      .get<LancamentoComissao[]>(`/receita/comissoes/profissional/${profissionalId}`, { params: paramsDoIntervalo(intervalo) })
      .then((res) => setLancamentos(res.data))
      .catch(() => setErro('Não foi possível carregar os lançamentos.'));
  }, [profissionalId, recarregar, intervalo]);

  const alterar = async (id: number, mudanca: () => Promise<unknown>) => {
    setOcupado(id);
    setErro(null);
    try {
      await mudanca();
      setEditando(null);
      setRecarregar((n) => n + 1);
      onAtualizado();
    } catch (err: any) {
      setErro(err?.response?.data?.error ?? 'Não foi possível salvar.');
    } finally {
      setOcupado(null);
    }
  };

  const salvarValor = () => {
    if (!editando) return;
    const valor = Number(editando.valor.replace(',', '.'));
    if (!Number.isFinite(valor) || valor < 0) {
      setErro('Informe um valor igual ou maior que zero.');
      return;
    }
    alterar(editando.id, () => api.patch(`/receita/comissoes/${editando.id}`, { valor }));
  };

  if (lancamentos === null) return <p className="px-4 pb-4 text-xs text-slate-400">{erro ?? 'Carregando...'}</p>;

  // Busca por cliente ou serviço, só quando a lista é longa o bastante para precisar.
  const comBusca = lancamentos.length > 5;
  const visiveis = lancamentos.filter((l) => buscaCombina(busca, l.cliente, l.servico));

  return (
    <div className="px-4 pb-4">
      {erro && <p className="mb-2 text-xs text-red-600">{erro}</p>}
      {comBusca && (
        <CampoBusca valor={busca} onChange={setBusca} placeholder="Buscar cliente ou serviço" className="mb-2 w-full sm:w-64" />
      )}
      {lancamentos.length === 0 ? (
        <p className="text-xs text-slate-500">Nenhum lançamento pendente ou pago {noPeriodo(periodo)}.</p>
      ) : visiveis.length === 0 ? (
        <p className="text-xs text-slate-500">Nenhum lançamento com esse cliente ou serviço.</p>
      ) : (
        <ul className="divide-y divide-slate-100 rounded border border-slate-100">
          {visiveis.map((l) => (
            <li key={l.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs">
              <div>
                <p className="text-slate-700">
                  {l.cliente ?? 'Lançamento avulso'}
                  {l.servico && <span className="text-slate-400"> · {l.servico}</span>}
                </p>
                <p className="text-slate-400">
                  {formatDataCurtaComAno(new Date(l.criadoEm))}
                  {l.status === 'pago' && l.pagoEm && ` · pago em ${formatDataCurtaComAno(new Date(l.pagoEm))}`}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {editando?.id === l.id ? (
                  <>
                    <label className="flex items-center gap-1 text-slate-500">
                      R$
                      <input
                        aria-label="Valor da comissão"
                        inputMode="decimal"
                        value={editando.valor}
                        onChange={(e) => setEditando({ ...editando, valor: e.target.value })}
                        className="w-20 rounded border border-slate-300 px-2 py-1 text-slate-800"
                      />
                    </label>
                    <button
                      onClick={() => setEditando(null)}
                      className="rounded border border-slate-300 px-2 py-1 font-medium text-slate-600 hover:bg-slate-50"
                    >
                      Cancelar
                    </button>
                    <button
                      onClick={salvarValor}
                      disabled={ocupado === l.id}
                      className="rounded bg-slate-800 px-2 py-1 font-medium text-white hover:bg-slate-700 disabled:opacity-50"
                    >
                      Salvar
                    </button>
                  </>
                ) : (
                  <>
                    <span className="font-semibold text-slate-700">{formatBRL(Number(l.valor))}</span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${
                        l.status === 'pago' ? 'bg-emerald-100 text-emerald-700' : 'bg-amber-100 text-amber-700'
                      }`}
                    >
                      {l.status === 'pago' ? 'Pago' : 'Pendente'}
                    </span>
                    {souGestor && (
                      <>
                        <button
                          onClick={() => setEditando({ id: l.id, valor: String(Number(l.valor)) })}
                          className="rounded border border-slate-300 px-2 py-1 font-medium text-slate-700 hover:bg-slate-50"
                        >
                          Editar
                        </button>
                        <button
                          onClick={() =>
                            alterar(l.id, () =>
                              api.patch(`/receita/comissoes/${l.id}`, { status: l.status === 'pago' ? 'pendente' : 'pago' })
                            )
                          }
                          disabled={ocupado === l.id}
                          className="rounded border border-slate-300 px-2 py-1 font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                        >
                          {l.status === 'pago' ? 'Desfazer pagamento' : 'Marcar pago'}
                        </button>
                        <button
                          onClick={() => {
                            if (window.confirm(`Excluir este lançamento de ${formatBRL(Number(l.valor))}? Isso não pode ser desfeito.`)) {
                              alterar(l.id, () => api.delete(`/receita/comissoes/${l.id}`));
                            }
                          }}
                          disabled={ocupado === l.id}
                          className="rounded border border-red-200 px-2 py-1 font-medium text-red-600 hover:bg-red-50 disabled:opacity-50"
                        >
                          Excluir
                        </button>
                      </>
                    )}
                  </>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// Receita do período + comissões por profissional (moved here from /receita,
// which now only serves the profissional's "Meus repasses"). "A pagar" is
// always the whole balance owed, whatever the período.
function CardsGestor({
  dados,
  souGestor,
  periodo,
  intervalo,
  onAtualizado,
}: {
  dados: ReceitaGestor;
  souGestor: boolean;
  periodo: Periodo;
  intervalo: Intervalo;
  onAtualizado: () => void;
}) {
  const [pagando, setPagando] = useState<number | null>(null);
  const [busca, setBusca] = useState('');
  const [abertos, setAbertos] = useState<Set<number>>(new Set());
  // Bumped after "Marcar como pago" so an open list of lançamentos reloads.
  const [versao, setVersao] = useState(0);

  const alternar = (id: number) =>
    setAbertos((atuais) => {
      const novos = new Set(atuais);
      if (novos.has(id)) novos.delete(id);
      else novos.add(id);
      return novos;
    });

  const comissoesVisiveis = dados.comissoes.filter((c) => buscaCombina(busca, c.nome));

  const marcarPago = async (profissionalId: number) => {
    setPagando(profissionalId);
    try {
      await api.put(`/receita/comissoes/${profissionalId}/pagar`);
      onAtualizado();
      setVersao((n) => n + 1);
    } finally {
      setPagando(null);
    }
  };

  return (
    <>
      <div className="rounded-lg bg-white p-5 shadow-sm">
        <p className="text-xs font-medium text-slate-500">
          {periodo === 'mes' ? 'Receita do mês' : periodo === 'todo' ? 'Receita de todo o período' : 'Receita no período'}
        </p>
        <p className="mt-1 text-4xl font-semibold text-slate-800">{formatBRL(dados.receita)}</p>
        <p className="mt-1 text-xs text-slate-400">
          {periodo === 'todo'
            ? 'Todos os agendamentos confirmados ou concluídos já registrados, inclusive os marcados para datas futuras.'
            : 'Agendamentos confirmados ou concluídos com data dentro do período (inclusive os ainda por vir).'}
        </p>
      </div>

      <div className="mt-6 rounded-lg bg-white shadow-sm">
        <div className="border-b border-slate-100 p-4">
          <h2 className="text-sm font-semibold text-slate-800">Comissões</h2>
          <p className="text-xs text-slate-400">Valor devido a cada profissional — nenhuma transferência é feita pelo sistema.</p>
          {!souGestor && (
            <p className="mt-1 text-xs text-slate-400">Só a gestão pode marcar pagamentos ou corrigir lançamentos.</p>
          )}
          {dados.comissoes.length > 0 && (
            <CampoBusca valor={busca} onChange={setBusca} placeholder="Buscar profissional" className="mt-3 w-full sm:w-64" />
          )}
        </div>
        {dados.comissoes.length === 0 ? (
          <p className="p-4 text-sm text-slate-500">Nenhum profissional ativo.</p>
        ) : comissoesVisiveis.length === 0 ? (
          <p className="p-4 text-sm text-slate-500">Nenhum profissional com esse nome.</p>
        ) : (
          <ul className="divide-y divide-slate-100">
            {comissoesVisiveis.map((c) => (
              <li key={c.profissionalId}>
                <div className="flex flex-wrap items-center justify-between gap-3 p-4">
                  <div>
                    <p className="font-medium text-slate-800">
                      {c.nome}
                      {c.ativo === false && (
                        <span className="ml-2 rounded-full bg-slate-200 px-2 py-0.5 text-[10px] font-semibold uppercase text-slate-500">
                          Inativo
                        </span>
                      )}
                    </p>
                    <p className="text-xs text-slate-400">
                      Pago {noPeriodo(periodo)}: <span className="font-medium text-slate-600">{formatBRL(c.pagoNoPeriodo)}</span>
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-3">
                    <button
                      onClick={() => alternar(c.profissionalId)}
                      aria-expanded={abertos.has(c.profissionalId)}
                      className="text-xs font-medium text-slate-500 underline-offset-2 hover:text-slate-800 hover:underline"
                    >
                      {abertos.has(c.profissionalId) ? 'Ocultar lançamentos' : 'Ver lançamentos'}
                    </button>
                    <span className={`text-sm font-semibold ${c.pendente > 0 ? 'text-amber-600' : 'text-slate-400'}`}>
                      {formatBRL(c.pendente)} a pagar
                    </span>
                    {souGestor && (
                      <button
                        onClick={() => marcarPago(c.profissionalId)}
                        disabled={c.pendente === 0 || pagando === c.profissionalId}
                        className="rounded bg-slate-800 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-700 disabled:opacity-40"
                      >
                        {pagando === c.profissionalId ? 'Marcando...' : 'Marcar como pago'}
                      </button>
                    )}
                  </div>
                </div>
                {abertos.has(c.profissionalId) && (
                  <Lancamentos
                    key={versao}
                    profissionalId={c.profissionalId}
                    souGestor={souGestor}
                    periodo={periodo}
                    intervalo={intervalo}
                    onAtualizado={onAtualizado}
                  />
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </>
  );
}

// intervalo is null while a personalizado período is invalid.
export default function AbaReceita({ periodo, intervalo }: { periodo: Periodo; intervalo: Intervalo | null }) {
  const { usuario } = useAuth();
  const [dados, setDados] = useState<ReceitaGestor | null>(null);
  const [erro, setErro] = useState(false);
  const [recarregar, setRecarregar] = useState(0);

  useEffect(() => {
    if (!intervalo) return;
    api
      .get<ReceitaGestor>('/receita', { params: paramsDoIntervalo(intervalo) })
      .then((res) => setDados(res.data))
      .catch(() => setErro(true));
  }, [recarregar, intervalo]);

  if (!intervalo) return <p className="text-sm text-slate-500">Escolha as datas do período.</p>;
  if (erro) return <p className="text-sm text-slate-500">Não foi possível carregar a receita.</p>;
  if (!dados) return <p className="text-sm text-slate-500">Carregando...</p>;

  return (
    <CardsGestor
      dados={dados}
      souGestor={usuario?.papel === 'gestor'}
      periodo={periodo}
      intervalo={intervalo}
      onAtualizado={() => setRecarregar((n) => n + 1)}
    />
  );
}
