import { useEffect, useState } from 'react';
import { api } from '../../services/api';
import PerfilPublicoEditor from '../../components/PerfilPublicoEditor';
import { profissionaisDosServicos, slugsDosProfissionais } from '../../utils/agendaPublica';
import { linkDoProfissional } from '../PaginaPublica/Profissionais';
import type { ServicoOnline } from '../PaginaPublica/AgendamentoOnline';

interface PerfilResposta {
  profissionalId: number;
  salaoSlug: string | null;
  paginaPublicada: boolean;
}

// Where the profissional's own page is, worked out exactly as the página
// pública does it (from the same list of bookable profissionais), so the
// link shown here is the one clients open. null = they have no page yet
// (no serviço bookable online).
function useMinhaPagina() {
  const [estado, setEstado] = useState<{ caminho: string | null; publicada: boolean } | null>(null);
  useEffect(() => {
    (async () => {
      try {
        const { data: perfil } = await api.get<PerfilResposta>('/profissionais/me/perfil');
        if (!perfil.salaoSlug) return setEstado({ caminho: null, publicada: false });
        // Staff of the salão can read its page even before it's published.
        const { data } = await api.get<{ servicos: ServicoOnline[] }>(
          `/public/saloes/${encodeURIComponent(perfil.salaoSlug)}/agendamento`
        );
        const slugs = slugsDosProfissionais(profissionaisDosServicos(data.servicos ?? []));
        const meu = slugs.get(perfil.profissionalId);
        setEstado({
          caminho: meu ? linkDoProfissional(perfil.salaoSlug, meu) : null,
          publicada: perfil.paginaPublicada,
        });
      } catch {
        setEstado({ caminho: null, publicada: false });
      }
    })();
  }, []);
  return estado;
}

// The profissional's own profile on the salão's página pública: their page's
// link, and the Instagram and bio clients see there.
export default function MeuPerfil() {
  const pagina = useMinhaPagina();
  const [copiado, setCopiado] = useState(false);
  const enderecoCompleto = pagina?.caminho ? `${window.location.origin}${pagina.caminho}` : null;

  const copiar = async () => {
    if (!enderecoCompleto) return;
    try {
      await navigator.clipboard.writeText(enderecoCompleto);
      setCopiado(true);
      setTimeout(() => setCopiado(false), 2000);
    } catch {
      // Clipboard blocked: the address is on screen to copy by hand.
    }
  };

  return (
    <div className="space-y-6 p-4 sm:p-8">
      <div>
        <h1 className="text-xl font-semibold text-slate-800">Meu perfil</h1>
        <p className="mt-1 text-sm text-slate-500">
          Como os clientes veem você na página do salão: na seção Profissionais e na sua página própria, junto com a sua agenda.
        </p>
      </div>

      <div className="max-w-2xl rounded-lg bg-white p-4 shadow-sm">
        <h2 className="text-sm font-semibold text-slate-800">Minha página</h2>
        {!pagina ? (
          <p className="mt-2 text-sm text-slate-500">Carregando...</p>
        ) : pagina.caminho ? (
          <>
            <p className="mt-2 break-all text-sm text-slate-600">{enderecoCompleto}</p>
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <a
                href={pagina.caminho}
                target="_blank"
                rel="noopener noreferrer"
                className="rounded bg-slate-800 px-4 py-2 text-sm font-medium text-white hover:bg-slate-700"
              >
                Ver minha página
              </a>
              <button
                type="button"
                onClick={copiar}
                className="rounded border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                {copiado ? 'Link copiado' : 'Copiar link'}
              </button>
            </div>
            {!pagina.publicada && (
              <p className="mt-3 text-xs text-slate-500">
                A página do salão ainda não foi publicada: só a equipe consegue abrir este link por enquanto.
              </p>
            )}
          </>
        ) : (
          <p className="mt-2 text-sm text-slate-500">
            Você ainda não tem uma página: ela aparece quando algum serviço seu pode ser agendado online.
          </p>
        )}
      </div>

      <div className="border-t border-slate-200 pt-6">
        <h2 className="text-base font-semibold text-slate-800">Instagram e bio</h2>
        <p className="mt-1 text-sm text-slate-500">O Instagram vira um botão na sua página, e a bio aparece logo acima da sua agenda.</p>
        <div className="mt-3">
          <PerfilPublicoEditor profissionalId="me" />
        </div>
      </div>
    </div>
  );
}
