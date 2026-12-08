import { useEffect, useState } from 'react';
import { api } from '../../services/api';
import { Conversa, Contagens } from './types';
import ConversaCard from './ConversaCard';
import AgendadosPorOrigem from './AgendadosPorOrigem';
import SidepanelAgendamento from '../Agenda/SidepanelAgendamento';

type Natureza = 'reclamacao' | 'impasse' | 'outros' | null;
type Ordenar = 'urgencia' | 'espera';

const COR_CRITICAL = '#d03b3b';

export default function Atendimentos() {
  const [busca, setBusca] = useState('');
  const [buscaDebounced, setBuscaDebounced] = useState('');
  const [natureza, setNatureza] = useState<Natureza>(null);
  const [ordenar, setOrdenar] = useState<Ordenar>('urgencia');
  const [conversas, setConversas] = useState<Conversa[]>([]);
  const [contagens, setContagens] = useState<Contagens>({ todos: 0, reclamacao: 0, impasse: 0, outros: 0 });
  const [criticos, setCriticos] = useState(0);
  const [carregando, setCarregando] = useState(true);
  const [recarregar, setRecarregar] = useState(0);
  // "Agendar" on a conversa (that client) or the header button (no client yet).
  const [agendarPara, setAgendarPara] = useState<{ cliente: Conversa['cliente'] | null } | null>(null);
  const [agendadosAtualizados, setAgendadosAtualizados] = useState(0);

  useEffect(() => {
    const id = setTimeout(() => setBuscaDebounced(busca), 250);
    return () => clearTimeout(id);
  }, [busca]);

  useEffect(() => {
    setCarregando(true);
    api
      .get<{ conversas: Conversa[]; contagens: Contagens; criticos: number }>('/conversas', {
        params: { natureza: natureza ?? undefined, busca: buscaDebounced || undefined, ordenar },
      })
      .then((res) => {
        setConversas(res.data.conversas);
        setContagens(res.data.contagens);
        setCriticos(res.data.criticos);
      })
      .finally(() => setCarregando(false));
  }, [natureza, buscaDebounced, ordenar, recarregar]);

  const chips: { label: string; valor: Natureza; contagem: number }[] = [
    { label: 'Todos', valor: null, contagem: contagens.todos },
    { label: 'Reclamação', valor: 'reclamacao', contagem: contagens.reclamacao },
    { label: 'Impasse', valor: 'impasse', contagem: contagens.impasse },
    { label: 'Outros', valor: 'outros', contagem: contagens.outros },
  ];

  return (
    <div className="p-4 sm:p-8">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-slate-800">Atendimentos</h1>
          <p className="mt-1 text-sm text-slate-500">
            Conversas aguardando sua atenção — o bot está pausado para essas clientes.
          </p>
        </div>
        <button
          onClick={() => setAgendarPara({ cliente: null })}
          className="rounded bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-700"
        >
          + Agendamento pelo WhatsApp
        </button>
      </div>

      {criticos > 0 && (
        <div
          className="mt-4 rounded-lg px-4 py-3 text-sm font-medium text-white"
          style={{ backgroundColor: COR_CRITICAL }}
        >
          {criticos} atendimento{criticos > 1 ? 's' : ''} crítico{criticos > 1 ? 's' : ''} — atenção imediata
          necessária
        </div>
      )}

      <div className="mt-5 flex flex-wrap items-center gap-3">
        <input
          value={busca}
          onChange={(e) => setBusca(e.target.value)}
          placeholder="Buscar por nome, telefone ou motivo"
          className="w-full max-w-xs rounded border border-slate-300 px-3 py-2 text-sm focus:border-slate-500 focus:outline-none"
        />

        <div className="flex flex-wrap gap-1.5">
          {chips.map((chip) => (
            <button
              key={chip.label}
              onClick={() => setNatureza(chip.valor)}
              className={`rounded-full px-3 py-1.5 text-xs font-medium ${
                natureza === chip.valor ? 'bg-slate-800 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              {chip.label} ({chip.contagem})
            </button>
          ))}
        </div>

        <select
          value={ordenar}
          onChange={(e) => setOrdenar(e.target.value as Ordenar)}
          className="rounded border border-slate-300 px-3 py-2 text-sm focus:border-slate-500 focus:outline-none"
        >
          <option value="urgencia">Ordenar por urgência</option>
          <option value="espera">Ordenar por tempo de espera</option>
        </select>
      </div>

      <div className="mt-5 space-y-3">
        {carregando ? (
          <p className="text-sm text-slate-500">Carregando...</p>
        ) : conversas.length === 0 ? (
          <p className="text-sm text-slate-400">Nenhum atendimento aguardando no momento.</p>
        ) : (
          conversas.map((c) => (
            <ConversaCard
              key={c.id}
              conversa={c}
              onAssumido={() => setRecarregar((n) => n + 1)}
              onResolvido={() => setRecarregar((n) => n + 1)}
              onDevolvido={() => setRecarregar((n) => n + 1)}
              onAgendar={() => setAgendarPara({ cliente: c.cliente })}
            />
          ))
        )}
      </div>

      <AgendadosPorOrigem
        origem="bot,whatsapp"
        titulo="Agendados pelo WhatsApp"
        descricao="Próximos horários marcados pelo WhatsApp, pelo bot ou pela equipe."
        vazio="Nenhum agendamento pelo WhatsApp por enquanto."
        atualizar={agendadosAtualizados}
      />

      <AgendadosPorOrigem
        origem="online"
        titulo="Agendados pelo site"
        descricao="Próximos horários que as clientes marcaram na página do salão."
        vazio="Nenhum agendamento pelo site por enquanto."
      />

      {agendarPara && (
        <SidepanelAgendamento
          clienteInicial={agendarPara.cliente}
          origemInicial="whatsapp"
          onClose={() => setAgendarPara(null)}
          onCriado={() => {
            setAgendarPara(null);
            setAgendadosAtualizados((n) => n + 1);
            setRecarregar((n) => n + 1);
          }}
        />
      )}
    </div>
  );
}
