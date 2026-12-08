import { ReactNode, useState } from 'react';

// Small hand-built charts (no chart library, like Dashboard/WeeklyChart).
// Colors: categorical slots in fixed order; a single series is always slot 1.
export const CORES = {
  serie1: '#2a78d6',
  serie2: '#eb6834',
  serie3: '#1baf7a',
  serie4: '#eda100',
  grade: '#e1e0d9',
  base: '#c3c2b7',
  muted: '#898781',
  sobe: '#006300',
  desce: '#d03b3b',
};

export function Cartao({ titulo, subtitulo, children }: { titulo: string; subtitulo?: string; children: ReactNode }) {
  return (
    <section className="min-w-0 rounded-lg bg-white p-4 shadow-sm sm:p-5">
      <h2 className="text-sm font-medium text-slate-700">{titulo}</h2>
      {subtitulo && <p className="mt-0.5 text-xs text-slate-500">{subtitulo}</p>}
      <div className="mt-4">{children}</div>
    </section>
  );
}

// Variação contra o período anterior. `menorEMelhor` inverte a cor (ex.:
// taxa de falta). `emPontos` mostra a diferença em pontos percentuais.
export function Variacao({
  atual,
  anterior,
  menorEMelhor = false,
  emPontos = false,
}: {
  atual: number | null;
  anterior: number | null;
  menorEMelhor?: boolean;
  emPontos?: boolean;
}) {
  if (atual === null || anterior === null) return <span className="text-xs text-slate-400">sem comparação</span>;
  let texto: string;
  let diff: number;
  if (emPontos) {
    diff = (atual - anterior) * 100;
    texto = `${Math.abs(diff).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} p.p.`;
  } else {
    if (anterior === 0) return <span className="text-xs text-slate-400">sem base anterior</span>;
    diff = ((atual - anterior) / anterior) * 100;
    texto = `${Math.abs(diff).toLocaleString('pt-BR', { maximumFractionDigits: 0 })}%`;
  }
  // Treat anything that rounds to zero in the label as "no change", so a
  // tiny dip never shows as a red "▼ 0%".
  const casas = emPontos ? 1 : 0;
  if (Math.abs(diff) < 0.5 * 10 ** -casas) return <span className="text-xs text-slate-500">= período anterior</span>;
  const subiu = diff > 0;
  const bom = subiu !== menorEMelhor;
  return (
    <span className="text-xs font-medium" style={{ color: bom ? CORES.sobe : CORES.desce }}>
      {subiu ? '▲' : '▼'} {texto} <span className="font-normal text-slate-500">vs. anterior</span>
    </span>
  );
}

export function Indicador({ rotulo, valor, variacao, dica }: { rotulo: string; valor: string; variacao?: ReactNode; dica?: string }) {
  return (
    <div className="min-w-0 rounded-lg bg-white p-4 shadow-sm" title={dica}>
      <p className="truncate text-xs font-medium text-slate-500">{rotulo}</p>
      <p className="mt-1 text-xl font-semibold text-slate-800 sm:text-2xl">{valor}</p>
      {variacao && <div className="mt-1">{variacao}</div>}
    </div>
  );
}

export function Legenda({ itens }: { itens: { nome: string; cor: string }[] }) {
  return (
    <ul className="mb-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600">
      {itens.map((i) => (
        <li key={i.nome} className="flex items-center gap-1.5">
          <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: i.cor }} />
          {i.nome}
        </li>
      ))}
    </ul>
  );
}

export interface SerieEmpilhada {
  chave: string;
  nome: string;
  cor: string;
}

