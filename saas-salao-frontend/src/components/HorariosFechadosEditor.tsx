import { useEffect, useState } from 'react';
import { api } from '../services/api';
import { paraDataISO, type Bloqueio } from '../pages/Agenda/types';
import { formatHora } from '../utils/format';

interface AtendimentoNoHorario {
  id: number;
  inicio: string;
  fim: string;
  clienteNome: string;
}

interface Props {
  profissionalId: number | 'me';
  // false = recepção: sees the closed times, can't change them.
  podeEditar?: boolean;
  // Called after any change, so the Agenda behind can reload.
  onMudou?: () => void;
  // Pre-fills the form (e.g. the day clicked in the Agenda).
  dataInicial?: string;
}

// Monday-first, like the Agenda's week view.
const ORDEM_DIAS = [1, 2, 3, 4, 5, 6, 0];
const DIAS = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];
const DIAS_ABREV = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];

function formatData(data: string) {
  const [ano, mes, dia] = data.split('-').map(Number);
  return new Date(ano, mes - 1, dia).toLocaleDateString('pt-BR', { weekday: 'short', day: 'numeric', month: 'short' });
}

const inputClass = 'rounded border border-slate-300 px-2 py-1 text-sm focus:border-slate-500 focus:outline-none';

// Horários fechados of one profissional: parts of their working hours closed
// to bookings, every week (lunch every terça 12:00–14:00) or on one day.
// Closed time can't be booked by the recepção, online or by the WhatsApp bot,
// and shows as "Fechado" in the Agenda. Used in Meus horários, Horários
// (gestor, per profissional) and the Agenda's "Fechar horário".
export default function HorariosFechadosEditor({ profissionalId, podeEditar = true, onMudou, dataInicial }: Props) {
  const [bloqueios, setBloqueios] = useState<Bloqueio[] | null>(null);
  const [repetir, setRepetir] = useState<'semana' | 'dia'>(dataInicial ? 'dia' : 'semana');
  const [dias, setDias] = useState<number[]>(() => {
    if (!dataInicial) return [];
    const [ano, mes, dia] = dataInicial.split('-').map(Number);
    return [new Date(ano, mes - 1, dia).getDay()];
  });
  const [data, setData] = useState(dataInicial ?? '');
  const [inicio, setInicio] = useState('12:00');
  const [fim, setFim] = useState('13:00');
  const [motivo, setMotivo] = useState('');
  const [editandoId, setEditandoId] = useState<number | null>(null);
  const [salvando, setSalvando] = useState(false);
  const [mensagem, setMensagem] = useState<string | null>(null);
  const [aviso, setAviso] = useState<AtendimentoNoHorario[]>([]);

  const carregar = () => {
    api.get<Bloqueio[]>(`/profissionais/${profissionalId}/bloqueios`).then((res) => setBloqueios(res.data));
  };

  useEffect(() => {
    setBloqueios(null);
    setMensagem(null);
    setAviso([]);
    setEditandoId(null);
    carregar();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profissionalId]);

  const alternarDia = (d: number) =>
    setDias((atual) => (atual.includes(d) ? atual.filter((x) => x !== d) : [...atual, d]));

  const limparFormulario = () => {
    setEditandoId(null);
    setMotivo('');
  };

  const depoisDeSalvar = (texto: string, atendimentos: AtendimentoNoHorario[]) => {
    setMensagem(texto);
    setAviso(atendimentos);
    limparFormulario();
    carregar();
    onMudou?.();
  };

  const salvar = async (e: React.FormEvent) => {
    e.preventDefault();
    setSalvando(true);
    setMensagem(null);
    setAviso([]);
    try {
      if (editandoId !== null) {
        const res = await api.put<{ atendimentosNoHorario: AtendimentoNoHorario[] }>(
          `/profissionais/${profissionalId}/bloqueios/${editandoId}`,
          { inicio, fim, motivo }
        );
        depoisDeSalvar('Horário fechado atualizado.', res.data.atendimentosNoHorario);
      } else {
        const res = await api.post<{ atendimentosNoHorario: AtendimentoNoHorario[] }>(
          `/profissionais/${profissionalId}/bloqueios`,
          repetir === 'semana'
            ? { diasSemana: dias, inicio, fim, motivo }
            : { data, inicio, fim, motivo }
        );
        depoisDeSalvar('Horário fechado. Ninguém consegue agendar nele.', res.data.atendimentosNoHorario);
      }
    } catch (err: any) {
      setMensagem(err?.response?.data?.error ?? 'Não foi possível salvar. Tente novamente.');
    } finally {
      setSalvando(false);
    }
  };

  const reabrir = async (b: Bloqueio) => {
    setSalvando(true);
    setMensagem(null);
    setAviso([]);
    try {
      await api.delete(`/profissionais/${profissionalId}/bloqueios/${b.id}`);
      if (editandoId === b.id) limparFormulario();
      setMensagem('Horário reaberto para agendamentos.');
      carregar();
      onMudou?.();
    } catch {
      setMensagem('Não foi possível reabrir. Tente novamente.');
    } finally {
      setSalvando(false);
    }
  };

  const editar = (b: Bloqueio) => {
    setEditandoId(b.id);
    setInicio(b.inicio);
    setFim(b.fim);
    setMotivo(b.motivo ?? '');
    setMensagem(null);
    setAviso([]);
  };

  if (!bloqueios) {
    return <div className="text-sm text-slate-500">Carregando...</div>;
  }

  const semanais = bloqueios
    .filter((b) => b.diaSemana !== null)
    .sort((a, b) => ORDEM_DIAS.indexOf(a.diaSemana!) - ORDEM_DIAS.indexOf(b.diaSemana!) || a.inicio.localeCompare(b.inicio));
  const doDia = bloqueios.filter((b) => b.data !== null);
  const editando = bloqueios.find((b) => b.id === editandoId) ?? null;

  const horaInvalida = !inicio || !fim || inicio >= fim;
  const invalido =
    horaInvalida || (editando === null && (repetir === 'semana' ? dias.length === 0 : !data));

  const linha = (b: Bloqueio, rotulo: string) => (
    <li key={b.id} className={`flex flex-wrap items-center gap-x-3 gap-y-1 p-3 ${editandoId === b.id ? 'bg-amber-50' : ''}`}>
      <span className={`w-32 shrink-0 text-sm font-medium text-slate-700 ${b.data ? 'capitalize' : ''}`}>{rotulo}</span>
      <span className="text-sm text-slate-700">
        {b.inicio}–{b.fim}
      </span>
      {b.motivo && <span className="text-sm text-slate-500">· {b.motivo}</span>}
      {podeEditar && (
        <span className="ml-auto flex gap-2">
          <button
            type="button"
            onClick={() => editar(b)}
            disabled={salvando}
            className="rounded border border-slate-300 px-2 py-1 text-xs font-medium text-slate-600 hover:bg-slate-50 disabled:opacity-50"
          >
            Editar
          </button>
          <button
            type="button"
            onClick={() => reabrir(b)}
            disabled={salvando}
            className="rounded border border-emerald-300 px-2 py-1 text-xs font-medium text-emerald-700 hover:bg-emerald-50 disabled:opacity-50"
          >
            Reabrir
          </button>
        </span>
      )}
    </li>
  );

  return (
    <div className="space-y-4">
      {bloqueios.length === 0 ? (
        <p className="text-sm text-slate-500">Nenhum horário fechado. Todo o horário de trabalho está aberto para agendamento.</p>
      ) : (
        <div className="max-w-2xl space-y-3">
          {semanais.length > 0 && (
            <div>
              <p className="mb-1 text-xs font-semibold uppercase text-slate-400">Toda semana</p>
              <ul className="divide-y divide-slate-100 rounded-lg bg-white shadow-sm">
                {semanais.map((b) => linha(b, `Toda ${DIAS[b.diaSemana!].toLowerCase()}`))}
              </ul>
            </div>
          )}
          {doDia.length > 0 && (
            <div>
              <p className="mb-1 text-xs font-semibold uppercase text-slate-400">Só em um dia</p>
              <ul className="divide-y divide-slate-100 rounded-lg bg-white shadow-sm">
                {doDia.map((b) => linha(b, formatData(b.data!)))}
              </ul>
            </div>
          )}
        </div>
      )}

      {podeEditar && (
        <form onSubmit={salvar} className="max-w-2xl space-y-3 rounded-lg border border-slate-200 bg-white p-4">
          <p className="text-sm font-medium text-slate-700">
            {editando
              ? `Editar: ${editando.diaSemana !== null ? `toda ${DIAS[editando.diaSemana].toLowerCase()}` : formatData(editando.data!)}`
              : 'Fechar um horário'}
          </p>

          {!editando && (
            <>
              <div className="flex flex-wrap gap-4 text-sm text-slate-700">
                <label className="flex items-center gap-2">
                  <input type="radio" name="repetir" checked={repetir === 'semana'} onChange={() => setRepetir('semana')} />
                  Toda semana
                </label>
                <label className="flex items-center gap-2">
                  <input type="radio" name="repetir" checked={repetir === 'dia'} onChange={() => setRepetir('dia')} />
                  Só em um dia
                </label>
              </div>

              {repetir === 'semana' ? (
                <div className="flex flex-wrap gap-1.5" role="group" aria-label="Dias da semana">
                  {ORDEM_DIAS.map((d) => (
                    <button
                      key={d}
                      type="button"
                      aria-pressed={dias.includes(d)}
                      onClick={() => alternarDia(d)}
                      className={`rounded-full border px-3 py-1 text-xs font-medium ${
                        dias.includes(d)
                          ? 'border-slate-800 bg-slate-800 text-white'
                          : 'border-slate-300 text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      {DIAS_ABREV[d]}
                    </button>
                  ))}
                </div>
              ) : (
                <input
                  type="date"
                  aria-label="Data"
                  value={data}
                  onChange={(e) => setData(e.target.value)}
                  className={inputClass}
                />
              )}
            </>
          )}

          <div className="flex flex-wrap items-center gap-2 text-sm text-slate-600">
            <span>Fechado das</span>
            <input type="time" aria-label="Início" value={inicio} onChange={(e) => setInicio(e.target.value)} className={inputClass} />
            <span>às</span>
            <input type="time" aria-label="Fim" value={fim} onChange={(e) => setFim(e.target.value)} className={inputClass} />
            <input
              type="text"
              aria-label="Motivo"
              placeholder="Motivo (ex.: Almoço)"
              maxLength={60}
              value={motivo}
              onChange={(e) => setMotivo(e.target.value)}
              className={`${inputClass} min-w-0 flex-1`}
            />
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="submit"
              disabled={salvando || invalido}
              className="rounded bg-slate-800 px-4 py-2 text-sm font-medium text-white hover:bg-slate-700 disabled:opacity-50"
            >
              {salvando ? 'Salvando...' : editando ? 'Salvar alteração' : 'Fechar horário'}
            </button>
            {editando && (
              <button
                type="button"
                onClick={limparFormulario}
                className="rounded border border-slate-300 px-4 py-2 text-sm font-medium text-slate-600 hover:bg-slate-50"
              >
                Cancelar
              </button>
            )}
            {horaInvalida && <span className="text-sm text-red-600">O início deve ser antes do fim.</span>}
          </div>
        </form>
      )}

      {mensagem && <p className="text-sm text-slate-600">{mensagem}</p>}
      {aviso.length > 0 && (
        <div className="max-w-2xl rounded border border-amber-300 bg-amber-50 p-3 text-sm text-amber-800">
          <p className="font-medium">
            {aviso.length === 1 ? 'Já existe 1 atendimento' : `Já existem ${aviso.length} atendimentos`} nesse horário. Eles continuam
            marcados; remarque pela Agenda se precisar:
          </p>
          <ul className="mt-1 list-disc pl-5">
            {aviso.map((a) => (
              <li key={a.id}>
                {formatData(paraDataISO(new Date(a.inicio)))} às {formatHora(a.inicio)} · {a.clienteNome}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
