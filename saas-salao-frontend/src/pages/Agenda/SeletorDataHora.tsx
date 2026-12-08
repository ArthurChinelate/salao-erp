import { useEffect, useState } from 'react';
import { api } from '../../services/api';

interface Props {
  // Several ids = one atendimento with those serviços back to back: only
  // starts with room for all of them are offered.
  servicoId: number | number[] | null;
  // One per serviço when different profissionais do them (same order as
  // servicoId); simultaneo starts them together instead of one after the other.
  profissionalId: number | number[] | null;
  simultaneo?: boolean;
  dataSelecionada: Date | null;
  onSelecionar: (data: Date) => void;
  // The agendamento being remarcado: its own current time counts as free.
  agendamentoId?: number | null;
}

const DIAS_SEMANA = ['D', 'S', 'T', 'Q', 'Q', 'S', 'S'];

function inicioDoMes(data: Date) {
  return new Date(data.getFullYear(), data.getMonth(), 1);
}

export default function SeletorDataHora({
  servicoId,
  profissionalId,
  dataSelecionada,
  onSelecionar,
  agendamentoId = null,
  simultaneo = false,
}: Props) {
  const [mesVisivel, setMesVisivel] = useState(() => inicioDoMes(dataSelecionada ?? new Date()));
  const [diaEscolhido, setDiaEscolhido] = useState<Date | null>(dataSelecionada);
  const [slots, setSlots] = useState<string[]>([]);
  const [motivo, setMotivo] = useState<string | null>(null);
  const [carregandoSlots, setCarregandoSlots] = useState(false);
  const servicoParam = Array.isArray(servicoId) ? servicoId.join(',') : servicoId ? String(servicoId) : '';
  const profissionalParam = Array.isArray(profissionalId)
    ? profissionalId.join(',')
    : profissionalId
      ? String(profissionalId)
      : '';

  useEffect(() => {
    if (!diaEscolhido || !servicoParam || !profissionalParam) {
      setSlots([]);
      return;
    }
    setCarregandoSlots(true);
    const dataStr = `${diaEscolhido.getFullYear()}-${String(diaEscolhido.getMonth() + 1).padStart(2, '0')}-${String(diaEscolhido.getDate()).padStart(2, '0')}`;
    api
      .get<{ slots: string[]; motivo?: string }>('/agendamentos/disponibilidade', {
        params: {
          servicoId: servicoParam,
          profissionalId: Array.isArray(profissionalId) ? profissionalParam : profissionalId,
          data: dataStr,
          ...(agendamentoId ? { agendamentoId } : {}),
          ...(simultaneo ? { simultaneo: 1 } : {}),
        },
      })
      .then((res) => {
        setSlots(res.data.slots);
        setMotivo(res.data.motivo ?? null);
      })
      // Say why instead of a silent "Nenhum horário livre" on every day.
      .catch((e) => {
        setSlots([]);
        setMotivo(e?.response?.data?.error ?? 'Não foi possível carregar os horários.');
      })
      .finally(() => setCarregandoSlots(false));
  }, [diaEscolhido, servicoParam, profissionalParam, agendamentoId, simultaneo]);

  const primeiroDiaSemana = inicioDoMes(mesVisivel).getDay();
  const diasNoMes = new Date(mesVisivel.getFullYear(), mesVisivel.getMonth() + 1, 0).getDate();
  const hoje = new Date();
  hoje.setHours(0, 0, 0, 0);

  const celulas: (Date | null)[] = [
    ...Array(primeiroDiaSemana).fill(null),
    ...Array.from({ length: diasNoMes }, (_, i) => new Date(mesVisivel.getFullYear(), mesVisivel.getMonth(), i + 1)),
  ];

  const selecionarSlot = (slot: string) => {
    if (!diaEscolhido) return;
    const [h, m] = slot.split(':').map(Number);
    const data = new Date(diaEscolhido);
    data.setHours(h, m, 0, 0);
    onSelecionar(data);
  };

  return (
    <div>
      <div className="flex items-center justify-between">
        <button
          type="button"
          onClick={() => setMesVisivel(new Date(mesVisivel.getFullYear(), mesVisivel.getMonth() - 1, 1))}
          className="px-2 text-sm text-slate-500 hover:text-slate-800"
        >
          &lt;
        </button>
        <p className="text-sm font-medium capitalize text-slate-700">
          {mesVisivel.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' })}
        </p>
        <button
          type="button"
          onClick={() => setMesVisivel(new Date(mesVisivel.getFullYear(), mesVisivel.getMonth() + 1, 1))}
          className="px-2 text-sm text-slate-500 hover:text-slate-800"
        >
          &gt;
        </button>
      </div>

      <div className="mt-2 grid grid-cols-7 gap-1 text-center text-xs text-slate-400">
        {DIAS_SEMANA.map((d, i) => (
          <div key={i}>{d}</div>
        ))}
      </div>
      <div className="mt-1 grid grid-cols-7 gap-1">
        {celulas.map((data, i) => {
          if (!data) return <div key={i} />;
          const passado = data < hoje;
          const fechado = data.getDay() === 0;
          const selecionado = diaEscolhido?.toDateString() === data.toDateString();
          return (
            <button
              type="button"
              key={i}
              disabled={passado || fechado}
              onClick={() => setDiaEscolhido(data)}
              className={`rounded py-1.5 text-xs ${
                selecionado
                  ? 'bg-slate-800 font-semibold text-white'
                  : passado || fechado
                    ? 'text-slate-300'
                    : 'text-slate-700 hover:bg-slate-100'
              }`}
            >
              {data.getDate()}
            </button>
          );
        })}
      </div>

      {diaEscolhido && (
        <div className="mt-4">
          <p className="text-xs font-medium text-slate-500">Horários disponíveis</p>
          {!servicoParam || !profissionalParam ? (
            <p className="mt-2 text-xs text-slate-400">Selecione o serviço e o profissional primeiro.</p>
          ) : carregandoSlots ? (
            <p className="mt-2 text-xs text-slate-400">Carregando...</p>
          ) : slots.length === 0 ? (
            <p className="mt-2 text-xs text-slate-400">{motivo ?? 'Nenhum horário livre neste dia.'}</p>
          ) : (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {slots.map((slot) => {
                const selecionado =
                  dataSelecionada &&
                  diaEscolhido.toDateString() === dataSelecionada.toDateString() &&
                  `${String(dataSelecionada.getHours()).padStart(2, '0')}:${String(dataSelecionada.getMinutes()).padStart(2, '0')}` === slot;
                return (
                  <button
                    type="button"
                    key={slot}
                    onClick={() => selecionarSlot(slot)}
                    className={`rounded border px-2 py-1 text-xs font-medium ${
                      selecionado
                        ? 'border-slate-800 bg-slate-800 text-white'
                        : 'border-slate-300 text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    {slot}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
