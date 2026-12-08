import { useState } from 'react';
import { formatBRL, formatDiaSemanaCurto } from '../../utils/format';

interface Props {
  dados: { data: string; receita: number }[];
}

// Single series (receita) -> one hue, no legend needed. Today gets the
// full-intensity step; other days a muted step of the same ramp, so
// "today" reads as emphasis rather than a second series (req. §2's
// "picos de movimento" framing is about the week, but today is the
// one day with an actionable number).
const COR_HOJE = '#2a78d6';
const COR_OUTRO_DIA = '#9ec5f4';
const COR_BASELINE = '#c3c2b7';
const COR_TEXTO_MUTED = '#898781';

export default function WeeklyChart({ dados }: Props) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const maximo = Math.max(1, ...dados.map((d) => d.receita));
  const hojeISO = new Date().toISOString().slice(0, 10);

  return (
    <div className="rounded-lg bg-white p-5 shadow-sm">
      <h2 className="text-sm font-medium text-slate-600">Receita — últimos 7 dias</h2>
      <div className="mt-6 flex h-36 items-stretch gap-2">
        {dados.map((d, i) => {
          const isHoje = d.data === hojeISO;
          const alturaPct = (d.receita / maximo) * 100;
          return (
            <div
              key={d.data}
              className="relative flex flex-1 flex-col items-center justify-end"
              onMouseEnter={() => setHoverIdx(i)}
              onMouseLeave={() => setHoverIdx(null)}
            >
              {hoverIdx === i && (
                <div className="absolute -top-8 whitespace-nowrap rounded bg-slate-900 px-2 py-1 text-xs text-white">
                  {formatBRL(d.receita)}
                </div>
              )}
              {isHoje && d.receita > 0 && (
                <span className="mb-1 text-xs font-semibold" style={{ color: COR_HOJE }}>
                  {formatBRL(d.receita)}
                </span>
              )}
              <div
                className="w-full max-w-6 rounded-t"
                style={{
                  height: `${Math.max(alturaPct, 2)}%`,
                  backgroundColor: isHoje ? COR_HOJE : COR_OUTRO_DIA,
                }}
              />
            </div>
          );
        })}
      </div>
      <div className="mt-2 flex gap-2 border-t pt-2" style={{ borderColor: COR_BASELINE }}>
        {dados.map((d) => (
          <div key={d.data} className="flex-1 text-center text-xs" style={{ color: COR_TEXTO_MUTED }}>
            {formatDiaSemanaCurto(d.data)}
          </div>
        ))}
      </div>
    </div>
  );
}
