import { useState } from 'react';
import { api } from '../../services/api';

// req. §4 "profissional que relatou atraso": the profissional's side of the
// Dashboard's "Atenção agora" delay alert. Re-sending replaces the previous
// report server-side, so "15" then "30" reads as one 30-min delay.
const OPCOES_MINUTOS = [5, 10, 15, 20, 30, 45, 60];

export default function AvisarAtraso() {
  const [minutos, setMinutos] = useState(15);
  const [enviando, setEnviando] = useState(false);
  const [avisado, setAvisado] = useState<number | null>(null);
  const [erro, setErro] = useState(false);

  const enviar = () => {
    setEnviando(true);
    setErro(false);
    api
      .post('/alertas/atrasos', { minutos })
      .then(() => setAvisado(minutos))
      .catch(() => setErro(true))
      .finally(() => setEnviando(false));
  };

  return (
    <div className="flex flex-wrap items-center gap-3 rounded-lg bg-white px-5 py-3 text-sm shadow-sm">
      <span className="text-slate-700">Vai se atrasar? Avise a recepção:</span>
      <select
        aria-label="Minutos de atraso"
        value={minutos}
        onChange={(e) => setMinutos(Number(e.target.value))}
        className="rounded border border-slate-300 px-2 py-1 text-sm"
      >
        {OPCOES_MINUTOS.map((m) => (
          <option key={m} value={m}>
            {m} min
          </option>
        ))}
      </select>
      <button
        onClick={enviar}
        disabled={enviando}
        className="rounded bg-slate-800 px-3 py-1 text-sm font-medium text-white hover:bg-slate-700 disabled:opacity-50"
      >
        Avisar atraso
      </button>
      {avisado !== null && !erro && (
        <span className="text-slate-500">Recepção avisada: atraso de {avisado} min.</span>
      )}
      {erro && <span className="text-red-600">Não foi possível enviar o aviso.</span>}
    </div>
  );
}
