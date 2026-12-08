import { ResumoHoje } from './types';
import { formatHora } from '../../utils/format';

const COR_CRITICAL = '#d03b3b';

interface Props {
  resumo: ResumoHoje;
}

export default function ResumoParaVoce({ resumo }: Props) {
  if (resumo.total === 0) {
    return null;
  }

  return (
    <div className="rounded-lg bg-white p-5 shadow-sm">
      <div className="flex items-center justify-between">
        <p className="text-sm font-medium text-slate-700">Atendimentos p/ você hoje</p>
        <div className="flex items-center gap-3">
          <span className="text-xs text-slate-500">{resumo.total} no total</span>
          {resumo.criticos > 0 && (
            <span className="text-xs font-semibold" style={{ color: COR_CRITICAL }}>
              {resumo.criticos} CRÍTICO{resumo.criticos > 1 ? 'S' : ''}
            </span>
          )}
        </div>
      </div>

      <ul className="mt-3 divide-y divide-slate-100">
        {resumo.clientes.map((c) => (
          <li key={c.agendamentoId} className="flex items-center justify-between py-2 text-sm">
            <div className="flex items-center gap-2">
              <span className="w-12 shrink-0 font-medium text-slate-600">{formatHora(c.inicio)}</span>
              <span className="text-slate-700">{c.clienteNome}</span>
              <span className="text-slate-400">· {c.servicoNome}</span>
            </div>
            {c.critico && (
              <span className="text-xs font-semibold" style={{ color: COR_CRITICAL }}>
                🔥 CRÍTICO
              </span>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
