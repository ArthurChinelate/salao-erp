import { Agendamento, HorarioDia, Profissional, bloqueiosDoDia, janelaDoProfissional } from './types';
import { FECHADO_FUNDO } from './DayGrid';
import { formatHora } from '../../utils/format';

interface Props {
  inicioSemana: Date;
  profissionais: Profissional[];
  agendamentos: Agendamento[];
  horarios: HorarioDia[];
  onSelecionar: (id: number) => void;
  onBloqueio?: (profissionalId: number, dia: Date) => void;
}

const DIAS_ABREV = ['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom'];

function mesmodia(a: Date, b: Date) {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

export default function WeekGrid({ inicioSemana, profissionais, agendamentos, horarios, onSelecionar, onBloqueio }: Props) {
  const dias = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(inicioSemana);
    d.setDate(d.getDate() + i);
    return d;
  });

  const estaFechado = (dia: Date) => !(horarios.find((h) => h.diaSemana === dia.getDay())?.aberto ?? false);
  // Someone with their own hours can work a day the salão is closed.
  const alguemTrabalha = (dia: Date) =>
    profissionais.some((p) => janelaDoProfissional(p, dia.getDay(), horarios) !== null);

  if (profissionais.length === 0) {
    return <p className="text-sm text-slate-500">Nenhum profissional para exibir.</p>;
  }

  return (
    <div className="overflow-x-auto rounded-lg bg-white shadow-sm">
      <div className="grid min-w-[840px] grid-cols-[112px_repeat(7,1fr)] sm:min-w-[900px] sm:grid-cols-[160px_repeat(7,1fr)]">
        {/* Cabeçalho */}
        <div className="sticky left-0 z-10 border-b border-r border-slate-100 bg-white p-2" />
        {dias.map((dia, i) => {
          const fechado = estaFechado(dia);
          return (
            <div
              key={i}
              className="border-b border-r border-slate-100 p-2 text-center last:border-r-0"
              style={
                fechado
                  ? { backgroundImage: 'repeating-linear-gradient(45deg, #f1f5f9, #f1f5f9 6px, #ffffff 6px, #ffffff 12px)' }
                  : undefined
              }
            >
              <p className="text-xs font-medium text-slate-500">{DIAS_ABREV[i]}</p>
              <p className="text-sm font-semibold text-slate-700">{dia.getDate()}</p>
              {fechado && <p className="mt-1 text-[10px] font-semibold uppercase text-slate-400">Fechado</p>}
              {(!fechado || alguemTrabalha(dia)) && (
                <div className="mt-1 flex justify-center gap-0.5">
                  {agendamentos
                    .filter((a) => mesmodia(new Date(a.inicio), dia) && a.status !== 'cancelado')
                    .slice(0, 12)
                    .map((a) => (
                      <span
                        key={a.id}
                        className="h-2 w-0.5 rounded-full"
                        style={{ backgroundColor: a.profissional.cor }}
                        title={`${formatHora(a.inicio)} · ${a.cliente.nome}`}
                      />
                    ))}
                </div>
              )}
            </div>
          );
        })}

        {/* Linhas por profissional */}
        {profissionais.map((p) => (
          <div key={p.id} className="contents">
            <div className="sticky left-0 z-10 flex items-center gap-2 border-b border-r border-slate-100 bg-white p-2">
              <span
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold text-white"
                style={{ backgroundColor: p.cor }}
              >
                {p.nome.charAt(0)}
              </span>
              <div className="min-w-0">
                <p className="truncate text-sm font-medium text-slate-700">{p.nome}</p>
                <p className="text-xs text-slate-400">{p.atendimentosRecentes} atend. (7d)</p>
              </div>
            </div>

            {dias.map((dia, i) => {
              const fechado = estaFechado(dia);
              // Not working that day: their day off, or the salão is closed and
              // they have no hours of their own on it.
              const janela = janelaDoProfissional(p, dia.getDay(), horarios);
              const folga = !fechado && janela === null;
              const doDia = agendamentos
                .filter((a) => a.profissional.id === p.id && mesmodia(new Date(a.inicio), dia) && a.status !== 'cancelado')
                .sort((a, b) => new Date(a.inicio).getTime() - new Date(b.inicio).getTime());

              return (
                <div
                  key={i}
                  className="min-h-[64px] space-y-1 border-b border-r border-slate-100 p-1.5 last:border-r-0"
                  style={
                    janela === null
                      ? { backgroundImage: 'repeating-linear-gradient(45deg, #f8fafc, #f8fafc 6px, #ffffff 6px, #ffffff 12px)' }
                      : undefined
                  }
                >
                  {folga && doDia.length === 0 && (
                    <p className="pt-4 text-center text-[10px] font-semibold uppercase text-slate-400">Folga</p>
                  )}
                  {/* Agendamentos and horários fechados, in time order. */}
                  {[
                    ...doDia.map((a) => ({ chave: `a${a.id}`, min: new Date(a.inicio).getHours() * 60 + new Date(a.inicio).getMinutes(), a })),
                    ...(janela ? bloqueiosDoDia(p, dia) : []).map((b) => ({ chave: `b${b.id}`, min: b.inicioMin, b })),
                  ]
                    .sort((x, y) => x.min - y.min)
                    .map((item) =>
                      'a' in item ? (
                        <button
                          key={item.chave}
                          onClick={() => onSelecionar(item.a.id)}
                          className="block w-full rounded border-l-2 bg-slate-50 px-1.5 py-1 text-left text-xs hover:bg-slate-100"
                          style={{ borderLeftColor: p.cor }}
                        >
                          <span className="font-medium text-slate-700">{formatHora(item.a.inicio)}</span>{' '}
                          <span className="text-slate-600">{item.a.cliente.nome}</span>
                        </button>
                      ) : (
                        <button
                          key={item.chave}
                          type="button"
                          disabled={!onBloqueio}
                          onClick={() => onBloqueio?.(p.id, dia)}
                          className="block w-full rounded border border-rose-200 px-1.5 py-0.5 text-left text-[11px] text-rose-700 enabled:hover:opacity-80 disabled:cursor-default"
                          style={{ backgroundImage: FECHADO_FUNDO }}
                          title={`Fechado ${item.b.inicio}–${item.b.fim}${item.b.motivo ? ` · ${item.b.motivo}` : ''}${item.b.diaSemana !== null ? ' (toda semana)' : ''}`}
                        >
                          <span className="font-semibold">Fechado</span> {item.b.inicio}–{item.b.fim}
                          {item.b.motivo && <span className="block truncate">{item.b.motivo}</span>}
                        </button>
                      )
                    )}
                </div>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}
