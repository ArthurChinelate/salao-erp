import { useEffect, useState } from 'react';
import { api } from '../../services/api';
import HorariosEquipeSection from './HorariosEquipeSection';

interface HorarioDia {
  diaSemana: number; // 0 = domingo
  aberto: boolean;
  abertura: string | null; // "HH:MM:SS"
  fechamento: string | null;
}

const DIAS = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];

function paraInputTime(valor: string | null) {
  return valor ? valor.slice(0, 5) : '';
}

function HorariosFuncionamento() {
  const [horarios, setHorarios] = useState<HorarioDia[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [salvando, setSalvando] = useState(false);
  const [mensagem, setMensagem] = useState<string | null>(null);

  useEffect(() => {
    api
      .get<HorarioDia[]>('/horarios')
      .then((res) => setHorarios(res.data))
      .finally(() => setCarregando(false));
  }, []);

  const atualizarDia = (diaSemana: number, mudanca: Partial<HorarioDia>) => {
    setHorarios((atual) => atual.map((h) => (h.diaSemana === diaSemana ? { ...h, ...mudanca } : h)));
  };

  const salvar = async () => {
    setSalvando(true);
    setMensagem(null);
    try {
      await api.put('/horarios', { horarios });
      setMensagem('Horários salvos com sucesso.');
    } catch {
      setMensagem('Não foi possível salvar. Tente novamente.');
    } finally {
      setSalvando(false);
    }
  };

  if (carregando) {
    return <div className="text-sm text-slate-500">Carregando...</div>;
  }

  return (
    <div>
      <p className="text-sm font-medium text-slate-700">Horário de funcionamento</p>

      <div className="mt-3 max-w-2xl divide-y divide-slate-100 rounded-lg bg-white shadow-sm">
        {horarios
          .slice()
          .sort((a, b) => a.diaSemana - b.diaSemana)
          .map((h) => (
            <div key={h.diaSemana} className="flex flex-wrap items-center gap-x-4 gap-y-1 p-4">
              <label className="flex w-40 shrink-0 items-center gap-2 text-sm font-medium text-slate-700">
                <input
                  type="checkbox"
                  checked={h.aberto}
                  onChange={(e) =>
                    atualizarDia(h.diaSemana, {
                      aberto: e.target.checked,
                      abertura: e.target.checked ? h.abertura ?? '09:00' : h.abertura,
                      fechamento: e.target.checked ? h.fechamento ?? '19:00' : h.fechamento,
                    })
                  }
                />
                {DIAS[h.diaSemana]}
              </label>

              {h.aberto ? (
                <div className="flex items-center gap-2 text-sm text-slate-600">
                  <input
                    type="time"
                    value={paraInputTime(h.abertura)}
                    onChange={(e) => atualizarDia(h.diaSemana, { abertura: e.target.value })}
                    className="rounded border border-slate-300 px-2 py-1 text-sm focus:border-slate-500 focus:outline-none"
                  />
                  <span>até</span>
                  <input
                    type="time"
                    value={paraInputTime(h.fechamento)}
                    onChange={(e) => atualizarDia(h.diaSemana, { fechamento: e.target.value })}
                    className="rounded border border-slate-300 px-2 py-1 text-sm focus:border-slate-500 focus:outline-none"
                  />
                </div>
              ) : (
                <span className="text-sm text-slate-400">Fechado</span>
              )}
            </div>
          ))}
      </div>

      <div className="mt-4 flex items-center gap-3">
        <button
          onClick={salvar}
          disabled={salvando}
          className="rounded bg-slate-800 px-4 py-2 text-sm font-medium text-white hover:bg-slate-700 disabled:opacity-50"
        >
          {salvando ? 'Salvando...' : 'Salvar'}
        </button>
        {mensagem && <span className="text-sm text-slate-500">{mensagem}</span>}
      </div>
    </div>
  );
}

// Salão hours and each profissional's schedule + time per serviço (gestor).
// Was part of Configurações until it got its own sidebar item.
export default function Horarios() {
  return (
    <div className="space-y-8 p-4 sm:p-8">
      <div>
        <h1 className="text-xl font-semibold text-slate-800">Horários</h1>
        <p className="mt-1 text-sm text-slate-500">
          Horário de funcionamento do salão, horário de trabalho e tempo por serviço de cada profissional.
        </p>
      </div>

      <HorariosFuncionamento />
      <HorariosEquipeSection />
    </div>
  );
}
