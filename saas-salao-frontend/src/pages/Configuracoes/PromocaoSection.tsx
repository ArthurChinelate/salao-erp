import { useEffect, useState } from 'react';
import { api } from '../../services/api';

export interface PromocaoConfig {
  ativa: boolean;
  titulo: string | null;
  texto: string | null;
  ate: string | null; // YYYY-MM-DD, its last day
}

const inputClass =
  'mt-1 block w-full max-w-sm rounded border border-slate-300 px-3 py-2 text-sm focus:border-slate-500 focus:outline-none';

// The página pública's promoção (e.g. Black Friday): while active, the page
// opens with a small alert in the corner that leads to the promoção's own
// section. Informational only — it doesn't change any serviço's price.
export default function PromocaoSection() {
  const [config, setConfig] = useState<PromocaoConfig | null>(null);
  const [salvando, setSalvando] = useState(false);
  const [mensagem, setMensagem] = useState<string | null>(null);

  useEffect(() => {
    api.get<{ promocao?: PromocaoConfig }>('/salao').then((res) => {
      setConfig(res.data.promocao ?? { ativa: false, titulo: null, texto: null, ate: null });
    });
  }, []);

  if (!config) {
    return <div className="text-sm text-slate-500">Carregando...</div>;
  }

  const salvar = async (ativa: boolean) => {
    setSalvando(true);
    setMensagem(null);
    try {
      await api.put('/salao/promocao', { ...config, ativa });
      setConfig({ ...config, ativa });
      setMensagem(ativa && !config.ativa ? 'Promoção ativada.' : !ativa && config.ativa ? 'Promoção desativada.' : 'Promoção salva.');
    } catch (err: any) {
      setMensagem(
        err?.response?.status === 401
          ? 'Sua sessão terminou. Saia e entre de novo para salvar.'
          : (err?.response?.data?.error ?? 'Não foi possível salvar. Tente novamente.')
      );
    } finally {
      setSalvando(false);
    }
  };

  const atualizar = (mudanca: Partial<PromocaoConfig>) => setConfig({ ...config, ...mudanca });
  const hoje = new Date().toLocaleDateString('en-CA');
  const encerrada = config.ativa && config.ate !== null && config.ate < hoje;

  return (
    <div className="max-w-2xl rounded-lg bg-white p-5 shadow-sm">
      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="text-sm font-medium text-slate-700">Promoção na página pública</p>
          <p className="mt-1 text-xs text-slate-500">
            Ex: Black Friday. Enquanto ativa, a página abre com um aviso pequeno no canto que leva o cliente até a promoção.
            Os preços dos serviços não mudam: combine o desconto no atendimento.
          </p>
        </div>
        <span
          className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-medium ${
            config.ativa && !encerrada ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-100 text-slate-500'
          }`}
        >
          {encerrada ? 'Encerrada' : config.ativa ? 'Ativa' : 'Desativada'}
        </span>
      </div>

      <label className="mt-4 block text-sm font-medium text-slate-600">
        Título
        <input
          type="text"
          maxLength={60}
          value={config.titulo ?? ''}
          onChange={(e) => atualizar({ titulo: e.target.value })}
          placeholder="Black Friday"
          className={inputClass}
        />
      </label>

      <label className="mt-4 block text-sm font-medium text-slate-600">
        Texto
        <textarea
          maxLength={500}
          rows={3}
          value={config.texto ?? ''}
          onChange={(e) => atualizar({ texto: e.target.value })}
          placeholder="Ex: Até 30% off em escova e hidratação. Mencione a Black Friday ao agendar."
          className={`${inputClass} max-w-lg`}
        />
      </label>

      <label className="mt-4 block text-sm font-medium text-slate-600">
        Último dia (opcional)
        <input
          type="date"
          value={config.ate ?? ''}
          onChange={(e) => atualizar({ ate: e.target.value || null })}
          className={inputClass}
        />
        <span className="mt-1 block text-xs font-normal text-slate-500">Depois desse dia o aviso some sozinho.</span>
      </label>

      <div className="mt-5 flex flex-wrap items-center gap-3">
        <button
          onClick={() => salvar(config.ativa)}
          disabled={salvando}
          className="rounded border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
        >
          {salvando ? 'Salvando...' : 'Salvar'}
        </button>
        <button
          onClick={() => salvar(!config.ativa)}
          disabled={salvando}
          className="rounded bg-slate-800 px-4 py-2 text-sm font-medium text-white hover:bg-slate-700 disabled:opacity-50"
        >
          {config.ativa ? 'Desativar promoção' : 'Ativar promoção'}
        </button>
        {mensagem && <span className="text-sm text-slate-500">{mensagem}</span>}
      </div>
    </div>
  );
}
