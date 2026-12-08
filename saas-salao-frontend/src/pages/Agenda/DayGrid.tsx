import { Agendamento, HorarioDia, Profissional, bloqueiosDoDia, janelaDoProfissional } from './types';
import { formatHora } from '../../utils/format';

interface Props {
  dia: Date;
  profissionais: Profissional[];
  agendamentos: Agendamento[];
  horarios: HorarioDia[];
  onSelecionar: (id: number) => void;
  // Set for whoever may close/reopen hours: clicking a "Fechado" block opens it.
  onBloqueio?: (profissionalId: number, dia: Date) => void;
  // Arrastar e soltar: remarca (horário e/ou profissional). O backend
  // recusa com 409 se o novo horário conflitar (trava de conflito).
  onMover?: (agendamentoId: number, profissionalId: number, inicio: Date) => void;
}

const PASSO_MIN = 15;

// Horários fechados (lunch, a break): red hatching, unlike the grey of
// "outside their hours".
export const FECHADO_FUNDO = 'repeating-linear-gradient(135deg, #fee2e2, #fee2e2 5px, #fff1f2 5px, #fff1f2 10px)';

function minutosDoDia(data: Date) {
  return data.getHours() * 60 + data.getMinutes();
}

export default function DayGrid({ dia, profissionais, agendamentos, horarios, onSelecionar, onBloqueio, onMover }: Props) {
  const horario = horarios.find((h) => h.diaSemana === dia.getDay());
  const fechado = !horario?.aberto || !horario.abertura || !horario.fechamento;

  const doDiaTodos = agendamentos.filter(
    (a) => a.status !== 'cancelado' && new Date(a.inicio).toDateString() === dia.toDateString()
  );
  // A profissional's own hours can run before opening, after closing or on
  // a day the salão is closed — they're bookable then too.
  const janelas = profissionais.map((p) => janelaDoProfissional(p, dia.getDay(), horarios));
  const alguemTrabalha = janelas.some((j) => j !== null);

  // A closed day with nobody working and nothing booked is just "Fechado.".
  // Anything booked on it, or outside the salão's hours, still shows: the
  // grid stretches to cover it instead of hiding it (an agendamento after
  // closing used to be positioned past the right edge and vanish).
  if (fechado && !alguemTrabalha && doDiaTodos.length === 0) {
    return (
      <div className="rounded-lg bg-white p-8 text-center text-sm text-slate-400 shadow-sm">
        Fechado.
      </div>
    );
  }

  let aberturaHora = fechado ? 24 : Number(horario!.abertura!.split(':')[0]);
  let fechamentoHora = fechado ? 0 : Number(horario!.fechamento!.split(':')[0]);
  for (const j of janelas) {
    if (!j) continue;
    aberturaHora = Math.min(aberturaHora, Math.floor(j.inicio / 60));
    fechamentoHora = Math.max(fechamentoHora, Math.ceil(j.fim / 60));
  }
  for (const a of doDiaTodos) {
    aberturaHora = Math.min(aberturaHora, new Date(a.inicio).getHours());
    fechamentoHora = Math.max(fechamentoHora, Math.ceil(minutosDoDia(new Date(a.fim)) / 60));
  }
  fechamentoHora = Math.min(24, Math.max(fechamentoHora, aberturaHora + 1));
  const inicioMin = aberturaHora * 60;
  const fimMin = fechamentoHora * 60;
  const totalMin = fimMin - inicioMin;
  const horas = Array.from({ length: fechamentoHora - aberturaHora + 1 }, (_, i) => aberturaHora + i);

  if (profissionais.length === 0) {
    return <p className="text-sm text-slate-500">Nenhum profissional para exibir.</p>;
  }

  return (
    <div className="overflow-x-auto rounded-lg bg-white shadow-sm">
      {fechado && (
        <p className="border-b border-slate-100 px-4 py-2 text-xs font-medium text-slate-500">
          {alguemTrabalha
            ? 'Salão fechado neste dia — atende quem tem horário próprio de trabalho.'
            : 'Salão fechado neste dia — os agendamentos abaixo foram marcados mesmo assim.'}
        </p>
      )}
      <div className="min-w-[900px]">
        <div className="flex border-b border-slate-100">
          <div className="sticky left-0 z-10 w-28 shrink-0 border-r border-slate-100 bg-white sm:w-40" />
          <div className="relative flex-1">
            <div className="flex">
              {horas.map((h) => (
                <div key={h} className="flex-1 border-r border-slate-50 py-2 text-center text-xs text-slate-400 last:border-r-0">
                  {String(h).padStart(2, '0')}:00
                </div>
              ))}
            </div>
          </div>
        </div>

        {profissionais.map((p, i) => {
          const doDia = doDiaTodos.filter((a) => a.profissional.id === p.id);

          // Hatch the parts of the day this profissional isn't working.
          const janela = janelas[i];
          const foraDoTurno = janela
            ? [
                { de: inicioMin, ate: janela.inicio },
                { de: janela.fim, ate: fimMin },
              ].filter((f) => f.ate > f.de)
            : [{ de: inicioMin, ate: fimMin }];

          return (
            <div key={p.id} className="flex border-b border-slate-100 last:border-b-0">
              <div className="sticky left-0 z-10 flex w-28 shrink-0 items-center gap-2 border-r border-slate-100 bg-white p-2 sm:w-40">
                <span
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold text-white"
                  style={{ backgroundColor: p.cor }}
                >
                  {p.nome.charAt(0)}
                </span>
                <p className="truncate text-sm font-medium text-slate-700">{p.nome}</p>
              </div>

              <div
                className="relative flex-1"
                style={{ height: 56 }}
                onDragOver={onMover ? (e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; } : undefined}
                onDrop={
                  onMover
                    ? (e) => {
                        e.preventDefault();
                        const id = Number(e.dataTransfer.getData('text/agendamento'));
                        const agarre = Number(e.dataTransfer.getData('text/agarre') || 0);
                        if (!id) return;
                        const r = e.currentTarget.getBoundingClientRect();
                        const bruto = inicioMin + ((e.clientX - r.left) / r.width) * totalMin - agarre;
                        const min = Math.max(inicioMin, Math.round(bruto / PASSO_MIN) * PASSO_MIN);
                        const novo = new Date(dia);
                        novo.setHours(Math.floor(min / 60), min % 60, 0, 0);
                        onMover(id, p.id, novo);
                      }
                    : undefined
                }
              >
                {foraDoTurno.map((f) => (
                  <div
                    key={f.de}
                    className="absolute top-0 flex h-full items-center justify-center text-[10px] font-semibold uppercase text-slate-400"
                    style={{
                      left: `${((f.de - inicioMin) / totalMin) * 100}%`,
                      width: `${((f.ate - f.de) / totalMin) * 100}%`,
                      backgroundImage: 'repeating-linear-gradient(45deg, #f1f5f9, #f1f5f9 6px, #ffffff 6px, #ffffff 12px)',
                    }}
                    title="Fora do horário de trabalho"
                  >
                    {!janela && 'Folga'}
                  </div>
                ))}
                {bloqueiosDoDia(p, dia).map((b) => {
                  const de = Math.max(b.inicioMin, inicioMin);
                  const ate = Math.min(b.fimMin, fimMin);
                  if (ate <= de) return null;
                  const titulo = `Fechado ${b.inicio}–${b.fim}${b.motivo ? ` · ${b.motivo}` : ''}${b.diaSemana !== null ? ' (toda semana)' : ''}`;
                  const estilo = {
                    left: `${((de - inicioMin) / totalMin) * 100}%`,
                    width: `${((ate - de) / totalMin) * 100}%`,
                    backgroundImage: FECHADO_FUNDO,
                  };
                  const conteudo = (
                    <span className="block truncate px-1 text-[10px] font-semibold uppercase text-rose-700">
                      Fechado{b.motivo ? ` · ${b.motivo}` : ''}
                    </span>
                  );
                  return onBloqueio ? (
                    <button
                      key={b.id}
                      type="button"
                      onClick={() => onBloqueio(p.id, dia)}
                      className="absolute top-0 flex h-full items-center justify-center border-x border-rose-200 hover:opacity-80"
                      style={estilo}
                      title={`${titulo} — clique para editar ou reabrir`}
                    >
                      {conteudo}
                    </button>
                  ) : (
                    <div
                      key={b.id}
                      className="absolute top-0 flex h-full items-center justify-center border-x border-rose-200"
                      style={estilo}
                      title={titulo}
                    >
                      {conteudo}
                    </div>
                  );
                })}
                {horas.slice(1, -1).map((h) => (
                  <div
                    key={h}
                    className="absolute top-0 h-full w-px bg-slate-50"
                    style={{ left: `${((h * 60 - inicioMin) / totalMin) * 100}%` }}
                  />
                ))}
                {doDia.map((a) => {
                  const inicioAg = minutosDoDia(new Date(a.inicio));
                  const fimAg = minutosDoDia(new Date(a.fim));
                  const left = Math.max(0, ((inicioAg - inicioMin) / totalMin) * 100);
                  const width = Math.max(2, ((fimAg - inicioAg) / totalMin) * 100);
                  const arrastavel = !!onMover && a.status === 'confirmado';
                  const pausa = a.pausaInicio && a.pausaFim
                    ? { de: minutosDoDia(new Date(a.pausaInicio)), ate: minutosDoDia(new Date(a.pausaFim)) }
                    : null;
                  return (
                    <button
                      key={a.id}
                      draggable={arrastavel}
                      onDragStart={
                        arrastavel
                          ? (e) => {
                              const r = e.currentTarget.getBoundingClientRect();
                              const agarre = ((e.clientX - r.left) / r.width) * (fimAg - inicioAg);
                              e.dataTransfer.setData('text/agendamento', String(a.id));
                              e.dataTransfer.setData('text/agarre', String(Math.round(agarre)));
                              e.dataTransfer.effectAllowed = 'move';
                            }
                          : undefined
                      }
                      onClick={() => onSelecionar(a.id)}
                      className="absolute top-2 h-10 overflow-hidden rounded border-l-2 bg-slate-50 px-1.5 text-left text-xs hover:bg-slate-100"
                      style={{ left: `${left}%`, width: `${width}%`, borderLeftColor: p.cor }}
                      title={`${formatHora(a.inicio)} · ${a.cliente.nome} · ${a.servico.nome}${a.recurso ? ` · ${a.recurso.nome}` : ''}${pausa ? ` · pausa ${formatHora(a.pausaInicio!)}–${formatHora(a.pausaFim!)} (profissional livre)` : ''}${arrastavel ? ' · arraste para remarcar' : ''}${a.origem === 'online' ? ' · agendado online' : a.origem === 'bot' || a.origem === 'whatsapp' ? ' · pelo WhatsApp' : ''}`}
                    >
                      <span className="block truncate font-medium text-slate-700">
                        {formatHora(a.inicio)}
                        {a.origem === 'online' && <span className="ml-1 font-normal text-slate-400">· online</span>}
                        {(a.origem === 'bot' || a.origem === 'whatsapp') && (
                          <span className="ml-1 font-normal text-emerald-600">· WhatsApp</span>
                        )}
                      </span>
                      <span className="block truncate text-slate-500">{a.cliente.nome}</span>
                      {pausa && pausa.ate > pausa.de && (
                        <span
                          aria-hidden
                          className="pointer-events-none absolute inset-y-0 bg-emerald-100/70"
                          style={{
                            left: `${((pausa.de - inicioAg) / (fimAg - inicioAg)) * 100}%`,
                            width: `${((pausa.ate - pausa.de) / (fimAg - inicioAg)) * 100}%`,
                          }}
                        />
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
