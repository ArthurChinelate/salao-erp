import { useEffect, useState } from 'react';
import { api } from '../../services/api';
import { useAuth } from '../../contexts/AuthContext';
import { formatBRL, saudacaoPorHorario, dataDeHojeFormatada } from '../../utils/format';
import { DashboardData, Agendamento } from './types';
import WeeklyChart from './WeeklyChart';
import KpiCards from './KpiCards';
import AtencaoAgora from './AtencaoAgora';
import ProximosClientes from './ProximosClientes';
import EstaSemana from './EstaSemana';
import Reengajamento from './Reengajamento';
import SaudeBot from './SaudeBot';

const COR_GOOD = '#0ca30c';
const COR_CRITICAL = '#d03b3b';

function inicioFimDeHoje() {
  const inicio = new Date();
  inicio.setHours(0, 0, 0, 0);
  const fim = new Date();
  fim.setHours(23, 59, 59, 999);
  return { inicio: inicio.toISOString(), fim: fim.toISOString() };
}

export default function Dashboard() {
  const { usuario } = useAuth();
  const [dados, setDados] = useState<DashboardData | null>(null);
  const [agendamentosHoje, setAgendamentosHoje] = useState<Agendamento[]>([]);
  const [erro, setErro] = useState(false);

  const carregar = () => {
    const { inicio, fim } = inicioFimDeHoje();
    Promise.all([
      api.get<DashboardData>('/dashboard'),
      api.get<Agendamento[]>('/agendamentos', { params: { inicio, fim } }),
    ])
      .then(([dashboardRes, agendaRes]) => {
        setDados(dashboardRes.data);
        setAgendamentosHoje(agendaRes.data);
      })
      .catch(() => setErro(true));
  };

  useEffect(carregar, []);

  if (erro) {
    return <div className="p-4 sm:p-8 text-sm text-slate-500">Não foi possível carregar o painel.</div>;
  }

  if (!dados) {
    return <div className="p-4 sm:p-8 text-sm text-slate-500">Carregando...</div>;
  }

  return (
    <div className="space-y-6 p-4 sm:p-8">
      <div>
        <h1 className="text-xl font-semibold text-slate-800">
          {saudacaoPorHorario()}, {usuario?.nome.split(' ')[0]}!
        </h1>
        <p className="text-sm text-slate-500">{dataDeHojeFormatada()}</p>
      </div>

      <div className="rounded-lg bg-white p-5 shadow-sm">
        <p className="text-xs font-medium text-slate-500">Receita prevista hoje</p>
        <div className="mt-1 flex items-baseline gap-3">
          <span className="text-4xl font-semibold text-slate-800">{formatBRL(dados.receitaPrevistaHoje)}</span>
          {dados.crescimentoPercentual !== null && (
            <span
              className="text-sm font-medium"
              style={{ color: dados.crescimentoPercentual >= 0 ? COR_GOOD : COR_CRITICAL }}
            >
              {dados.crescimentoPercentual >= 0 ? '+' : ''}
              {dados.crescimentoPercentual.toFixed(0)}% vs semana passada
            </span>
          )}
        </div>
      </div>

      <WeeklyChart dados={dados.graficoSemanal} />

      <KpiCards kpis={dados.kpis} onAtualizado={carregar} />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <AtencaoAgora dados={dados.atencaoAgora} onAtualizado={carregar} />
        <ProximosClientes agendamentos={agendamentosHoje} />
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <EstaSemana dados={dados.estaSemana} />
        <Reengajamento dados={dados.reengajamento} />
        <SaudeBot dados={dados.saudeBot} />
      </div>
    </div>
  );
}
