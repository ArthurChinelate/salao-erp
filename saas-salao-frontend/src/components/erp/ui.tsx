import { ReactNode } from 'react';

// Peças visuais compartilhadas pelas telas do ERP (mesmo visual do restante do sistema).

export const inputCls =
  'min-w-0 rounded border border-slate-300 bg-white px-2 py-1.5 text-sm focus:border-slate-500 focus:outline-none';
export const btnCls =
  'rounded bg-slate-800 px-3 py-1.5 text-sm font-medium text-white hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-50';
export const btnSecCls =
  'rounded border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50';

export function Pagina({ titulo, subtitulo, acoes, children }: { titulo: string; subtitulo?: string; acoes?: ReactNode; children: ReactNode }) {
  return (
    <div className="mx-auto max-w-6xl p-4 md:p-8">
      <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-slate-800">{titulo}</h1>
          {subtitulo && <p className="mt-1 text-sm text-slate-500">{subtitulo}</p>}
        </div>
        {acoes}
      </div>
      {children}
    </div>
  );
}

export function Card({ titulo, children, acoes }: { titulo?: string; children: ReactNode; acoes?: ReactNode }) {
  return (
    <section className="mb-4 rounded-lg bg-white p-4 shadow-sm">
      {(titulo || acoes) && (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          {titulo && <h2 className="font-semibold text-slate-700">{titulo}</h2>}
          {acoes}
        </div>
      )}
      {children}
    </section>
  );
}

export function Abas<T extends string>({ abas, atual, onChange }: { abas: { id: T; label: string }[]; atual: T; onChange: (id: T) => void }) {
  return (
    <div className="mb-4 flex flex-wrap gap-1 border-b border-slate-200" role="tablist">
      {abas.map((a) => (
        <button
          key={a.id}
          role="tab"
          aria-selected={a.id === atual}
          onClick={() => onChange(a.id)}
          className={`-mb-px border-b-2 px-3 py-2 text-sm font-medium ${
            a.id === atual ? 'border-slate-800 text-slate-800' : 'border-transparent text-slate-500 hover:text-slate-700'
          }`}
        >
          {a.label}
        </button>
      ))}
    </div>
  );
}

export function Tabela({ colunas, children, vazio }: { colunas: string[]; children: ReactNode; vazio?: boolean }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm">
        <thead className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-500">
          <tr>
            {colunas.map((c) => (
              <th key={c} className="px-2 py-2 font-medium">
                {c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">{children}</tbody>
      </table>
      {vazio && <p className="py-6 text-center text-sm text-slate-400">Nada por aqui ainda.</p>}
    </div>
  );
}

export function Erro({ msg }: { msg: string | null }) {
  return msg ? <p className="mb-3 rounded bg-red-50 px-3 py-2 text-sm text-red-700">{msg}</p> : null;
}

export function Kpi({ rotulo, valor, tom }: { rotulo: string; valor: string; tom?: 'bom' | 'ruim' }) {
  return (
    <div className="rounded-lg bg-white p-4 shadow-sm">
      <p className="text-xs uppercase tracking-wide text-slate-500">{rotulo}</p>
      <p className={`mt-1 text-xl font-semibold ${tom === 'bom' ? 'text-emerald-700' : tom === 'ruim' ? 'text-red-600' : 'text-slate-800'}`}>{valor}</p>
    </div>
  );
}

export const dataBR = (iso: string | null | undefined) => {
  if (!iso) return '—';
  const d = iso.length === 10 ? new Date(`${iso}T12:00:00`) : new Date(iso);
  return d.toLocaleDateString('pt-BR');
};
export const dataHoraBR = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—';
export const hojeISO = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
export const inicioMesISO = () => hojeISO().slice(0, 8) + '01';
export const fimMesISO = () => {
  const d = new Date();
  const f = new Date(d.getFullYear(), d.getMonth() + 1, 0);
  return `${f.getFullYear()}-${String(f.getMonth() + 1).padStart(2, '0')}-${String(f.getDate()).padStart(2, '0')}`;
};
