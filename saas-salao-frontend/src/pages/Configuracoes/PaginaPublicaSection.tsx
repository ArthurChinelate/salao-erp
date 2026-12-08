import { useEffect, useState } from 'react';
import { api } from '../../services/api';

export interface PaginaPublicaConfig {
  slug: string;
  descricao: string | null;
  telefone: string | null;
  endereco: string | null;
  instagram: string | null;
  publicada: boolean;
  exibicaoPrecos: 'exibir' | 'a_partir_de' | 'ocultar';
}

const EXIBICAO_LABEL: Record<PaginaPublicaConfig['exibicaoPrecos'], string> = {
  exibir: 'Mostrar preços',
  a_partir_de: 'Mostrar como "a partir de"',
  ocultar: 'Ocultar preços',
};

const inputClass =
  'mt-1 block w-full max-w-sm rounded border border-slate-300 px-3 py-2 text-sm focus:border-slate-500 focus:outline-none';

// Settings for the public, no-login salão page at /s/:slug (req. módulo 14).
// The page starts unpublished; "Publicar página" is what turns it on.
export default function PaginaPublicaSection() {
  const [config, setConfig] = useState<PaginaPublicaConfig | null>(null);
  const [slugSalvo, setSlugSalvo] = useState('');
  const [salvando, setSalvando] = useState(false);
  const [mensagem, setMensagem] = useState<string | null>(null);

  useEffect(() => {
    api.get<{ paginaPublica: PaginaPublicaConfig }>('/salao').then((res) => {
      setConfig(res.data.paginaPublica);
      setSlugSalvo(res.data.paginaPublica.slug);
    });
  }, []);

  if (!config) {
    return <div className="text-sm text-slate-500">Carregando...</div>;
  }

  const salvar = async (publicada: boolean) => {
    setSalvando(true);
    setMensagem(null);
    try {
      const res = await api.put<{ slug: string }>('/salao/pagina-publica', { ...config, publicada });
      setConfig({ ...config, slug: res.data.slug, publicada });
      setSlugSalvo(res.data.slug);
      setMensagem(publicada && !config.publicada ? 'Página publicada.' : 'Página salva com sucesso.');
    } catch (err: any) {
      // 401 = this tab's login is gone (e.g. logged out in another tab).
      setMensagem(
        err?.response?.status === 401
          ? 'Sua sessão terminou. Saia e entre de novo para salvar.'
          : (err?.response?.data?.error ?? 'Não foi possível salvar. Tente novamente.')
      );
    } finally {
      setSalvando(false);
    }
  };

  const atualizar = (mudanca: Partial<PaginaPublicaConfig>) => setConfig({ ...config, ...mudanca });
  const enderecoPagina = `${window.location.origin}/s/${slugSalvo}`;
  const slugMudou = config.slug.trim().toLowerCase() !== slugSalvo;

  return (
    <div className="max-w-2xl rounded-lg bg-white p-5 shadow-sm">
      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="text-sm font-medium text-slate-700">Página pública do salão</p>
          <p className="mt-1 text-xs text-slate-500">
            Vitrine sem login para colocar na bio do Instagram: serviços, horários e um botão para agendar pelo WhatsApp.
          </p>
        </div>
        <span
          className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-medium ${
            config.publicada ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-100 text-slate-500'
          }`}
        >
          {config.publicada ? 'Publicada' : 'Não publicada'}
        </span>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-3 text-sm">
        <span className="break-all text-slate-600">{enderecoPagina}</span>
        <a href={`/s/${slugSalvo}`} target="_blank" rel="noopener noreferrer" className="font-medium text-slate-800 hover:underline">
          Ver como o cliente vê
        </a>
      </div>

      <label className="mt-4 block text-sm font-medium text-slate-600">
        Endereço da página
        <div className="mt-1 flex max-w-sm items-center">
          <span className="rounded-l border border-r-0 border-slate-300 bg-slate-50 px-2 py-2 text-sm text-slate-500">/s/</span>
          <input
            type="text"
            value={config.slug}
            onChange={(e) => atualizar({ slug: e.target.value })}
            className="w-full rounded-r border border-slate-300 px-3 py-2 text-sm focus:border-slate-500 focus:outline-none"
          />
        </div>
      </label>
      {slugMudou && (
        <p className="mt-1 text-xs text-amber-700">Links antigos já divulgados deixarão de funcionar após a troca.</p>
      )}

      <label className="mt-4 block text-sm font-medium text-slate-600">
        Frase de apresentação
        <input
          type="text"
          maxLength={200}
          value={config.descricao ?? ''}
          onChange={(e) => atualizar({ descricao: e.target.value })}
          placeholder="Ex: Cabelo, unhas e estética no coração da cidade"
          className={inputClass}
        />
      </label>

      <label className="mt-4 block text-sm font-medium text-slate-600">
        WhatsApp para agendamentos
        <input
          type="tel"
          value={config.telefone ?? ''}
          onChange={(e) => atualizar({ telefone: e.target.value })}
          placeholder="(11) 98765-4321"
          className={inputClass}
        />
      </label>

      <label className="mt-4 block text-sm font-medium text-slate-600">
        Endereço
        <input
          type="text"
          value={config.endereco ?? ''}
          onChange={(e) => atualizar({ endereco: e.target.value })}
          placeholder="Rua, número, bairro, cidade"
          className={inputClass}
        />
      </label>

      <label className="mt-4 block text-sm font-medium text-slate-600">
        Instagram
        <input
          type="text"
          value={config.instagram ?? ''}
          onChange={(e) => atualizar({ instagram: e.target.value })}
          placeholder="@seusalao"
          className={inputClass}
        />
      </label>

      <label className="mt-4 block text-sm font-medium text-slate-600">
        Preços dos serviços
        <select
          value={config.exibicaoPrecos}
          onChange={(e) => atualizar({ exibicaoPrecos: e.target.value as PaginaPublicaConfig['exibicaoPrecos'] })}
          className={inputClass}
        >
          {Object.entries(EXIBICAO_LABEL).map(([valor, label]) => (
            <option key={valor} value={valor}>
              {label}
            </option>
          ))}
        </select>
      </label>

      <div className="mt-5 flex flex-wrap items-center gap-3">
        <button
          onClick={() => salvar(config.publicada)}
          disabled={salvando}
          className="rounded border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
        >
          {salvando ? 'Salvando...' : 'Salvar'}
        </button>
        <button
          onClick={() => salvar(!config.publicada)}
          disabled={salvando}
          className="rounded bg-slate-800 px-4 py-2 text-sm font-medium text-white hover:bg-slate-700 disabled:opacity-50"
        >
          {config.publicada ? 'Despublicar página' : 'Publicar página'}
        </button>
        {mensagem && <span className="text-sm text-slate-500">{mensagem}</span>}
      </div>
    </div>
  );
}