// Colunas por período (dia/semana), uma ou várias séries empilhadas. Hover
// (ou toque) mostra os valores; rótulos do eixo são espaçados quando há
// muitas colunas.
export function Colunas({
  dados,
  series,
  formatar,
  altura = 'h-40',
}: {
  // rotulo vai no tooltip; rotuloCurto (se houver) no eixo.
  dados: { rotulo: string; rotuloCurto?: string; valores: Record<string, number> }[];
  series: SerieEmpilhada[];
  formatar: (v: number) => string;
  altura?: string;
}) {
  const [ativo, setAtivo] = useState<number | null>(null);
  const totais = dados.map((d) => series.reduce((acc, s) => acc + (d.valores[s.chave] ?? 0), 0));
  const maximo = Math.max(1, ...totais);
  // Longer labels ("Sem. 02/11") get more room between them.
  const rotuloLongo = dados.some((d) => (d.rotuloCurto ?? d.rotulo).length > 6);
  const passoRotulo = Math.max(1, Math.ceil(dados.length / (rotuloLongo ? 6 : 8)));
  const gap = dados.length > 20 ? 'gap-0.5' : 'gap-1.5';

  return (
    <div>
      {series.length > 1 && <Legenda itens={series} />}
      <div className={`relative flex ${altura} items-stretch ${gap} border-b`} style={{ borderColor: CORES.base }}>
        {dados.map((d, i) => {
          const total = totais[i];
          return (
            <div
              key={i}
              className="relative flex min-w-0 flex-1 cursor-default flex-col items-center justify-end"
              onMouseEnter={() => setAtivo(i)}
              onMouseLeave={() => setAtivo(null)}
              onClick={() => setAtivo(ativo === i ? null : i)}
              aria-label={`${d.rotulo}: ${series.map((s) => `${s.nome} ${formatar(d.valores[s.chave] ?? 0)}`).join(', ')}`}
              role="img"
            >
              {ativo === i && (
                <div
                  className={`pointer-events-none absolute bottom-full z-10 mb-1 whitespace-nowrap rounded bg-slate-900 px-2 py-1 text-xs text-white shadow ${
                    i < dados.length / 3 ? 'left-0' : i > (dados.length * 2) / 3 ? 'right-0' : ''
                  }`}
                >
                  <p className="font-medium">{d.rotulo}</p>
                  {series.map((s) => (
                    <p key={s.chave} className="flex items-center gap-1.5">
                      {series.length > 1 && <span className="inline-block h-2 w-2 rounded-sm" style={{ backgroundColor: s.cor }} />}
                      {series.length > 1 ? `${s.nome}: ` : ''}
                      {formatar(d.valores[s.chave] ?? 0)}
                    </p>
                  ))}
                </div>
              )}
              <div
                className={`flex w-full max-w-8 flex-col-reverse gap-[2px] ${ativo === i ? 'opacity-80' : ''}`}
                style={{ height: `${(total / maximo) * 100}%` }}
              >
                {series.map((s, si) => {
                  const v = d.valores[s.chave] ?? 0;
                  if (v <= 0) return null;
                  const ehTopo = series.slice(si + 1).every((o) => (d.valores[o.chave] ?? 0) <= 0);
                  return (
                    <div
                      key={s.chave}
                      className={ehTopo ? 'rounded-t' : ''}
                      style={{ flexGrow: v, flexBasis: 0, minHeight: 2, backgroundColor: s.cor }}
                    />
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
      <div className={`mt-1.5 flex overflow-hidden ${gap}`}>
        {dados.map((d, i) => (
          <div key={i} className="min-w-0 flex-1 text-center text-[10px] sm:text-xs" style={{ color: CORES.muted }}>
            {i % passoRotulo === 0 ? <span className="whitespace-nowrap">{d.rotuloCurto ?? d.rotulo}</span> : null}
          </div>
        ))}
      </div>
    </div>
  );
}

// Ranking: rótulo, barra proporcional e valor. Uma série só (uma cor).
export function BarrasHorizontais({
  itens,
  formatar,
  vazio = 'Sem dados no período.',
  cor = CORES.serie1,
}: {
  itens: { rotulo: string; valor: number; detalhe?: string }[];
  formatar: (v: number) => string;
  vazio?: string;
  cor?: string;
}) {
  if (itens.length === 0) return <p className="text-sm text-slate-500">{vazio}</p>;
  const maximo = Math.max(1, ...itens.map((i) => i.valor));
  return (
    <ul className="space-y-2.5">
      {itens.map((i) => (
        <li key={i.rotulo}>
          <div className="flex items-baseline justify-between gap-3 text-sm">
            <span className="min-w-0 truncate text-slate-700">{i.rotulo}</span>
            <span className="shrink-0 tabular-nums text-slate-800">
              {formatar(i.valor)}
              {i.detalhe && <span className="ml-1 text-xs text-slate-500">{i.detalhe}</span>}
            </span>
          </div>
          <div className="mt-1 h-2 rounded bg-slate-100">
            <div className="h-2 rounded" style={{ width: `${Math.max((i.valor / maximo) * 100, i.valor > 0 ? 1 : 0)}%`, backgroundColor: cor }} />
          </div>
        </li>
      ))}
    </ul>
  );
}

export function TabelaDados({ titulo = 'Ver dados em tabela', children }: { titulo?: string; children: ReactNode }) {
  return (
    <details className="mt-4 text-sm">
      <summary className="cursor-pointer text-xs font-medium text-slate-500 hover:text-slate-700">{titulo}</summary>
      <div className="mt-2 max-h-72 overflow-auto">{children}</div>
    </details>
  );
}
