import { useEffect, useState } from 'react';
import { api } from '../../services/api';
import { formatDataCurta, formatHora } from '../../utils/format';
import { Agendamento, ROTULO_ORIGEM } from '../Agenda/types';
import DetalheModal from '../Agenda/DetalheModal';

const ROTULO_STATUS: Record<Agendamento['status'], string> = {
  confirmado: 'Confirmado',
  concluido: 'Concluído',
  cancelado: 'Cancelado',
  nao_compareceu: 'Não compareceu',
};

interface Props {
  // One origem or a comma-separated list ("bot,whatsapp"), passed straight to
  // GET /agendamentos' origem filter.
  origem: string;
  titulo: string;
  descricao: string;
  vazio: string;
  // Bumped by the page to reload (e.g. after booking from Atendimentos).
  atualizar?: number;
}

// Upcoming agendamentos of one origem, so the front desk sees them next to
// the WhatsApp handoff queue: "Agendados pelo site" (origem 'online') and
// "Agendados pelo WhatsApp" (the bot's and the team's). Clicking one opens
// the same detail modal as the Agenda.
export default function AgendadosPorOrigem({ origem, titulo, descricao, vazio, atualizar = 0 }: Props) {
  const [agendamentos, setAgendamentos] = useState<Agendamento[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [selecionadoId, setSelecionadoId] = useState<number | null>(null);
  const [recarregar, setRecarregar] = useState(0);

  useEffect(() => {
    setCarregando(true);
    api
      .get<Agendamento[]>('/agendamentos', { params: { origem, inicio: new Date().toISOString() } })
      .then((res) => setAgendamentos(res.data.filter((a) => a.status !== 'cancelado')))
      .finally(() => setCarregando(false));
  }, [origem, recarregar, atualizar]);

  return (
    <section className="mt-10">
      <h2 className="text-base font-semibold text-slate-800">
        {titulo} ({agendamentos.length})
      </h2>
      <p className="mt-1 text-sm text-slate-500">{descricao}</p>

      <div className="mt-4 overflow-hidden rounded-lg bg-white shadow-sm">
        {carregando ? (
          <p className="p-4 text-sm text-slate-500">Carregando...</p>
        ) : agendamentos.length === 0 ? (
          <p className="p-4 text-sm text-slate-400">{vazio}</p>
        ) : (
          <ul className="divide-y divide-slate-100">
            {agendamentos.map((a) => (
              <li key={a.id}>
                <button
                  onClick={() => setSelecionadoId(a.id)}
                  className="flex w-full flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3 text-left hover:bg-slate-50"
                >
                  <span className="w-32 shrink-0 whitespace-nowrap text-sm font-medium text-slate-700">
                    {formatDataCurta(new Date(a.inicio))} · {formatHora(a.inicio)}
                  </span>
                  <span className="min-w-[10rem] flex-1">
                    <span className="block text-sm font-medium text-slate-800">{a.cliente.nome}</span>
                    <span className="block text-xs text-slate-500">{a.servico.nome}</span>
                  </span>
                  <span className="flex items-center gap-1.5 text-xs text-slate-600">
                    <span className="h-2 w-2 rounded-full" style={{ backgroundColor: a.profissional.cor }} />
                    {a.profissional.nome}
                  </span>
                  {origem.includes(',') && (
                    <span className="text-xs text-slate-400">{ROTULO_ORIGEM[a.origem]}</span>
                  )}
                  <span className="text-xs text-slate-400">{ROTULO_STATUS[a.status]}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      {selecionadoId && (
        <DetalheModal
          agendamentoId={selecionadoId}
          onClose={() => setSelecionadoId(null)}
          onAtualizado={() => {
            setSelecionadoId(null);
            setRecarregar((n) => n + 1);
          }}
          onListaAtualizada={() => setRecarregar((n) => n + 1)}
        />
      )}
    </section>
  );
}
