import { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../../services/api';
import { useAuth } from '../../contexts/AuthContext';
import { formatDataLonga } from '../../utils/format';
import { Agendamento, HorarioDia, Profissional, ResumoHoje, diaInicialDaAgenda, paraDataISO } from './types';
import ProfessionalFilter from './ProfessionalFilter';
import WeekGrid from './WeekGrid';
import DayGrid from './DayGrid';
import SidepanelAgendamento from './SidepanelAgendamento';
import DetalheModal from './DetalheModal';
import ResumoParaVoce from './ResumoParaVoce';
import AvisarAtraso from './AvisarAtraso';
import HorariosFechadosModal from './HorariosFechadosModal';

type Visao = 'semana' | 'dia';

function inicioDaSemana(data: Date) {
  const d = new Date(data);
  const diaSemana = d.getDay(); // 0=domingo
  const offsetParaSegunda = diaSemana === 0 ? -6 : 1 - diaSemana;
  d.setDate(d.getDate() + offsetParaSegunda);
  d.setHours(0, 0, 0, 0);
  return d;
}

function limitesDoPeriodo(visao: Visao, refData: Date) {
  if (visao === 'dia') {
    const inicio = new Date(refData);
    inicio.setHours(0, 0, 0, 0);
    const fim = new Date(refData);
    fim.setHours(23, 59, 59, 999);
    return { inicio, fim };
  }
  const inicio = inicioDaSemana(refData);
  const fim = new Date(inicio);
  fim.setDate(fim.getDate() + 6);
  fim.setHours(23, 59, 59, 999);
  return { inicio, fim };
}

export default function Agenda() {
  const { usuario } = useAuth();
  const [visao, setVisao] = useState<Visao>('semana');
  const [refData, setRefData] = useState(new Date());
  const [profissionais, setProfissionais] = useState<Profissional[]>([]);
  const [filtroIds, setFiltroIds] = useState<number[] | null>(null); // null = todos
  const [agendamentos, setAgendamentos] = useState<Agendamento[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [sidepanelAberto, setSidepanelAberto] = useState(false);
  const [agendamentoSelecionadoId, setAgendamentoSelecionadoId] = useState<number | null>(null);
  const [recarregar, setRecarregar] = useState(0);
  const [resumoHoje, setResumoHoje] = useState<ResumoHoje | null>(null);
  const [horarios, setHorarios] = useState<HorarioDia[]>([]);
  // "Fechar horário": undefined = closed; otherwise who/which day it opens on.
  const [avisoMover, setAvisoMover] = useState<string | null>(null);

  // Arrastar e soltar na visão do dia: remarca pelo mesmo endpoint da edição,
  // que recusa conflito de horário, de pausa ou de recurso físico (409).
  const moverAgendamento = async (id: number, profissionalId: number, novoInicio: Date) => {
    const atual = agendamentos.find((a) => a.id === id);
    if (atual && new Date(atual.inicio).getTime() === novoInicio.getTime() && atual.profissional.id === profissionalId) return;
    setAvisoMover(null);
    try {
      await api.put(`/agendamentos/${id}`, { inicio: novoInicio.toISOString(), ...(atual?.profissional.id !== profissionalId ? { profissionalId } : {}) });
      setRecarregar((n) => n + 1);
    } catch (e) {
      setAvisoMover((e as { response?: { data?: { error?: string } } })?.response?.data?.error ?? 'Não foi possível remarcar para esse horário.');
    }
  };
  const [fecharHorario, setFecharHorario] = useState<{ profissionalId: number | null; data?: string } | undefined>();
  // Until staff navigate themselves, the first load of the hours may move
  // the Agenda off a today nobody works (see diaInicialDaAgenda).
  const navegouRef = useRef(false);

  const { inicio, fim } = useMemo(() => limitesDoPeriodo(visao, refData), [visao, refData]);

  useEffect(() => {
    api.get<ResumoHoje | null>('/agendamentos/resumo-hoje').then((res) => setResumoHoje(res.data));
  }, [recarregar]);

  // Loaded together: a profissional working their own hours keeps a day
  // the salão is closed open in the Agenda (diaInicialDaAgenda).
  useEffect(() => {
    Promise.all([api.get<HorarioDia[]>('/horarios'), api.get<Profissional[]>('/profissionais')]).then(
      ([resHorarios, resProfissionais]) => {
        setHorarios(resHorarios.data);
        setProfissionais(resProfissionais.data);
        if (!navegouRef.current) {
          navegouRef.current = true;
          setRefData(diaInicialDaAgenda(new Date(), resHorarios.data, resProfissionais.data));
        }
      }
    );
  }, [recarregar]);

  useEffect(() => {
    setCarregando(true);
    api
      .get<Agendamento[]>('/agendamentos', { params: { inicio: inicio.toISOString(), fim: fim.toISOString() } })
      .then((res) => setAgendamentos(res.data))
      .finally(() => setCarregando(false));
  }, [inicio, fim, recarregar]);

  const profissionaisVisiveis =
    filtroIds === null ? profissionais : profissionais.filter((p) => filtroIds.includes(p.id));

  const navegar = (direcao: -1 | 1) => {
    navegouRef.current = true;
    const nova = new Date(refData);
    nova.setDate(nova.getDate() + direcao * (visao === 'dia' ? 1 : 7));
    setRefData(nova);
  };

  const rotuloPeriodo =
    visao === 'dia'
      ? formatDataLonga(refData)
      : `${inicio.getDate()} - ${fim.getDate()} de ${fim.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' })}`;

  // A profissional only in their own agenda, when the gestor allowed it.
  const minhaAgendaId = usuario?.papel === 'profissional' && usuario.podeAgendar ? usuario.profissionalId : undefined;
  const podeCriar = usuario?.papel === 'gestor' || usuario?.papel === 'recepcao' || minhaAgendaId !== undefined;
  // A profissional closes their own hours, the gestor anyone's.
  const podeFechar = usuario?.papel === 'gestor' || usuario?.papel === 'profissional';
  const abrirFechar = podeFechar
    ? (profissionalId: number | null, data?: Date) =>
        setFecharHorario({ profissionalId, data: data ? paraDataISO(data) : undefined })
    : undefined;

  return (
    <div className="space-y-6 p-4 sm:p-8">
      {resumoHoje && <ResumoParaVoce resumo={resumoHoje} />}
      {resumoHoje && usuario?.papel === 'profissional' && <AvisarAtraso />}

      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-800">Agenda</h1>
          <p className="text-sm capitalize text-slate-500">{rotuloPeriodo}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex overflow-hidden rounded border border-slate-300">
            <button
              onClick={() => navegar(-1)}
              className="px-3 py-1.5 text-sm text-slate-600 hover:bg-slate-100"
              aria-label="Período anterior"
            >
              &lt;
            </button>
            <button
              onClick={() => {
                navegouRef.current = true;
                setRefData(new Date());
              }}
              className="border-x border-slate-300 px-3 py-1.5 text-sm font-medium text-slate-600 hover:bg-slate-100"
            >
              Hoje
            </button>
            <button
              onClick={() => navegar(1)}
              className="px-3 py-1.5 text-sm text-slate-600 hover:bg-slate-100"
              aria-label="Próximo período"
            >
              &gt;
            </button>
          </div>

          <div className="flex overflow-hidden rounded border border-slate-300">
            <button
              onClick={() => setVisao('semana')}
              className={`px-3 py-1.5 text-sm font-medium ${visao === 'semana' ? 'bg-slate-800 text-white' : 'text-slate-600 hover:bg-slate-100'}`}
            >
              Semana
            </button>
            <button
              onClick={() => setVisao('dia')}
              className={`px-3 py-1.5 text-sm font-medium ${visao === 'dia' ? 'bg-slate-800 text-white' : 'text-slate-600 hover:bg-slate-100'}`}
            >
              Dia
            </button>
          </div>

          <ProfessionalFilter profissionais={profissionais} selecionados={filtroIds} onChange={setFiltroIds} />

          <button
            onClick={() => setRecarregar((n) => n + 1)}
            className="rounded border border-slate-300 px-3 py-1.5 text-sm font-medium text-slate-600 hover:bg-slate-100"
          >
            Atualizar
          </button>

          {podeFechar && (
            <button
              onClick={() => abrirFechar!(null)}
              className="rounded border border-slate-300 px-3 py-1.5 text-sm font-medium text-slate-600 hover:bg-slate-100"
            >
              Fechar horário
            </button>
          )}

          {podeCriar && (
            <button
              onClick={() => setSidepanelAberto(true)}
              className="rounded bg-slate-800 px-3 py-1.5 text-sm font-medium text-white hover:bg-slate-700"
            >
              + Novo agendamento
            </button>
          )}
        </div>
      </div>

      <div>
        {carregando ? (
          <p className="text-sm text-slate-500">Carregando...</p>
        ) : visao === 'semana' ? (
          <WeekGrid
            inicioSemana={inicio}
            profissionais={profissionaisVisiveis}
            agendamentos={agendamentos}
            horarios={horarios}
            onSelecionar={setAgendamentoSelecionadoId}
            onBloqueio={abrirFechar}
          />
        ) : (
          <DayGrid
            dia={refData}
            profissionais={profissionaisVisiveis}
            agendamentos={agendamentos}
            horarios={horarios}
            onSelecionar={setAgendamentoSelecionadoId}
            onBloqueio={abrirFechar}
            onMover={usuario?.papel === 'gestor' || usuario?.papel === 'recepcao' ? moverAgendamento : undefined}
          />
        )}
        {avisoMover && <p className="mt-2 rounded bg-amber-50 px-3 py-2 text-sm text-amber-800">{avisoMover}</p>}
      </div>

      {fecharHorario && (
        <HorariosFechadosModal
          profissionais={profissionais}
          meuProfissionalId={usuario?.papel === 'profissional' ? 'me' : null}
          profissionalInicialId={fecharHorario.profissionalId}
          dataInicial={fecharHorario.data}
          onClose={() => setFecharHorario(undefined)}
          onMudou={() => setRecarregar((n) => n + 1)}
        />
      )}

      {sidepanelAberto && (
        <SidepanelAgendamento
          meuProfissionalId={minhaAgendaId}
          onClose={() => setSidepanelAberto(false)}
          onCriado={() => {
            setSidepanelAberto(false);
            setRecarregar((n) => n + 1);
          }}
        />
      )}

      {agendamentoSelecionadoId && (
        <DetalheModal
          agendamentoId={agendamentoSelecionadoId}
          onClose={() => setAgendamentoSelecionadoId(null)}
          onAtualizado={() => {
            setAgendamentoSelecionadoId(null);
            setRecarregar((n) => n + 1);
          }}
          onListaAtualizada={() => setRecarregar((n) => n + 1)}
        />
      )}
    </div>
  );
}
