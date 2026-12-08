import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../services/api';
import { agruparPorCategoria } from '../../utils/paginaPublica';
import {
  AgendaPublica,
  diasQueAtende,
  profissionaisDosServicos,
  proximoHorarioLivre,
  slugsDosProfissionais,
} from '../../utils/agendaPublica';
import Agenda, { EscolhaAgenda } from './Agenda';
import { formatarDiaLongo, type ServicoOnline } from './AgendamentoOnline';

const INFO = { fontFamily: 'var(--pp-fonte-info)' };
const SERIF = { fontFamily: 'var(--pp-fonte-titulo)' };
const ROTULO = 'text-[11px] uppercase tracking-[0.3em] text-pp-suave';

// "Ana Souza" → "AS"; one name → its first two letters.
export const iniciais = (nome: string) => {
  const partes = nome.trim().split(/\s+/).filter(Boolean);
  if (partes.length === 0) return '';
  if (partes.length === 1) return partes[0].slice(0, 2).toUpperCase();
  return `${partes[0][0]}${partes[partes.length - 1][0]}`.toUpperCase();
};

// What a profissional chose to show clients (Meus horários / Horários → Equipe).
export interface PerfilPublico {
  id: number;
  instagram: string | null;
  bio: string | null;
}

// Their Instagram as a button (opens the profile in a new tab).
function BotaoInstagram({ handle, claro = false }: { handle: string; claro?: boolean }) {
  return (
    <a
      href={`https://instagram.com/${encodeURIComponent(handle)}`}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={`Instagram de @${handle}`}
      className={`inline-flex items-center gap-2 border px-4 py-2.5 text-[11px] uppercase tracking-[0.25em] transition-colors ${
        claro
          ? 'border-pp-fundo/60 hover:bg-pp-fundo hover:text-pp-tinta'
          : 'border-pp-tinta hover:bg-pp-tinta hover:text-pp-fundo'
      }`}
    >
      <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden>
        <rect x="3" y="3" width="18" height="18" rx="5" />
        <circle cx="12" cy="12" r="4" />
        <circle cx="17.5" cy="6.5" r="0.8" fill="currentColor" stroke="none" />
      </svg>
      <span className="normal-case tracking-[0.1em]">@{handle}</span>
    </a>
  );
}

interface Props {
  slug: string;
  // Each profissional's Instagram and bio (absent = none).
  perfis?: PerfilPublico[];
  // Bookable serviços, each with who performs it.
  servicos: ServicoOnline[];
  // The profissional whose agenda is open (null = the first, A–Z). Lifted to
  // the page so "Quem atende" under Serviços can open one here.
  escolhidoId: number | null;
  onEscolherProfissional: (id: number) => void;
  // A free time picked on one profissional's agenda: opens the booking on it.
  onEscolher: (escolha: EscolhaAgenda) => void;
  // The profissional's own page (/s/:slug/profissionais/:profissional): only
  // escolhidoId, introduced on its own, with no cards for the others.
  fixo?: boolean;
}

// The address of a profissional's own page.
export const linkDoProfissional = (slug: string, profissional: string) =>
  `/s/${encodeURIComponent(slug)}/profissionais/${encodeURIComponent(profissional)}`;

// "Copiar link" beside a profissional's page link: the full address, for
// the salão to share (Instagram bio, WhatsApp status...).
function CopiarLink({ caminho }: { caminho: string }) {
  const [copiado, setCopiado] = useState(false);
  const copiar = async () => {
    try {
      await navigator.clipboard.writeText(`${window.location.origin}${caminho}`);
      setCopiado(true);
      setTimeout(() => setCopiado(false), 2000);
    } catch {
      // Clipboard blocked: the link next to it can still be long-pressed / copied.
    }
  };
  return (
    <button
      type="button"
      onClick={copiar}
      className="border-b border-pp-tinta pb-0.5 text-[10px] uppercase tracking-[0.25em] transition-colors hover:border-pp-suave hover:text-pp-suave"
    >
      {copiado ? 'Link copiado' : 'Copiar link'}
    </button>
  );
}

