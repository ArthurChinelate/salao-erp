import { useEffect, useState } from 'react';
import { api } from '../services/api';
import { buscaCombina } from '../utils/format';
import BuscaServico from './BuscaServico';

interface DuracaoServico {
  servicoId: number;
  nome: string;
  nomeConsulta?: string;
  categoria: string | null;
  duracaoPadrao: number;
  duracaoMinutos: number | null; // null = uses duracaoPadrao
}

interface DuracoesResposta {
  profissionalId: number;
  podeEditar: boolean;
  servicos: DuracaoServico[];
}

interface Props {
  profissionalId: number | 'me';
}

// How long each serviço takes this profissional — used by the profissional
// themself (Meus horários, only when the gestor allowed it) and by the
// gestor (Horários). The Agenda, online booking and the WhatsApp bot
// size their slots with it; blank = the serviço's default time.
export default function DuracoesServicoEditor({ profissionalId }: Props) {
  const [dados, setDados] = useState<DuracoesResposta | null>(null);
  const [valores, setValores] = useState<Record<number, string>>({});
  const [salvando, setSalvando] = useState(false);
  const [mensagem, setMensagem] = useState<string | null>(null);
  const [busca, setBusca] = useState('');

  const carregar = () => {
    setDados(null);
    api.get<DuracoesResposta>(`/profissionais/${profissionalId}/duracoes`).then((res) => {
      setDados(res.data);
      setValores(
        Object.fromEntries(res.data.servicos.map((s) => [s.servicoId, s.duracaoMinutos !== null ? String(s.duracaoMinutos) : '']))
      );
    });
  };

  useEffect(() => {
    setMensagem(null);
    carregar();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profissionalId]);

  if (!dados) {
    return <div className="text-sm text-slate-500">Carregando...</div>;
  }
  if (dados.servicos.length === 0) {
    return <p className="text-sm text-slate-500">Nenhum serviço vinculado a este profissional ainda.</p>;
  }

  // Search only hides rows: every serviço's time is still saved.
  const visiveis = dados.servicos.filter((s) => buscaCombina(busca, s.nome, s.nomeConsulta));
  const invalido = Object.values(valores).some((v) => v !== '' && !(Number.isInteger(Number(v)) && Number(v) >= 1 && Number(v) <= 720));

  const salvar = async () => {
    setSalvando(true);
    setMensagem(null);
    try {
      await api.put(`/profissionais/${profissionalId}/duracoes`, {
        duracoes: dados.servicos.map((s) => ({
          servicoId: s.servicoId,
          duracaoMinutos: valores[s.servicoId] ? Number(valores[s.servicoId]) : null,
        })),
      });
      setMensagem('Tempos salvos com sucesso.');
      carregar();
    } catch (err: any) {
      setMensagem(err?.response?.data?.error ?? 'Não foi possível salvar. Tente novamente.');
    } finally {
      setSalvando(false);
    }
  };

  return (
    <div>
      <p className="text-xs text-slate-500">
        {dados.podeEditar
          ? 'Quanto tempo cada serviço leva. Deixe em branco para usar o tempo padrão do serviço.'
          : 'Quanto tempo cada serviço leva com você. Para ajustar, peça ao gestor para liberar a edição.'}
      </p>

      <div className="mt-3 max-w-2xl sm:max-w-xs">
        <BuscaServico valor={busca} onChange={setBusca} />
      </div>

      <div className="mt-3 max-w-2xl divide-y divide-slate-100 rounded-lg bg-white shadow-sm">
        {visiveis.length === 0 && <p className="p-4 text-sm text-slate-500">Nenhum serviço encontrado.</p>}
        {visiveis.map((s) => {
          const valor = valores[s.servicoId] ?? '';
          return (
            <div key={s.servicoId} className="flex flex-wrap items-center gap-x-4 gap-y-1 p-4">
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium text-slate-700">{s.nome}</p>
                <p className="text-xs text-slate-400">Padrão do serviço: {s.duracaoPadrao} min</p>
              </div>
              {dados.podeEditar ? (
                <label className="flex items-center gap-2 text-sm text-slate-600">
                  <input
                    type="number"
                    min={1}
                    max={720}
                    step={5}
                    inputMode="numeric"
                    aria-label={`Tempo de ${s.nome}`}
                    placeholder={String(s.duracaoPadrao)}
                    value={valor}
                    onChange={(e) => setValores((atual) => ({ ...atual, [s.servicoId]: e.target.value }))}
                    className="w-20 rounded border border-slate-300 px-2 py-1 text-sm focus:border-slate-500 focus:outline-none"
                  />
                  min
                </label>
              ) : (
                <span className="text-sm text-slate-600">{s.duracaoMinutos ?? s.duracaoPadrao} min</span>
              )}
            </div>
          );
        })}
      </div>

      {dados.podeEditar && (
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <button
            onClick={salvar}
            disabled={salvando || invalido}
            className="rounded bg-slate-800 px-4 py-2 text-sm font-medium text-white hover:bg-slate-700 disabled:opacity-50"
          >
            {salvando ? 'Salvando...' : 'Salvar tempos'}
          </button>
          {invalido && <span className="text-sm text-red-600">Use minutos inteiros, de 1 a 720.</span>}
          {mensagem && <span className="text-sm text-slate-500">{mensagem}</span>}
        </div>
      )}
    </div>
  );
}
