import { useEffect, useState } from 'react';
import { api } from '../../services/api';
import { useAuth } from '../../contexts/AuthContext';
import { buscaCombina, formatBRL, formatDataCurtaComAno, formatEsperaDesde, formatHora } from '../../utils/format';
import CampoBusca from '../../components/CampoBusca';
import ComandaPanel from '../Agenda/ComandaPanel';
import { Intervalo, LINHAS_POR_VEZ, MostrarMais, Periodo } from './Periodo';
import { ComandaResumo, FORMA_LABEL } from './types';

// req. §3: a fechamento is pendente while its comanda is aberta (service
// done or under way, no forma de pagamento registered yet). Fechadas are
// the period's closings, totalled per forma like a caixa do dia — the
// values are what recepção recorded, nothing here moves money.
// Recepção fecha as pendentes; corrigir (excluir uma pendente, reabrir ou
// excluir uma fechada) é só da gestão.
// The período (Financeiro's selector) only filters the fechadas; pendentes
// are every comanda still aberta, however old. intervalo is null while a
// personalizado período is invalid.
export default function AbaFechamentos({ periodo, intervalo }: { periodo: Periodo; intervalo: Intervalo | null }) {
  const { usuario } = useAuth();
  const souGestor = usuario?.papel === 'gestor';
  const [limite, setLimite] = useState(LINHAS_POR_VEZ);
  const [busca, setBusca] = useState('');
  const [pendentes, setPendentes] = useState<ComandaResumo[] | null>(null);
  const [fechadas, setFechadas] = useState<ComandaResumo[] | null>(null);
  const [erro, setErro] = useState(false);
  const [comandaAberta, setComandaAberta] = useState<ComandaResumo | null>(null);
  const [recarregar, setRecarregar] = useState(0);
  const [excluindo, setExcluindo] = useState<number | null>(null);
  const [erroExclusao, setErroExclusao] = useState<string | null>(null);
  const [reabrindo, setReabrindo] = useState(false);
  const [erroReabrir, setErroReabrir] = useState<string | null>(null);
  // Remounts ComandaPanel after a reabrir so it reloads the comanda.
  const [versaoPainel, setVersaoPainel] = useState(0);

  // Reabrir desfaz o fechamento (pagamento, comissões, baixa de estoque)
  // para a gestão corrigir a comanda e fechá-la de novo.
  const reabrir = async (c: ComandaResumo) => {
    if (!window.confirm(`Reabrir a comanda de ${c.cliente.nome}? O pagamento registrado e as comissões dela serão desfeitos e os produtos voltam ao estoque, até ela ser fechada de novo.`)) return;
    setReabrindo(true);
    setErroReabrir(null);
    try {
      await api.post(`/comandas/${c.id}/reabrir`);
      setComandaAberta({ ...c, status: 'aberta', fechadaEm: null, pagamento: null });
      setVersaoPainel((n) => n + 1);
      setRecarregar((n) => n + 1);
    } catch (err: any) {
      setErroReabrir(err?.response?.data?.error ?? 'Não foi possível reabrir a comanda.');
    } finally {
      setReabrindo(false);
    }
  };

  // Uma pendente: aberta por engano, ou de um atendimento que não aconteceu.
  // Uma fechada: desfaz o fechamento inteiro (pagamento, comissões, baixa de
  // estoque) e o atendimento volta a confirmado na agenda.
  const excluir = async (c: ComandaResumo) => {
    const aviso =
      c.status === 'fechada'
        ? `Excluir o fechamento de ${c.cliente.nome} (${formatBRL(Number(c.valorTotal))})? A comanda, o pagamento registrado e as comissões dela serão apagados, os produtos voltam ao estoque e o atendimento volta a confirmado na agenda. Isso não pode ser desfeito.`
        : `Excluir a comanda de ${c.cliente.nome}? Os serviços lançados nela serão apagados. Isso não pode ser desfeito.`;
    if (!window.confirm(aviso)) return;
    setExcluindo(c.id);
    setErroExclusao(null);
    try {
      await api.delete(`/comandas/${c.id}`);
      if (comandaAberta?.id === c.id) setComandaAberta(null);
      setRecarregar((n) => n + 1);
    } catch (err: any) {
      const mensagem = err?.response?.data?.error ?? 'Não foi possível excluir a comanda.';
      if (comandaAberta?.id === c.id) setErroReabrir(mensagem);
      else setErroExclusao(mensagem);
    } finally {
      setExcluindo(null);
    }
  };

  useEffect(() => {
    api
      .get<ComandaResumo[]>('/comandas', { params: { status: 'aberta' } })
      .then((res) => setPendentes(res.data))
      .catch(() => setErro(true));
  }, [recarregar]);

  useEffect(() => {
    setFechadas(null);
    if (!intervalo) return;
    api
      .get<ComandaResumo[]>('/comandas', { params: { status: 'fechada', ...intervalo } })
      .then((res) => setFechadas(res.data))
      .catch(() => setErro(true));
  }, [intervalo, recarregar]);

  // Um período novo volta a mostrar só as primeiras linhas.
  useEffect(() => setLimite(LINHAS_POR_VEZ), [intervalo, busca]);

  if (erro) return <p className="text-sm text-slate-500">Não foi possível carregar os fechamentos.</p>;

  const totalFechado = (fechadas ?? []).reduce((soma, c) => soma + Number(c.valorTotal), 0);
  const porForma = (['dinheiro', 'cartao', 'pix'] as const).map((forma) => ({
    forma,
    total: (fechadas ?? []).filter((c) => c.pagamento?.forma === forma).reduce((soma, c) => soma + Number(c.valorTotal), 0),
  }));
  const descontosNoPeriodo = (fechadas ?? []).reduce((soma, c) => soma + Number(c.desconto?.total ?? 0), 0);
  // A busca (pelo nome do cliente) filtra as duas listas; os cartões de
  // totais continuam sendo o caixa do período inteiro.
  const pendentesVisiveis = (pendentes ?? []).filter((c) => buscaCombina(busca, c.cliente.nome));
  const fechadasVisiveis = (fechadas ?? []).filter((c) => buscaCombina(busca, c.cliente.nome));
  const pixAguardando = (fechadas ?? []).filter((c) => c.pagamento?.status === 'aguardando_validacao').length;

  return (
    <>
      <CampoBusca valor={busca} onChange={setBusca} placeholder="Buscar cliente" className="mb-4 w-full sm:w-72" />

      <div className="rounded-lg bg-white shadow-sm">
        <div className="border-b border-slate-100 p-4">
          <h2 className="text-sm font-semibold text-slate-800">
            Fechamentos pendentes {pendentes && pendentes.length > 0 && <span className="text-amber-600">({pendentes.length})</span>}
          </h2>
          <p className="text-xs text-slate-400">Comandas abertas que ainda não tiveram o pagamento registrado.</p>
          {erroExclusao && <p className="mt-2 text-xs text-red-600">{erroExclusao}</p>}
        </div>
        {pendentes === null ? (
          <p className="p-4 text-sm text-slate-400">Carregando...</p>
        ) : pendentes.length === 0 ? (
          <p className="p-4 text-sm text-slate-500">Nenhum fechamento pendente.</p>
        ) : pendentesVisiveis.length === 0 ? (
          <p className="p-4 text-sm text-slate-500">Nenhum fechamento pendente de cliente com esse nome.</p>
        ) : (
          <ul className="divide-y divide-slate-100">
            {pendentesVisiveis.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center justify-between gap-3 p-4">
                <div>
                  <p className="font-medium text-slate-800">{c.cliente.nome}</p>
                  <p className="text-xs text-slate-400">Aberta {formatEsperaDesde(c.abertaEm)}</p>
                </div>
                <div className="flex items-center gap-3">
                  <span className="text-sm font-semibold text-slate-700">{formatBRL(Number(c.valorTotal))}</span>
                  {souGestor && (
                    <button
                      onClick={() => excluir(c)}
                      disabled={excluindo === c.id}
                      className="rounded border border-red-200 px-3 py-1.5 text-xs font-medium text-red-600 hover:bg-red-50 disabled:opacity-50"
                    >
                      {excluindo === c.id ? 'Excluindo...' : 'Excluir'}
                    </button>
                  )}
                  <button
                    onClick={() => setComandaAberta(c)}
                    className="rounded bg-emerald-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-800"
                  >
                    Fechar comanda
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="mt-6">
        <h2 className="text-sm font-semibold text-slate-800">{periodo === 'todo' ? 'Todos os fechamentos' : 'Fechados no período'}</h2>
      </div>

      <div className="mt-3 grid grid-cols-2 gap-4 sm:grid-cols-4">
        <div className="rounded-lg bg-white p-4 shadow-sm">
          <p className="text-xs font-medium text-slate-500">Total fechado</p>
          <p className="mt-1 text-2xl font-semibold text-slate-800">{formatBRL(totalFechado)}</p>
          <p className="mt-1 text-xs text-slate-400">
            {fechadas?.length ?? 0} {fechadas?.length === 1 ? 'comanda' : 'comandas'}
          </p>
          {descontosNoPeriodo > 0 && (
            <p className="text-xs text-slate-400">{formatBRL(descontosNoPeriodo)} em descontos</p>
          )}
        </div>
        {porForma.map(({ forma, total }) => (
          <div key={forma} className="rounded-lg bg-white p-4 shadow-sm">
            <p className="text-xs font-medium text-slate-500">{FORMA_LABEL[forma]}</p>
            <p className="mt-1 text-2xl font-semibold text-slate-800">{formatBRL(total)}</p>
            {forma === 'pix' && pixAguardando > 0 && (
              <p className="mt-1 text-xs font-medium text-amber-600">{pixAguardando} aguardando validação</p>
            )}
          </div>
        ))}
      </div>

      <div className="mt-4 rounded-lg bg-white shadow-sm">
        {!intervalo ? (
          <p className="p-4 text-sm text-slate-500">Escolha as datas do período.</p>
        ) : fechadas === null ? (
          <p className="p-4 text-sm text-slate-400">Carregando...</p>
        ) : fechadas.length === 0 ? (
          <p className="p-4 text-sm text-slate-500">Nenhuma comanda fechada no período.</p>
        ) : fechadasVisiveis.length === 0 ? (
          <p className="p-4 text-sm text-slate-500">Nenhuma comanda fechada de cliente com esse nome no período.</p>
        ) : (
          <>
          <ul className="divide-y divide-slate-100">
            {fechadasVisiveis.slice(0, limite).map((c) => (
              <li key={c.id}>
                <button
                  onClick={() => setComandaAberta(c)}
                  className="flex w-full flex-wrap items-center justify-between gap-3 p-4 text-left hover:bg-slate-50"
                >
                  <div>
                    <p className="font-medium text-slate-800">{c.cliente.nome}</p>
                    <p className="text-xs text-slate-400">
                      {c.fechadaEm && `${formatDataCurtaComAno(new Date(c.fechadaEm))} às ${formatHora(c.fechadaEm)}`}
                    </p>
                  </div>
                  <div className="flex items-center gap-3 text-sm">
                    {c.pagamento ? (
                      <span className="text-slate-500">{FORMA_LABEL[c.pagamento.forma]}</span>
                    ) : (
                      <span className="text-xs text-amber-700">Sem pagamento registrado</span>
                    )}
                    {c.pagamento?.status === 'aguardando_validacao' && (
                      <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold uppercase text-amber-700">
                        Aguardando validação
                      </span>
                    )}
                    {c.desconto && (
                      <span className="text-xs text-slate-400">desconto {formatBRL(Number(c.desconto.total))}</span>
                    )}
                    <span className="font-semibold text-slate-800">{formatBRL(Number(c.valorTotal))}</span>
                  </div>
                </button>
              </li>
            ))}
          </ul>
          <MostrarMais exibidas={limite} total={fechadasVisiveis.length} onMais={() => setLimite((n) => n + LINHAS_POR_VEZ)} />
          </>
        )}
      </div>

      {comandaAberta && (
        <div className="fixed inset-0 z-30 !mt-0 flex items-center justify-center bg-black/30 p-4">
          <div className="modal-caixa rolagem w-full max-w-2xl overflow-y-auto rounded-lg bg-white p-6 shadow-xl">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-semibold text-slate-800">{comandaAberta.cliente.nome}</h2>
              <div className="flex items-center gap-3">
                {souGestor && comandaAberta.status === 'fechada' && (
                  <button
                    onClick={() => reabrir(comandaAberta)}
                    disabled={reabrindo}
                    className="rounded border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                  >
                    {reabrindo ? 'Reabrindo...' : 'Reabrir para editar'}
                  </button>
                )}
                {souGestor && comandaAberta.status === 'fechada' && (
                  <button
                    onClick={() => excluir(comandaAberta)}
                    disabled={excluindo === comandaAberta.id}
                    className="rounded border border-red-200 px-3 py-1.5 text-xs font-medium text-red-600 hover:bg-red-50 disabled:opacity-50"
                  >
                    {excluindo === comandaAberta.id ? 'Excluindo...' : 'Excluir fechamento'}
                  </button>
                )}
                <button
                  onClick={() => {
                    setComandaAberta(null);
                    setErroReabrir(null);
                    setRecarregar((n) => n + 1);
                  }}
                  aria-label="Fechar"
                  className="text-slate-400 hover:text-slate-700"
                >
                  ✕
                </button>
              </div>
            </div>
            {erroReabrir && <p className="mt-2 text-xs text-red-600">{erroReabrir}</p>}
            <ComandaPanel
              key={versaoPainel}
              comandaId={comandaAberta.id}
              onFechada={() => {
                setComandaAberta((c) => (c ? { ...c, status: 'fechada' } : c));
                setRecarregar((n) => n + 1);
              }}
            />
          </div>
        </div>
      )}
    </>
  );
}
