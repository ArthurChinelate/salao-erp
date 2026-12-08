import { useEffect, useState } from 'react';
import { api } from '../../services/api';
import HorarioTrabalhoEditor from '../../components/HorarioTrabalhoEditor';
import DuracoesServicoEditor from '../../components/DuracoesServicoEditor';
import HorariosFechadosEditor from '../../components/HorariosFechadosEditor';
import PerfilPublicoEditor from '../../components/PerfilPublicoEditor';
import { ProfissionalResumo } from '../Configuracoes/types';

// Gestor view of each profissional's own working hours and time per
// serviço (each profissional can also edit theirs under "Meus horários" —
// the times only when the gestor allowed it, in Equipe).
export default function HorariosEquipeSection() {
  const [profissionais, setProfissionais] = useState<ProfissionalResumo[] | null>(null);
  const [selecionadoId, setSelecionadoId] = useState<number | null>(null);

  useEffect(() => {
    api.get<ProfissionalResumo[]>('/profissionais').then((res) => {
      setProfissionais(res.data);
      setSelecionadoId(res.data[0]?.id ?? null);
    });
  }, []);

  return (
    <div>
      <p className="text-sm font-medium text-slate-700">Horário de trabalho e tempo por serviço dos profissionais</p>

      {profissionais === null ? (
        <p className="mt-3 text-sm text-slate-500">Carregando...</p>
      ) : profissionais.length === 0 ? (
        <p className="mt-3 text-sm text-slate-500">Nenhum profissional ativo.</p>
      ) : (
        <>
          <div className="mt-3 flex flex-wrap gap-2">
            {profissionais.map((p) => (
              <button
                key={p.id}
                onClick={() => setSelecionadoId(p.id)}
                className={`flex items-center gap-2 rounded-full border px-3 py-1 text-sm ${
                  p.id === selecionadoId
                    ? 'border-slate-800 bg-slate-800 text-white'
                    : 'border-slate-300 text-slate-600 hover:bg-slate-50'
                }`}
              >
                <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: p.cor }} />
                {p.nome}
              </button>
            ))}
          </div>
          {selecionadoId !== null && (
            <div className="mt-3">
              <HorarioTrabalhoEditor profissionalId={selecionadoId} />
              <p className="mt-6 text-sm font-medium text-slate-700">Horários fechados</p>
              <p className="mt-1 text-xs text-slate-500">Partes do horário fechadas para agendamento, como o almoço.</p>
              <div className="mt-2">
                <HorariosFechadosEditor profissionalId={selecionadoId} />
              </div>
              <p className="mt-6 text-sm font-medium text-slate-700">Tempo por serviço</p>
              <div className="mt-2">
                <DuracoesServicoEditor profissionalId={selecionadoId} />
              </div>
              <p className="mt-6 text-sm font-medium text-slate-700">Perfil na página pública</p>
              <p className="mt-1 text-xs text-slate-500">Instagram e bio, mostrados aos clientes junto com a agenda.</p>
              <div className="mt-2">
                <PerfilPublicoEditor profissionalId={selecionadoId} />
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
