import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../contexts/AuthContext';
import { formatEsperaDesde } from '../../utils/format';
import { DashboardData } from './types';

const COR_GOOD = '#0ca30c';
const COR_CRITICAL = '#d03b3b';

interface Props {
  dados: DashboardData['saudeBot'];
}

export default function SaudeBot({ dados }: Props) {
  const navigate = useNavigate();
  const { usuario } = useAuth();
  // Configurações (where the status is recorded) is gestor-only.
  const podeConfigurar = usuario?.papel === 'gestor';

  return (
    <div className="rounded-lg bg-white p-5 shadow-sm">
      <h2 className="text-sm font-medium text-slate-600">Saúde do bot</h2>

      <div className="mt-3 flex items-center gap-2">
        <span
          className="h-2.5 w-2.5 rounded-full"
          style={{ backgroundColor: dados.conectado ? COR_GOOD : COR_CRITICAL }}
        />
        <span className="text-sm font-medium text-slate-800">
          {dados.conectado ? 'Conectado' : 'Desconectado'}
        </span>
        {dados.telefone && <span className="text-xs text-slate-400">{dados.telefone}</span>}
      </div>

      <p className="mt-2 text-sm text-slate-600">
        {dados.agendamentosCriadosHoje} agendamento(s) criado(s) pelo bot hoje
      </p>

      {!dados.conectado && (
        <p className="mt-2 text-xs" style={{ color: COR_CRITICAL }}>
          Sem WhatsApp ativo, novos clientes não conseguem agendar pelo bot.
        </p>
      )}

      {/* No live integration: the status is recorded by hand, so show its age. */}
      <p className="mt-2 text-xs text-slate-400">
        {dados.atualizadoEm ? `Status informado ${formatEsperaDesde(dados.atualizadoEm)}` : 'Status ainda não informado'}
      </p>

      {podeConfigurar && (
        <button
          onClick={() => navigate('/configuracoes#whatsapp')}
          className="mt-4 w-full rounded border border-slate-300 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
        >
          Configurar
        </button>
      )}
    </div>
  );
}