// The public page's Profissionais section: one card per profissional (the
// categorias they work in, the weekdays they attend, their next free time)
// and, for the chosen one, their own 3-month Agenda — only their serviços,
// at their own durations, minus their bloqueios and what's already booked.
// Same data and booking as the page's Agenda (GET /agenda, free/busy only,
// never who a time is booked for); a time picked here books with them.
export default function Profissionais({
  slug,
  servicos,
  perfis = [],
  escolhidoId,
  onEscolherProfissional,
  onEscolher,
  fixo = false,
}: Props) {
  const [agenda, setAgenda] = useState<AgendaPublica | null>(null);
  const [erro, setErro] = useState(false);
  const painel = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setAgenda(null);
    setErro(false);
    api
      .get<AgendaPublica>(`/public/saloes/${encodeURIComponent(slug)}/agenda`)
      .then((res) => setAgenda(res.data))
      .catch(() => setErro(true));
  }, [slug]);

  const profissionais = useMemo(() => profissionaisDosServicos(servicos), [servicos]);
  const slugs = useMemo(() => slugsDosProfissionais(profissionais), [profissionais]);
  const escolhido = profissionais.find((p) => p.id === escolhidoId) ?? (fixo ? null : profissionais[0]) ?? null;

  if (profissionais.length === 0 || (fixo && !escolhido)) return null;
  const perfil = escolhido ? perfis.find((p) => p.id === escolhido.id) : undefined;

  const escolher = (id: number) => {
    onEscolherProfissional(id);
    // On a phone the agenda sits below every card: take the client to it.
    if (window.matchMedia?.('(max-width: 767px)').matches) {
      requestAnimationFrame(() => painel.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' }));
    }
  };

  return (
    <div>
      {fixo && escolhido && (
        <div className="text-center">
          <span
            className="mx-auto flex h-14 w-14 items-center justify-center rounded-full border border-pp-detalhe text-lg tracking-[0.1em] md:h-20 md:w-20 md:text-2xl"
            style={SERIF}
            aria-hidden
          >
            {iniciais(escolhido.nome)}
          </span>
          <p className={`${ROTULO} mt-4 md:mt-6`}>{agruparPorCategoria(escolhido.servicos).map(([c]) => c).join(' · ')}</p>
          {perfil?.bio && (
            <p className="mx-auto mt-6 max-w-2xl whitespace-pre-line text-xl leading-snug md:text-2xl" style={INFO}>
              {perfil.bio}
            </p>
          )}
          {agenda && (
            <p className="mt-3 text-sm font-light text-pp-suave">
              {[
                diasQueAtende(agenda, escolhido.id),
                (() => {
                  const proximo = proximoHorarioLivre(agenda, escolhido.id, escolhido.servicos);
                  return proximo ? `Próximo horário: ${diaCurto(proximo.data)}, ${proximo.hora}` : 'Sem horários livres';
                })(),
              ]
                .filter(Boolean)
                .join(' · ')}
            </p>
          )}
          <p className="mt-4 text-xs font-light text-pp-suave">
            {escolhido.servicos.map((s) => s.nome).join(' · ')}
          </p>
          {perfil?.instagram && (
            <div className="mt-6">
              <BotaoInstagram handle={perfil.instagram} />
            </div>
          )}
        </div>
      )}
      {!fixo && (
        <div className="grid grid-cols-2 gap-3 md:flex md:flex-wrap md:justify-center md:gap-4" role="group" aria-label="Escolha o profissional">
          {profissionais.map((p) => {
            const ativo = escolhido?.id === p.id;
            const categorias = agruparPorCategoria(p.servicos).map(([c]) => c);
            const proximo = agenda ? proximoHorarioLivre(agenda, p.id, p.servicos) : null;
            const dias = agenda ? diasQueAtende(agenda, p.id) : '';
            return (
              <button
                key={p.id}
                type="button"
                aria-pressed={ativo}
                aria-label={`Ver a agenda de ${p.nome}`}
                onClick={() => escolher(p.id)}
                className={`flex flex-col items-center border px-3 py-6 text-center transition-colors md:w-64 md:px-5 md:py-8 ${
                  ativo ? 'border-pp-tinta bg-pp-tinta text-pp-fundo' : 'border-pp-borda hover:border-pp-tinta'
                }`}
              >
                <span
                  className={`flex h-14 w-14 items-center justify-center rounded-full border text-lg tracking-[0.1em] md:h-16 md:w-16 md:text-xl ${
                    ativo ? 'border-pp-fundo/50' : 'border-pp-detalhe'
                  }`}
                  style={SERIF}
                  aria-hidden
                >
                  {iniciais(p.nome)}
                </span>
                <span className="mt-4 text-xl leading-tight md:text-2xl" style={INFO}>
                  {p.nome}
                </span>
                <span
                  className={`mt-2 text-[10px] uppercase leading-relaxed tracking-[0.2em] ${ativo ? 'text-pp-borda' : 'text-pp-suave'}`}
                >
                  {categorias.join(' · ')}
                </span>
                {agenda && (
                  <span className={`mt-3 text-xs font-light ${ativo ? 'text-pp-borda' : 'text-pp-suave'}`}>
                    {dias && <span className="block">{dias}</span>}
                    {proximo ? (
                      <span className="mt-1 block">
                        Próximo horário
                        <span className={`block text-sm ${ativo ? 'text-pp-fundo' : 'text-pp-tinta'}`}>
                          {diaCurto(proximo.data)}, {proximo.hora}
                        </span>
                      </span>
                    ) : (
                      <span className="mt-1 block">Sem horários livres</span>
                    )}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}

      {escolhido && (
        <div ref={painel} id={fixo ? 'agenda-profissional' : undefined} className={`scroll-mt-20 border-t border-pp-tinta pt-8 ${fixo ? 'mt-8 md:mt-12' : 'mt-14'}`}>
          <div className="mb-8 flex flex-wrap items-baseline justify-between gap-x-6 gap-y-2">
            <p className="text-3xl md:text-4xl" style={INFO}>
              Agenda de {escolhido.nome}
            </p>
            {fixo ? (
              <p className={ROTULO}>{escolhido.servicos.length === 1 ? '1 serviço' : `${escolhido.servicos.length} serviços`}</p>
            ) : (
              <div className="flex items-baseline gap-5">
                <Link
                  to={linkDoProfissional(slug, slugs.get(escolhido.id)!)}
                  className="border-b border-pp-tinta pb-0.5 text-[10px] uppercase tracking-[0.25em] transition-colors hover:border-pp-suave hover:text-pp-suave"
                >
                  Página de {escolhido.nome.split(' ')[0]} →
                </Link>
                <CopiarLink caminho={linkDoProfissional(slug, slugs.get(escolhido.id)!)} />
              </div>
            )}
          </div>
          {!fixo && (perfil?.bio || perfil?.instagram) && (
            <div className="-mt-2 mb-10 flex flex-col items-start gap-5 md:flex-row md:items-center md:justify-between md:gap-10">
              {perfil.bio ? (
                <p className="max-w-2xl whitespace-pre-line text-lg leading-snug md:text-xl" style={INFO}>
                  {perfil.bio}
                </p>
              ) : (
                <span />
              )}
              {perfil.instagram && <BotaoInstagram handle={perfil.instagram} />}
            </div>
          )}
          {erro ? (
            <p className="text-sm font-light text-pp-suave">Não conseguimos carregar a agenda agora. Tente de novo em instantes.</p>
          ) : !agenda ? (
            <p className={ROTULO}>Carregando agenda...</p>
          ) : (
            <Agenda
              // A fresh calendar (first free day, all serviços) for each profissional.
              key={escolhido.id}
              slug={slug}
              servicos={escolhido.servicos}
              profissionalId={escolhido.id}
              comFiltroServico
              agendaPronta={agenda}
              onEscolher={onEscolher}
            />
          )}
        </div>
      )}
    </div>
  );
}

// "Hoje", "Amanhã" or "Qui 19/11".
function diaCurto(data: string) {
  const [ano, mes, dia] = data.split('-').map(Number);
  const d = new Date(ano, mes - 1, dia);
  const hoje = new Date();
  const amanha = new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate() + 1);
  if (d.toDateString() === hoje.toDateString()) return 'hoje';
  if (d.toDateString() === amanha.toDateString()) return 'amanhã';
  return formatarDiaLongo(data).replace(/-feira/, '');
}
