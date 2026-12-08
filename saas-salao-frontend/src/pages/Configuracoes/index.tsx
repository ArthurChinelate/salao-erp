import { useEffect, useState } from 'react';
import { api } from '../../services/api';
import EquipeSection from './EquipeSection';
import WhatsappSection from './WhatsappSection';
import PaginaPublicaSection from './PaginaPublicaSection';
import PromocaoSection from './PromocaoSection';
import FiscalSection from './FiscalSection';

interface Salao {
  id: number;
  nome: string;
  logoUrl: string | null;
}

// Largest file whose base64 data URI still fits the server's 2,000,000-char
// cap on logoUrl (salaoController.ts), leaving room for the "data:…;base64," prefix.
const LOGO_MAX_BYTES = Math.floor((2_000_000 - 100) / 4) * 3;

function IdentidadeSalao() {
  const [salao, setSalao] = useState<Salao | null>(null);
  const [carregando, setCarregando] = useState(true);
  const [salvando, setSalvando] = useState(false);
  const [mensagem, setMensagem] = useState<string | null>(null);
  const [erroLogo, setErroLogo] = useState<string | null>(null);

  useEffect(() => {
    api
      .get<Salao>('/salao')
      .then((res) => setSalao(res.data))
      .finally(() => setCarregando(false));
  }, []);

  const escolherLogo = (arquivo: File | undefined) => {
    setErroLogo(null);
    if (!arquivo) return;
    if (arquivo.size > LOGO_MAX_BYTES) {
      setErroLogo('Imagem muito grande. Use um arquivo de até 1,4MB.');
      return;
    }
    const leitor = new FileReader();
    leitor.onload = () => setSalao((atual) => (atual ? { ...atual, logoUrl: leitor.result as string } : atual));
    leitor.readAsDataURL(arquivo);
  };

  const salvar = async () => {
    if (!salao) return;
    setSalvando(true);
    setMensagem(null);
    try {
      await api.put('/salao', { nome: salao.nome, logoUrl: salao.logoUrl });
      setMensagem('Identidade salva com sucesso.');
    } catch {
      setMensagem('Não foi possível salvar. Tente novamente.');
    } finally {
      setSalvando(false);
    }
  };

  if (carregando || !salao) {
    return <div className="text-sm text-slate-500">Carregando...</div>;
  }

  return (
    <div className="max-w-2xl rounded-lg bg-white p-5 shadow-sm">
      <p className="text-sm font-medium text-slate-700">Identidade do salão</p>

      <div className="mt-4 flex items-center gap-4">
        {salao.logoUrl ? (
          <img src={salao.logoUrl} alt="Logo do salão" className="h-16 w-16 rounded object-cover" />
        ) : (
          <div className="flex h-16 w-16 items-center justify-center rounded bg-slate-100 text-xs text-slate-400">
            Sem logo
          </div>
        )}
        <div>
          <div className="flex items-center gap-2">
            <label className="inline-block cursor-pointer rounded border border-slate-300 px-3 py-1.5 text-sm font-medium text-slate-600 hover:bg-slate-50">
              Escolher imagem
              <input
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => escolherLogo(e.target.files?.[0])}
              />
            </label>
            {salao.logoUrl && (
              <button
                onClick={() => setSalao({ ...salao, logoUrl: null })}
                className="text-sm text-slate-500 hover:text-slate-700"
              >
                Remover
              </button>
            )}
          </div>
          {erroLogo && <p className="mt-1 text-xs text-red-600">{erroLogo}</p>}
        </div>
      </div>

      <label className="mt-4 block text-sm font-medium text-slate-600">
        Nome do salão
        <input
          type="text"
          value={salao.nome}
          onChange={(e) => setSalao({ ...salao, nome: e.target.value })}
          className="mt-1 w-full max-w-sm rounded border border-slate-300 px-3 py-2 text-sm focus:border-slate-500 focus:outline-none"
        />
      </label>

      <div className="mt-4 flex items-center gap-3">
        <button
          onClick={salvar}
          disabled={salvando || !salao.nome.trim()}
          className="rounded bg-slate-800 px-4 py-2 text-sm font-medium text-white hover:bg-slate-700 disabled:opacity-50"
        >
          {salvando ? 'Salvando...' : 'Salvar identidade'}
        </button>
        {mensagem && <span className="text-sm text-slate-500">{mensagem}</span>}
      </div>
    </div>
  );
}

export default function Configuracoes() {
  return (
    <div className="space-y-8 p-4 sm:p-8">
      <div>
        <h1 className="text-xl font-semibold text-slate-800">Configurações</h1>
        <p className="mt-1 text-sm text-slate-500">Identidade, página pública, WhatsApp, equipe e dados fiscais do salão.</p>
      </div>

      <IdentidadeSalao />
      <PaginaPublicaSection />
      <PromocaoSection />
      <WhatsappSection />
      <EquipeSection />
      <FiscalSection />
    </div>
  );
}
