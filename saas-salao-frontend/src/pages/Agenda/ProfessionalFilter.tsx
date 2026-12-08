import { useState } from 'react';
import { Profissional } from './types';

interface Props {
  profissionais: Profissional[];
  selecionados: number[] | null; // null = todos
  onChange: (ids: number[] | null) => void;
}

export default function ProfessionalFilter({ profissionais, selecionados, onChange }: Props) {
  const [aberto, setAberto] = useState(false);

  const toggle = (id: number) => {
    const atual = selecionados ?? profissionais.map((p) => p.id);
    const novo = atual.includes(id) ? atual.filter((x) => x !== id) : [...atual, id];
    onChange(novo);
  };

  const rotulo =
    selecionados === null
      ? 'Filtrar'
      : selecionados.length === 1
        ? profissionais.find((p) => p.id === selecionados[0])?.nome ?? 'Filtrar'
        : `${selecionados.length} profissionais`;

  return (
    <div className="relative">
      <button
        onClick={() => setAberto((v) => !v)}
        className="rounded border border-slate-300 px-3 py-1.5 text-sm font-medium text-slate-600 hover:bg-slate-100"
      >
        {rotulo}
      </button>

      {aberto && (
        <>
          <div className="fixed inset-0 z-10" onClick={() => setAberto(false)} />
          <div className="absolute right-0 z-20 mt-1 w-56 rounded-lg border border-slate-200 bg-white p-2 shadow-lg">
            {profissionais.map((p) => {
              const marcado = selecionados === null || selecionados.includes(p.id);
              return (
                <label key={p.id} className="flex items-center gap-2 rounded px-2 py-1.5 text-sm hover:bg-slate-50">
                  <input type="checkbox" checked={marcado} onChange={() => toggle(p.id)} />
                  <span className="h-2 w-2 rounded-full" style={{ backgroundColor: p.cor }} />
                  {p.nome}
                </label>
              );
            })}
            <button
              onClick={() => {
                onChange(null);
                setAberto(false);
              }}
              className="mt-1 w-full rounded px-2 py-1.5 text-left text-xs font-medium text-slate-500 hover:bg-slate-50"
            >
              Limpar
            </button>
          </div>
        </>
      )}
    </div>
  );
}
