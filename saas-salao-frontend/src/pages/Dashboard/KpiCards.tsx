import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { DashboardData } from './types';
import { formatEsperaDesde } from '../../utils/format';
import PixValidacaoModal from './PixValidacaoModal';

const COR_CRITICAL = '#d03b3b';

interface Props {
  kpis: DashboardData['kpis'];
  onAtualizado: () => void;
}

function Card({
  titulo,
  valor,
  alerta,
  onClick,
}: {
  titulo: string;
  valor: number;
  alerta?: string;
  onClick?: () => void;
}) {
  const Tag = onClick ? 'button' : 'div';
  return (
    <Tag
      onClick={onClick}
      className={`rounded-lg bg-white p-4 text-left shadow-sm ${onClick ? 'cursor-pointer hover:shadow-md' : ''}`}
    >
      <p className="text-xs font-medium text-slate-500">{titulo}</p>
      <p className="mt-1 text-2xl font-semibold text-slate-800">{valor}</p>
      {alerta && (
        <p className="mt-1 text-xs font-medium" style={{ color: COR_CRITICAL }}>
          {alerta}
        </p>
      )}
    </Tag>
  );
}

export default function KpiCards({ kpis, onAtualizado }: Props) {
  const [modalAberto, setModalAberto] = useState(false);
  const navigate = useNavigate();

  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
      <Card titulo="Agendamentos hoje" valor={kpis.agendamentosHoje} />
      <Card
        titulo="PIX para validar"
        valor={kpis.pixParaValidar.quantidade}
        alerta={
          kpis.pixParaValidar.maisAntigoEm
            ? `Mais antigo: ${formatEsperaDesde(kpis.pixParaValidar.maisAntigoEm)}`
            : undefined
        }
        onClick={() => setModalAberto(true)}
      />
      <Card
        titulo="Fechamentos pendentes"
        valor={kpis.fechamentosPendentes}
        onClick={() => navigate('/financeiro?aba=fechamentos')}
      />

      {modalAberto && (
        <PixValidacaoModal
          onClose={() => setModalAberto(false)}
          onValidado={onAtualizado}
        />
      )}
    </div>
  );
}
