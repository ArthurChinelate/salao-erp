import { useState } from 'react';
import HorariosFechadosEditor from '../../components/HorariosFechadosEditor';
import { Profissional } from './types';

interface Props {
  // The gestor picks whose hours; a profissional only ever edits their own.
  profissionais: Profissional[];
  meuProfissionalId: number | 'me' | null;
  profissionalInicialId?: number | null;
  dataInicial?: string;
  onClose: () => void;
  onMudou: () => void;
}

// The Agenda's "Fechar horário": close (or reopen) parts of the working
// hours, every week or on one day, without leaving the Agenda.
export default function HorariosFechadosModal({
  profissionais,
  meuProfissionalId,
  profissionalInicialId,
  dataInicial,
  onClose,
  onMudou,
}: Props) {
  const [selecionadoId, setSelecionadoId] = useState<number | null>(profissionalInicialId ?? profissionais[0]?.id ?? null);
  const alvo = meuProfissionalId ?? selecionadoId;

  return (
    <div className="fixed inset-0 z-30 !mt-0 flex items-center justify-center bg-black/30 p-4">
      <div className="modal-caixa rolagem w-full max-w-2xl overflow-y-auto rounded-lg bg-slate-50 p-6 shadow-xl">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold text-slate-800">Horários fechados</h2>
          <button onClick={onClose} className="text-slate-400 hover:text-slate-700" aria-label="Fechar">
            ✕
          </button>
        </div>
        <p className="mt-1 text-sm text-slate-500">
          Feche partes do horário de trabalho, como o almoço de toda terça das 12:00 às 14:00. Ninguém consegue agendar
          nelas: nem a recepção, nem o agendamento online, nem o bot do WhatsApp.
        </p>

        {meuProfissionalId === null && (
          <label className="mt-4 block text-sm">
            <span className="mb-1 block text-xs font-medium text-slate-500">Profissional</span>
            <select
              value={selecionadoId ?? ''}
              onChange={(e) => setSelecionadoId(Number(e.target.value))}
              className="w-full rounded border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 focus:border-slate-500 focus:outline-none sm:w-64"
            >
              {profissionais.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.nome}
                </option>
              ))}
            </select>
          </label>
        )}

        <div className="mt-4">
          {alvo !== null ? (
            <HorariosFechadosEditor key={alvo} profissionalId={alvo} dataInicial={dataInicial} onMudou={onMudou} />
          ) : (
            <p className="text-sm text-slate-500">Nenhum profissional cadastrado.</p>
          )}
        </div>
      </div>
    </div>
  );
}
