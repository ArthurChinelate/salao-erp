import { useEffect, useState } from 'react';
import { api } from '../../services/api';
import { Membro, Papel } from './types';
import MembroModal from './MembroModal';
import CampoBusca from '../../components/CampoBusca';
import { buscaCombina } from '../../utils/format';

const PAPEL_LABEL: Record<Papel, string> = {
  gestor: 'Gestor',
  recepcao: 'Recepção',
  profissional: 'Profissional',
};

export default function EquipeSection() {
  const [membros, setMembros] = useState<Membro[] | null>(null);
  const [selecionado, setSelecionado] = useState<Membro | null | undefined>(undefined); // undefined = closed
  const [busca, setBusca] = useState('');

  const carregar = () => {
    api.get<Membro[]>('/equipe').then((res) => setMembros(res.data));
  };

  useEffect(carregar, []);

  const visiveis = (membros ?? []).filter((m) => buscaCombina(busca, m.nome, m.email, PAPEL_LABEL[m.papel]));

  return (
    <div>
      <div className="flex items-center justify-between">
        <p className="text-sm font-medium text-slate-700">Equipe</p>
        <button
          onClick={() => setSelecionado(null)}
          className="rounded bg-slate-800 px-3 py-1.5 text-sm font-medium text-white hover:bg-slate-700"
        >
          + Novo membro
        </button>
      </div>

      {membros !== null && membros.length > 0 && (
        <CampoBusca valor={busca} onChange={setBusca} placeholder="Buscar membro" className="mt-3 w-full sm:w-64" />
      )}

      <div className="mt-3 max-w-2xl divide-y divide-slate-100 rounded-lg bg-white shadow-sm">
        {membros === null ? (
          <p className="p-4 text-sm text-slate-500">Carregando...</p>
        ) : membros.length === 0 ? (
          <p className="p-4 text-sm text-slate-500">Nenhum membro cadastrado.</p>
        ) : visiveis.length === 0 ? (
          <p className="p-4 text-sm text-slate-500">Nenhum membro encontrado.</p>
        ) : (
          visiveis.map((m) => (
            <button
              key={m.id}
              onClick={() => setSelecionado(m)}
              className="flex w-full items-center justify-between gap-3 p-4 text-left hover:bg-slate-50"
            >
              <div className="flex items-center gap-3">
                {m.papel === 'profissional' && (
                  <span className="h-3 w-3 shrink-0 rounded-full" style={{ backgroundColor: m.cor ?? '#64748B' }} />
                )}
                <div>
                  <p className="font-medium text-slate-800">{m.nome}</p>
                  <p className="text-xs text-slate-400">{m.email}</p>
                </div>
              </div>
              <div className="flex items-center gap-3">
                <span className="text-xs font-medium uppercase text-slate-500">{PAPEL_LABEL[m.papel]}</span>
                <span
                  className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${
                    m.ativo ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-200 text-slate-500'
                  }`}
                >
                  {m.ativo ? 'Ativo' : 'Inativo'}
                </span>
              </div>
            </button>
          ))
        )}
      </div>

      {selecionado !== undefined && (
        <MembroModal membro={selecionado} onClose={() => setSelecionado(undefined)} onSalvo={carregar} />
      )}
    </div>
  );
}
