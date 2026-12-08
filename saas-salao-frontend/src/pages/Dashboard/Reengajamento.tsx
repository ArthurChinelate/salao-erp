import { useNavigate } from 'react-router-dom';
import { DashboardData } from './types';

const COR_PRIORIDADE: Record<string, string> = {
  alta: '#d03b3b',
  media: '#fab219',
  baixa: '#898781',
};

interface Props {
  dados: DashboardData['reengajamento'];
}

export default function Reengajamento({ dados }: Props) {
  const navigate = useNavigate();

  return (
    <div className="rounded-lg bg-white p-5 shadow-sm">
      <h2 className="text-sm font-medium text-slate-600">Reengajamento</h2>

      <div className="mt-3 flex gap-4 text-xs">
        {(['alta', 'media', 'baixa'] as const).map((p) => (
          <span key={p} className="flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full" style={{ backgroundColor: COR_PRIORIDADE[p] }} />
            <span className="capitalize text-slate-600">{p}</span>
            <span className="font-medium text-slate-800">{dados.porPrioridade[p]}</span>
          </span>
        ))}
      </div>

      <p className="mt-3 text-xs text-slate-400">
        {dados.mensagensEnviadasMes} mensagem(ns) de reengajamento enviada(s) este mês
      </p>

      <ul className="mt-3 space-y-1.5">
        {dados.clientes.slice(0, 5).map((c) => (
          <li key={c.clienteId} className="flex items-center gap-2 text-sm">
            <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: COR_PRIORIDADE[c.prioridade] }} />
            <span className="flex-1 truncate text-slate-700">{c.clienteNome}</span>
            <span className="shrink-0 text-xs text-slate-400">{c.servicoNome}</span>
            <span className="shrink-0 text-xs text-slate-400">{c.diasDesdeUltimaVisita}d</span>
          </li>
        ))}
      </ul>

      <button
        onClick={() => navigate('/reengajamento')}
        disabled={dados.total === 0}
        className="mt-4 w-full rounded bg-slate-800 py-2 text-sm font-medium text-white hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-40"
      >
        Ver {dados.total} cliente(s) vencido(s)
      </button>
    </div>
  );
}
