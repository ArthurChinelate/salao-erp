import { useEffect, useState } from 'react';
import { Navigate } from 'react-router-dom';
import { api } from '../../services/api';
import { useAuth } from '../../contexts/AuthContext';
import { formatBRL, formatDataCurta } from '../../utils/format';
import { ReceitaProfissional } from './types';

const STATUS_LABEL: Record<string, string> = { pendente: 'Pendente', pago: 'Pago' };

function CardsProfissional({ dados }: { dados: ReceitaProfissional }) {
  return (
    <>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="rounded-lg bg-white p-5 shadow-sm">
          <p className="text-xs font-medium text-slate-500">A receber</p>
          <p className="mt-1 text-3xl font-semibold text-amber-600">{formatBRL(dados.pendente)}</p>
        </div>
        <div className="rounded-lg bg-white p-5 shadow-sm">
          <p className="text-xs font-medium text-slate-500">Recebido este mês</p>
          <p className="mt-1 text-3xl font-semibold text-slate-800">{formatBRL(dados.pagoNoMes)}</p>
        </div>
      </div>

      <div className="mt-6 rounded-lg bg-white shadow-sm">
        <div className="border-b border-slate-100 p-4">
          <h2 className="text-sm font-semibold text-slate-800">Histórico</h2>
        </div>
        {dados.historico.length === 0 ? (
          <p className="p-4 text-sm text-slate-500">Nenhuma comissão registrada ainda.</p>
        ) : (
          <ul className="divide-y divide-slate-100">
            {dados.historico.map((h) => (
              <li key={h.id} className="flex items-center justify-between p-4 text-sm">
                <span className="text-slate-500">{formatDataCurta(new Date(h.criadoEm))}</span>
                <span className="font-medium text-slate-800">{formatBRL(Number(h.valor))}</span>
                <span
                  className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${
                    h.status === 'pago' ? 'bg-emerald-100 text-emerald-700' : 'bg-amber-100 text-amber-700'
                  }`}
                >
                  {STATUS_LABEL[h.status]}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </>
  );
}

// The profissional's "Meus repasses". Gestor/recepção's receita and
// comissões live under Financeiro now.
export default function ReceitaPage() {
  const { usuario } = useAuth();
  const ehProfissional = usuario?.papel === 'profissional';
  const [dados, setDados] = useState<ReceitaProfissional | null>(null);
  const [erro, setErro] = useState(false);

  useEffect(() => {
    if (!ehProfissional) return;
    api
      .get<ReceitaProfissional>('/receita')
      .then((res) => setDados(res.data))
      .catch(() => setErro(true));
  }, [ehProfissional]);

  if (!ehProfissional) {
    return <Navigate to="/financeiro" replace />;
  }

  if (erro) {
    return <div className="p-4 sm:p-8 text-sm text-slate-500">Não foi possível carregar a receita.</div>;
  }

  if (!dados) {
    return <div className="p-4 sm:p-8 text-sm text-slate-500">Carregando...</div>;
  }

  return (
    <div className="p-4 sm:p-8">
      <h1 className="text-xl font-semibold text-slate-800">Meus repasses</h1>

      <div className="mt-4">
        <CardsProfissional dados={dados} />
      </div>
    </div>
  );
}
