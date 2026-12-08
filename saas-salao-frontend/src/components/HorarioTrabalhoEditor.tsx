import { useEffect, useState } from 'react';
import { api } from '../services/api';

export interface HorarioTrabalhoDia {
  diaSemana: number; // 0 = domingo
  trabalha: boolean;
  inicio: string | null; // "HH:MM" or "HH:MM:SS"
  fim: string | null;
}

interface HorarioSalaoDia {
  diaSemana: number;
  aberto: boolean;
  abertura: string | null;
  fechamento: string | null;
}

interface HorariosResposta {
  profissionalId: number;
  personalizado: boolean;
  horarios: HorarioTrabalhoDia[];
  salao: HorarioSalaoDia[];
}

interface Props {
  profissionalId: number | 'me';
}

// Monday-first, like the Agenda's week view.
const ORDEM_DIAS = [1, 2, 3, 4, 5, 6, 0];
const DIAS = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];

function hhmm(valor: string | null) {
  return valor ? valor.slice(0, 5) : '';
}

// Weekly working hours for one profissional — used by the profissional
// themself (Meus horários) and by the gestor (Horários). Bookable
// time is these hours clipped to the salão's opening hours.
export default function HorarioTrabalhoEditor({ profissionalId }: Props) {
  const [dados, setDados] = useState<HorariosResposta | null>(null);
  const [horarios, setHorarios] = useState<HorarioTrabalhoDia[]>([]);
  const [salvando, setSalvando] = useState(false);
  const [mensagem, setMensagem] = useState<string | null>(null);

  const carregar = () => {
    setDados(null);
    api.get<HorariosResposta>(`/profissionais/${profissionalId}/horarios`).then((res) => {
      setDados(res.data);
      setHorarios(res.data.horarios.map((h) => ({ ...h, inicio: hhmm(h.inicio), fim: hhmm(h.fim) })));
    });
  };

  useEffect(() => {
    setMensagem(null);
    carregar();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profissionalId]);

  const atualizarDia = (diaSemana: number, mudanca: Partial<HorarioTrabalhoDia>) => {
    setHorarios((atual) => atual.map((h) => (h.diaSemana === diaSemana ? { ...h, ...mudanca } : h)));
  };

  const salvar = async () => {
    setSalvando(true);
    setMensagem(null);
    try {
      await api.put(`/profissionais/${profissionalId}/horarios`, { horarios });
      setMensagem('Horário salvo com sucesso.');
      carregar();
    } catch (err: any) {
      setMensagem(err?.response?.data?.error ?? 'Não foi possível salvar. Tente novamente.');
    } finally {
      setSalvando(false);
    }
  };

  const usarHorarioDoSalao = async () => {
    setSalvando(true);
    setMensagem(null);
    try {
      await api.delete(`/profissionais/${profissionalId}/horarios`);
      setMensagem('Voltou a seguir o horário do salão.');
      carregar();
    } catch {
      setMensagem('Não foi possível redefinir. Tente novamente.');
    } finally {
      setSalvando(false);
    }
  };

  if (!dados) {
    return <div className="text-sm text-slate-500">Carregando...</div>;
  }

  const invalido = horarios.some((h) => h.trabalha && (!h.inicio || !h.fim || h.inicio >= h.fim));

  return (
    <div>
      <p className="text-xs text-slate-500">
        {dados.personalizado
          ? 'Horário personalizado. Clientes podem ser agendados dentro destes horários, mesmo fora do funcionamento do salão ou em dias em que ele está fechado.'
          : 'Ainda segue o horário de funcionamento do salão. Ajuste os dias e horários abaixo e salve para personalizar.'}
      </p>

      <div className="mt-3 max-w-2xl divide-y divide-slate-100 rounded-lg bg-white shadow-sm">
        {ORDEM_DIAS.map((diaSemana) => {
          const h = horarios.find((x) => x.diaSemana === diaSemana);
          if (!h) return null;
          const salao = dados.salao.find((s) => s.diaSemana === diaSemana);
          const salaoAberto = salao?.aberto ?? false;
          const foraDoSalao =
            h.trabalha &&
            salaoAberto &&
            !!h.inicio &&
            !!h.fim &&
            (h.inicio < hhmm(salao!.abertura) || h.fim > hhmm(salao!.fechamento));

          return (
            <div key={diaSemana} className="flex flex-wrap items-center gap-x-4 gap-y-1 p-4">
              <label className="flex w-40 shrink-0 items-center gap-2 text-sm font-medium text-slate-700">
                <input
                  type="checkbox"
                  checked={h.trabalha}
                  onChange={(e) =>
                    atualizarDia(diaSemana, {
                      trabalha: e.target.checked,
                      inicio: h.inicio || hhmm(salao?.abertura ?? null) || '09:00',
                      fim: h.fim || hhmm(salao?.fechamento ?? null) || '19:00',
                    })
                  }
                />
                {DIAS[diaSemana]}
              </label>

              {h.trabalha ? (
                <div className="flex items-center gap-2 text-sm text-slate-600">
                  <input
                    type="time"
                    aria-label={`Início ${DIAS[diaSemana]}`}
                    value={h.inicio ?? ''}
                    onChange={(e) => atualizarDia(diaSemana, { inicio: e.target.value })}
                    className="rounded border border-slate-300 px-2 py-1 text-sm focus:border-slate-500 focus:outline-none"
                  />
                  <span>até</span>
                  <input
                    type="time"
                    aria-label={`Fim ${DIAS[diaSemana]}`}
                    value={h.fim ?? ''}
                    onChange={(e) => atualizarDia(diaSemana, { fim: e.target.value })}
                    className="rounded border border-slate-300 px-2 py-1 text-sm focus:border-slate-500 focus:outline-none"
                  />
                </div>
              ) : (
                <span className="text-sm text-slate-400">Folga</span>
              )}

              <span className="ml-auto text-xs text-slate-400">
                {!salaoAberto
                  ? 'Salão fechado'
                  : `Salão: ${hhmm(salao!.abertura)}–${hhmm(salao!.fechamento)}`}
              </span>
              {h.trabalha && !salaoAberto && (
                <p className="w-full text-xs text-slate-500">O salão está fechado neste dia, mas este horário fica disponível para agendamento.</p>
              )}
              {foraDoSalao && (
                <p className="w-full text-xs text-slate-500">
                  Além do funcionamento do salão: o horário todo fica disponível para agendamento.
                </p>
              )}
            </div>
          );
        })}
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-3">
        <button
          onClick={salvar}
          disabled={salvando || invalido}
          className="rounded bg-slate-800 px-4 py-2 text-sm font-medium text-white hover:bg-slate-700 disabled:opacity-50"
        >
          {salvando ? 'Salvando...' : 'Salvar horário'}
        </button>
        {dados.personalizado && (
          <button
            onClick={usarHorarioDoSalao}
            disabled={salvando}
            className="rounded border border-slate-300 px-4 py-2 text-sm font-medium text-slate-600 hover:bg-slate-50 disabled:opacity-50"
          >
            Usar horário do salão
          </button>
        )}
        {invalido && <span className="text-sm text-red-600">O início de cada dia deve ser antes do fim.</span>}
        {mensagem && <span className="text-sm text-slate-500">{mensagem}</span>}
      </div>
    </div>
  );
}
