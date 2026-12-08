import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Agendamento } from './types';
import { formatHora } from '../../utils/format';

interface Props {
  agendamentos: Agendamento[];
}

// A proportionally-positioned timeline needs real layout math against
// business hours; this is the simpler version — a chronological list
// with a live "AGORA" divider that moves down the list as appointments
// slip into the past, re-evaluated every minute.
export default function ProximosClientes({ agendamentos }: Props) {
  const [agora, setAgora] = useState(() => new Date());

  useEffect(() => {
    const id = setInterval(() => setAgora(new Date()), 60_000);
    return () => clearInterval(id);
  }, []);

  const ordenados = [...agendamentos]
    .filter((a) => a.status !== 'cancelado')
    .sort((a, b) => new Date(a.inicio).getTime() - new Date(b.inicio).getTime());

  const primeiroFuturoIdx = ordenados.findIndex((a) => new Date(a.inicio) >= agora);

  return (
    <div className="rounded-lg bg-white p-5 shadow-sm">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-medium text-slate-600">Próximos clientes hoje</h2>
        <Link to="/agenda" className="text-xs font-medium text-blue-600 hover:underline">
          Ver agenda
        </Link>
      </div>

      {ordenados.length === 0 ? (
        <p className="mt-3 text-sm text-slate-400">Nenhum agendamento hoje.</p>
      ) : (
        <ul className="mt-3 space-y-1">
          {ordenados.map((a, i) => (
            <div key={a.id}>
              {i === primeiroFuturoIdx && (
                <li className="flex items-center gap-2 py-1 text-xs font-semibold text-blue-600">
                  <span className="h-px flex-1 bg-blue-200" />
                  AGORA — {agora.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}
                  <span className="h-px flex-1 bg-blue-200" />
                </li>
              )}
              <li className="flex items-center gap-3 py-1.5 text-sm">
                <span className="w-12 shrink-0 font-medium text-slate-700">{formatHora(a.inicio)}</span>
                <span
                  className="h-2 w-2 shrink-0 rounded-full"
                  style={{ backgroundColor: a.profissional.cor }}
                />
                <span className="flex-1 truncate text-slate-700">{a.cliente.nome}</span>
                <span className="shrink-0 text-xs text-slate-400">{a.servico.nome}</span>
                <span className="w-24 shrink-0 truncate text-right text-xs text-slate-400">
                  {a.profissional.nome}
                </span>
              </li>
            </div>
          ))}
          {primeiroFuturoIdx === -1 && (
            <li className="flex items-center gap-2 py-1 text-xs font-semibold text-blue-600">
              <span className="h-px flex-1 bg-blue-200" />
              AGORA — {agora.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}
              <span className="h-px flex-1 bg-blue-200" />
            </li>
          )}
        </ul>
      )}
    </div>
  );
}
