import { ReactNode, useCallback, useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { api } from '../../services/api';
import { formatBRL, formatTelefone, normalizarBusca } from '../../utils/format';
import {
  HorarioPublico,
  agruparPorCategoria,
  estaAbertoAgora,
  formatDuracao,
  linkMaps,
  linkWhatsapp,
  mensagemAgendamento,
  promocaoAte,
} from '../../utils/paginaPublica';
import { MARCA_PADRAO, carregarFontes, estiloMarca, marcaDoSalao } from '../../config/marcas';
import AgendamentoOnline, { ServicoOnline } from './AgendamentoOnline';
import Agenda, { EscolhaAgenda } from './Agenda';
import Profissionais, { PerfilPublico } from './Profissionais';
import { profissionaisDosServicos, slugsDosProfissionais } from '../../utils/agendaPublica';
import PainelConta, { Conta, Sessao, linkPrivacidade } from './ContaCliente';
import { comTokenCliente, lerTokenCliente, salvarTokenCliente } from '../../utils/contaCliente';

interface ServicoPublico {
  id: number;
  nome: string;
  categoria: string | null;
  duracaoMinutos: number;
  valor: number | null;
  sobConsulta?: boolean;
  aPartirDe?: boolean; // this serviço's valor is a starting price
}

interface Promocao {
  titulo: string;
  texto: string | null;
  ate: string | null; // YYYY-MM-DD, its last day
}

interface PaginaPublicaDados {
  nome: string;
  slug: string;
  logoUrl: string | null;
  descricao: string | null;
  telefone: string | null;
  endereco: string | null;
  instagram: string | null;
  exibicaoPrecos: 'exibir' | 'a_partir_de' | 'ocultar';
  preview: boolean;
  // The gestor's promoção (e.g. Black Friday), only while it's on.
  promocao?: Promocao | null;
  servicos: ServicoPublico[];
  horarios: HorarioPublico[];
}

const DIAS = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];
// Monday-first, the way a salão's week usually reads.
const ORDEM_DIAS = [1, 2, 3, 4, 5, 6, 0];

// Editorial salon look (refs: adelatelier.com, shearblissnyc.com): a display
// face over a light sans, pale ground, dark hero and footer. Colors and fonts
// come from the salão's brand (config/marcas.ts; the "atelier" default for
// most salões) through the pp-* palette and these two font variables. Fonts
// are loaded only by this page so the logged-in dashboard keeps its own.
const SERIF = { fontFamily: 'var(--pp-fonte-titulo)' };
const SANS = { fontFamily: 'var(--pp-fonte-texto)' };
// Service names, prices, hours and contact details: the display face by
// default, a reading face for brands that ask for one.
const INFO = { fontFamily: 'var(--pp-fonte-info)' };

const ROTULO = 'text-[11px] uppercase tracking-[0.3em] text-pp-suave';

function Preco({ servico, modo }: { servico: ServicoPublico; modo: PaginaPublicaDados['exibicaoPrecos'] }) {
  if (modo === 'ocultar') return null;
  if (servico.sobConsulta) {
    return (
      <span className="whitespace-nowrap text-[11px] uppercase tracking-[0.2em] text-pp-suave" style={SANS}>
        Sob consulta
      </span>
    );
  }
  if (servico.valor === null) return null;
  return (
    <span className="whitespace-nowrap text-xl text-pp-tinta" style={INFO}>
      {(modo === 'a_partir_de' || servico.aPartirDe) && (
        <span className="mr-1 text-[10px] uppercase tracking-[0.2em] text-pp-suave" style={SANS}>
          a partir de{' '}
        </span>
      )}
      {formatBRL(servico.valor)}
    </span>
  );
}

// "Agendar" opens the online booking when the salão has bookable serviços,
// and falls back to the WhatsApp link otherwise.
function Agendar({
  onClick,
  href,
  className,
  rotulo,
  children,
}: {
  onClick: (() => void) | null;
  href: string | null;
  className: string;
  rotulo?: string;
  children: ReactNode;
}) {
  if (onClick) {
    return (
      <button type="button" onClick={onClick} aria-label={rotulo} className={className}>
        {children}
      </button>
    );
  }
  if (!href) return null;
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" aria-label={rotulo} className={className}>
      {children}
    </a>
  );
}

function TituloSecao({ rotulo, titulo }: { rotulo: string; titulo: string }) {
  return (
    <div className="text-center">
      <p className={ROTULO}>{rotulo}</p>
      <h2 className="mt-3 text-4xl font-normal leading-tight md:text-6xl" style={SERIF}>
        {titulo}
      </h2>
      <span className="mx-auto mt-6 block h-px w-12 bg-pp-detalhe" aria-hidden />
    </div>
  );
}

// Closing the promoção's alert holds for the rest of the visit (this tab).
const chaveAviso = (slug: string, titulo: string) => `promocao-vista:${slug}:${titulo}`;
const avisoFechado = (chave: string) => {
  try {
    return sessionStorage.getItem(chave) === '1';
  } catch {
    return false;
  }
};
const fecharAvisoGuardado = (chave: string) => {
  try {
    sessionStorage.setItem(chave, '1');
  } catch {
    // Storage blocked: it just shows again on the next visit.
  }
};

// The small corner alert announcing the promoção as the page opens: a tap
// takes the client to its section. Bottom right, above the mobile booking bar.
function AvisoPromocao({ promocao, onAbrir, onFechar }: { promocao: Promocao; onAbrir: () => void; onFechar: () => void }) {
  const ate = promocaoAte(promocao.ate);
  return (
    <div
      role="status"
      aria-label={`Promoção: ${promocao.titulo}`}
      className="aviso-promocao fixed bottom-24 right-4 z-30 w-[calc(100%-2rem)] max-w-xs border border-pp-tinta bg-pp-fundo text-pp-tinta shadow-2xl md:bottom-6 md:right-6"
    >
      <button type="button" onClick={onAbrir} className="block w-full px-5 py-4 pr-12 text-left">
        <span className="flex items-center gap-2 text-[10px] uppercase tracking-[0.3em] text-pp-suave">
          <span className="inline-block h-1.5 w-1.5 animate-pulse rounded-full bg-pp-tinta" aria-hidden />
          Promoção{ate ? ` · ${ate}` : ''}
        </span>
        <span className="mt-1.5 block text-xl uppercase leading-tight tracking-[0.15em]" style={SERIF}>
          {promocao.titulo}
        </span>
        <span className="mt-2 block text-[11px] uppercase tracking-[0.25em] underline underline-offset-4">Ver promoção →</span>
      </button>
      <button
        type="button"
        onClick={onFechar}
        aria-label="Fechar aviso da promoção"
        className="absolute right-2 top-2 px-2 text-xl leading-none text-pp-suave hover:text-pp-tinta"
      >
        ×
      </button>
    </div>
  );
}

// Public, no-login page (req. módulo 14) — lives outside ProtectedRoute.
// Unknown slug, unpublished page and network errors all render the same
// neutral "Página não encontrada", matching the backend's single 404.
// modoConta: /s/:slug/entrar and /s/:slug/criar-conta open the client's
// account panel straight away — links a salão can share with its clients.
export default function PaginaPublica({ modoConta }: { modoConta?: 'entrar' | 'cadastrar' } = {}) {
  // :profissional = a profissional's own page (/s/:slug/profissionais/ana-ferreira).
  const { slug, profissional: profissionalParam } = useParams<{ slug: string; profissional?: string }>();
  const navigate = useNavigate();
  const [dados, setDados] = useState<PaginaPublicaDados | null>(null);
  const [estado, setEstado] = useState<'carregando' | 'ok' | 'nao_encontrada'>('carregando');
  // Serviços bookable online (with who performs each); empty = WhatsApp only.
  const [online, setOnline] = useState<ServicoOnline[]>([]);
  const [onlineCarregado, setOnlineCarregado] = useState(false);
  // Each bookable profissional's Instagram and bio.
  const [perfis, setPerfis] = useState<PerfilPublico[]>([]);
  // Open booking panel, optionally starting on one serviço and/or a time
  // picked on the Agenda.
  const [agendando, setAgendando] = useState<{ servicoId: number | null; horario?: EscolhaAgenda } | null>(null);
  // Bumped when the panel closes, so the Agenda reloads what was just booked.
  const [versaoAgenda, setVersaoAgenda] = useState(0);
  const fecharAgendamento = useCallback(() => {
    setAgendando(null);
    setVersaoAgenda((v) => v + 1);
  }, []);
  // The client's own account at this salão (needed to book online).
  const [sessao, setSessaoState] = useState<Sessao | null>(null);
  const [contaAberta, setContaAberta] = useState<'entrar' | 'cadastrar' | null>(modoConta ?? null);
  const [busca, setBusca] = useState('');
  const [avisoAberto, setAvisoAberto] = useState(false);
  // null = the first categoria (the server already sorts them alphabetically).
  const [categoriaFiltro, setCategoriaFiltro] = useState<string | null>(null);
  // The profissional whose agenda the Profissionais section shows (null = the first).
  const [profissionalAberto, setProfissionalAberto] = useState<number | null>(null);
  const fecharConta = useCallback(() => {
    setContaAberta(null);
    if (modoConta) navigate(`/s/${encodeURIComponent(slug ?? '')}`, { replace: true });
  }, [modoConta, navigate, slug]);
  const setSessao = useCallback(
    (nova: Sessao | null) => {
      salvarTokenCliente(slug ?? '', nova?.token ?? null);
      setSessaoState(nova);
    },
    [slug]
  );
  // Loading and "not found" stay unbranded, so the 404 can't hint that a
  // slug belongs to a real salão.
  const marca = estado === 'ok' ? marcaDoSalao(dados?.slug) : MARCA_PADRAO;

  useEffect(() => carregarFontes(marca), [marca]);

  useEffect(() => {
    setEstado('carregando');
    api
      .get<PaginaPublicaDados>(`/public/saloes/${encodeURIComponent(slug ?? '')}`)
      .then((res) => {
        setDados(res.data);
        setEstado('ok');
      })
      .catch(() => setEstado('nao_encontrada'));
    setOnline([]);
    setOnlineCarregado(false);
    setPerfis([]);
    api
      .get<{ servicos: ServicoOnline[]; profissionais?: PerfilPublico[] }>(
        `/public/saloes/${encodeURIComponent(slug ?? '')}/agendamento`
      )
      .then((res) => {
        setOnline(res.data.servicos ?? []);
        setPerfis(res.data.profissionais ?? []);
      })
      .catch(() => setOnline([]))
      .finally(() => setOnlineCarregado(true));

    // A saved login is checked before it's trusted: an expired or removed
    // account just drops back to "Entrar".
    setSessaoState(null);
    const token = lerTokenCliente(slug ?? '');
    if (token) {
      api
        .get<Conta>(`/public/saloes/${encodeURIComponent(slug ?? '')}/conta`, comTokenCliente(token))
        .then((res) => setSessaoState({ token, conta: res.data }))
        .catch(() => salvarTokenCliente(slug ?? '', null));
    }
  }, [slug]);

  // A profissional's own page, resolved from the readable part of its link
  // (a removed profissional, or one with nothing bookable, has no page).
  const listaProfissionais = profissionaisDosServicos(online);
  const slugsProfissionais = slugsDosProfissionais(listaProfissionais);
  const daPagina = profissionalParam
    ? listaProfissionais.find((p) => slugsProfissionais.get(p.id) === profissionalParam.toLowerCase()) ?? null
    : null;

  useEffect(() => {
    if (dados) document.title = daPagina ? `${daPagina.nome} · ${dados.nome}` : dados.nome;
  }, [dados, daPagina]);

  // Opening another profissional's page lands at its top.
  useEffect(() => {
    if (profissionalParam) window.scrollTo?.(0, 0);
  }, [profissionalParam]);

  // The promoção's alert pops up shortly after the page opens.
  useEffect(() => {
    setAvisoAberto(false);
    const promocao = dados?.promocao;
    if (!promocao || avisoFechado(chaveAviso(dados.slug, promocao.titulo))) return;
    const t = setTimeout(() => setAvisoAberto(true), 600);
    return () => clearTimeout(t);
  }, [dados]);

  if (estado === 'carregando' || (profissionalParam && !onlineCarregado)) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-pp-fundo" style={estiloMarca(marca)}>
        <p className={ROTULO}>Carregando...</p>
      </div>
    );
  }
  if (estado === 'nao_encontrada' || !dados) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-pp-fundo p-6 text-center" style={estiloMarca(marca)}>
        <div>
          <h1 className="text-4xl font-normal text-pp-tinta" style={SERIF}>
            Página não encontrada
          </h1>
          <p className="mt-3 text-sm font-light text-pp-suave">Confira se o endereço está correto.</p>
        </div>
      </div>
    );
  }

  const agendar = (servico?: string) =>
    dados.telefone ? linkWhatsapp(dados.telefone, mensagemAgendamento(dados.nome, servico)) : null;
  const linkPrincipal = agendar();
  const abrirAgendamento = online.length > 0 ? (servicoId: number | null = null) => setAgendando({ servicoId }) : null;
  const abrirPrincipal = abrirAgendamento && (() => abrirAgendamento());
  const temAgendar = Boolean(abrirPrincipal || linkPrincipal);
  const aberto = estaAbertoAgora(dados.horarios);
  const grupos = agruparPorCategoria(dados.servicos);
  // One categoria at a time (the first by default); a search runs over all of
  // them, by the nome de mostra, the only name clients ever see.
  const termo = normalizarBusca(busca);
  const categoriaAtiva = termo
    ? null
    : (grupos.find(([categoria]) => categoria === categoriaFiltro) ?? grupos[0])?.[0] ?? null;
  const gruposVisiveis = grupos
    .filter(([categoria]) => !categoriaAtiva || categoria === categoriaAtiva)
    .map(([categoria, servicos]) => [categoria, servicos.filter((s) => !termo || normalizarBusca(s.nome).includes(termo))] as const)
    .filter(([, servicos]) => servicos.length > 0);
  // Who performs the chosen categoria's serviços (only those booked online
  // carry their profissionais), and the Agenda narrowed to them.
  const daCategoriaAtiva = categoriaAtiva
    ? online.filter((s) => (s.categoria?.trim() || 'Outros') === categoriaAtiva)
    : [];
  const quemAtende = profissionaisDosServicos(daCategoriaAtiva);
  const daCategoria = categoriaAtiva && grupos.length > 1 ? daCategoriaAtiva : online;
  const onlineDaCategoria = daCategoria.length > 0 ? daCategoria : online;
  const temHorarios = dados.horarios.length > 0;
  const temContato = Boolean(dados.endereco || dados.telefone || dados.instagram);

  const promocao = dados.promocao ?? null;
  const fecharAviso = () => {
    if (promocao) fecharAvisoGuardado(chaveAviso(dados.slug, promocao.titulo));
    setAvisoAberto(false);
  };
  const abrirPromocao = () => {
    fecharAviso();
    document.getElementById('promocao')?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
  };

  // A name under "Quem atende" opens that profissional's agenda.
  const abrirProfissional = (id: number) => {
    setProfissionalAberto(id);
    document.getElementById('profissionais')?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
  };
  const escolherNaAgenda = (horario: EscolhaAgenda) =>
    setAgendando({
      // One serviço fits there (or the Agenda was narrowed to one): nothing left to choose.
      servicoId: horario.servicoIds.length === 1 ? horario.servicoIds[0] : null,
      horario,
    });

  // On a profissional's page the sections live on the salão's main page.
  const paginaDoSalao = `/s/${encodeURIComponent(dados.slug)}`;
  const base = profissionalParam ? paginaDoSalao : '';
  const links = [
    grupos.length > 0 && { href: `${base}#servicos`, titulo: 'Serviços' },
    online.length > 0 && { href: `${base}#profissionais`, titulo: 'Profissionais' },
    online.length > 0 && { href: `${base}#agenda`, titulo: 'Agenda' },
    // Horários and Contato share one section: one link to it keeps the bar
    // from crowding out the salão's name.
    temHorarios && !temContato && { href: `${base}#visite`, titulo: 'Horários' },
    temContato && { href: `${base}#visite`, titulo: 'Contato' },
  ].filter(Boolean) as { href: string; titulo: string }[];

  return (
    <div className="min-h-screen bg-pp-fundo text-pp-tinta antialiased" style={estiloMarca(marca)}>
      {dados.preview && (
        <div className="bg-pp-suave px-4 py-2 text-center text-xs font-light tracking-wide text-pp-fundo">
          Pré-visualização: esta página ainda não foi publicada e só você consegue vê-la.
        </div>
      )}

      <nav className="sticky top-0 z-20 border-b border-pp-borda bg-pp-fundo/95 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 px-6 md:px-10">
          <a href={profissionalParam ? paginaDoSalao : '#topo'} className="flex min-w-0 items-center gap-3">
            {marca.logos ? (
              <img src={marca.logos.simbolo} alt="" className="h-10 w-auto shrink-0" />
            ) : (
              dados.logoUrl && <img src={dados.logoUrl} alt="" className="h-8 w-8 shrink-0 rounded-full object-cover" />
            )}
            <span className="truncate text-sm uppercase tracking-[0.35em]" style={SERIF}>
              {dados.nome}
            </span>
          </a>
          <div className="flex items-center gap-5 md:gap-6">
            <div className="hidden gap-6 xl:flex">
              {links.map((l) => (
                <a key={l.titulo} href={l.href} className={`${ROTULO} transition-colors hover:text-pp-tinta`}>
                  {l.titulo}
                </a>
              ))}
            </div>
            {/* The client's own account at this salão — never the staff login (/login). */}
            {sessao ? (
              <button
                type="button"
                onClick={() => setContaAberta('entrar')}
                className={`${ROTULO} whitespace-nowrap transition-colors hover:text-pp-tinta`}
              >
                Minha conta
              </button>
            ) : (
              <div className="flex items-center gap-4">
                <button
                  type="button"
                  onClick={() => setContaAberta('entrar')}
                  className={`${ROTULO} whitespace-nowrap transition-colors hover:text-pp-tinta`}
                >
                  Entrar
                </button>
                <button
                  type="button"
                  onClick={() => setContaAberta('cadastrar')}
                  className="whitespace-nowrap border border-pp-tinta px-3 py-2 text-[11px] uppercase tracking-[0.3em] transition-colors hover:bg-pp-tinta hover:text-pp-fundo"
                >
                  Criar conta
                </button>
              </div>
            )}
            <Agendar
              onClick={abrirPrincipal}
              href={linkPrincipal}
              rotulo="Agendar horário"
              className="hidden bg-pp-tinta px-5 py-2.5 text-[11px] uppercase tracking-[0.3em] text-pp-fundo transition-colors hover:bg-pp-tinta-hover md:inline-block"
            >
              Agendar
            </Agendar>
          </div>
        </div>
      </nav>

      {profissionalParam ? (
        <main className="px-6 pb-24 pt-8 md:px-10 md:pb-32 md:pt-20">
          <div className="mx-auto max-w-6xl">
            <a href={`${paginaDoSalao}#profissionais`} className={`${ROTULO} transition-colors hover:text-pp-tinta`}>
              ← Todos os profissionais
            </a>
          </div>
          {daPagina ? (
            <>
              <div className="mt-8 md:mt-10">
                <TituloSecao rotulo={dados.nome} titulo={daPagina.nome} />
              </div>
              <div className="mx-auto mt-8 max-w-6xl md:mt-12">
                <Profissionais
                  key={`${versaoAgenda}-${daPagina.id}`}
                  slug={dados.slug}
                  servicos={online}
                  perfis={perfis}
                  escolhidoId={daPagina.id}
                  onEscolherProfissional={() => {}}
                  onEscolher={escolherNaAgenda}
                  fixo
                />
              </div>
            </>
          ) : (
            <div className="py-24 text-center">
              <h1 className="text-4xl font-normal" style={SERIF}>
                Profissional não encontrado
              </h1>
              <p className="mt-3 text-sm font-light text-pp-suave">
                Este link não está mais ativo.{' '}
                <a href={`${paginaDoSalao}#profissionais`} className="underline hover:text-pp-tinta">
                  Ver os profissionais do {dados.nome}
                </a>
                .
              </p>
            </div>
          )}
        </main>
      ) : (
        <>
        <header
          id="topo"
          className="relative flex min-h-[82vh] flex-col items-center justify-center overflow-hidden bg-pp-tinta px-6 py-24 text-center text-pp-fundo"
        >
          {/* Soft vignette so the near-black hero reads as lit, not flat. */}
          <div
            className="pointer-events-none absolute inset-0"
            style={{ background: 'radial-gradient(ellipse at 50% 35%, rgb(var(--pp-detalhe) / 0.18), transparent 65%)' }}
            aria-hidden
          />
          <div className="relative flex flex-col items-center">
            {!marca.logos && dados.logoUrl && (
              <img src={dados.logoUrl} alt={`Logo ${dados.nome}`} className="mb-10 h-20 w-20 rounded-full object-cover ring-1 ring-pp-fundo/30" />
            )}
            <p className="flex items-center gap-2 text-[11px] uppercase tracking-[0.3em] text-pp-detalhe">
              <span className={`inline-block h-1.5 w-1.5 rounded-full ${aberto ? 'bg-pp-aberto' : 'bg-pp-suave'}`} />
              {aberto ? 'Aberto agora' : 'Fechado agora'}
            </p>
            {marca.logos ? (
              // A brand's logo is closed artwork: shown as-is, never retyped.
              <h1 className="mt-10">
                <img src={marca.logos.vertical} alt={dados.nome} className="w-64 md:w-80" />
              </h1>
            ) : (
              <h1 className="mt-6 max-w-4xl text-5xl font-normal leading-[1.05] tracking-tight sm:text-6xl md:text-8xl" style={SERIF}>
                {dados.nome}
              </h1>
            )}
            {dados.descricao && (
              <p className="mt-6 max-w-xl text-2xl leading-snug text-pp-borda md:text-3xl" style={{ ...INFO, fontStyle: 'var(--pp-estilo-frase)' }}>
                {dados.descricao}
              </p>
            )}
            {(temAgendar || dados.telefone) && (
              <div className="mt-12 flex w-full max-w-xs flex-col gap-3 sm:max-w-none sm:flex-row sm:justify-center">
                {abrirPrincipal && (
                  <button
                    type="button"
                    onClick={abrirPrincipal}
                    className="bg-pp-fundo px-8 py-4 text-[11px] font-medium uppercase tracking-[0.3em] text-pp-tinta transition-colors hover:bg-pp-borda"
                  >
                    Agendar online
                  </button>
                )}
                {linkPrincipal && (
                  <a
                    href={linkPrincipal}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={
                      abrirPrincipal
                        ? 'border border-pp-fundo/50 px-8 py-4 text-[11px] uppercase tracking-[0.3em] transition-colors hover:bg-pp-fundo hover:text-pp-tinta'
                        : 'bg-pp-fundo px-8 py-4 text-[11px] font-medium uppercase tracking-[0.3em] text-pp-tinta transition-colors hover:bg-pp-borda'
                    }
                  >
                    Agendar pelo WhatsApp
                  </a>
                )}
                {/* With online booking the hero already has two actions; the phone stays in Contato. */}
                {dados.telefone && !abrirPrincipal && (
                  <a
                    href={`tel:${dados.telefone.replace(/\D/g, '')}`}
                    className="border border-pp-fundo/50 px-8 py-4 text-[11px] uppercase tracking-[0.3em] transition-colors hover:bg-pp-fundo hover:text-pp-tinta"
                  >
                    Ligar para o salão
                  </a>
                )}
              </div>
            )}
            {!sessao && (
              <p className="mt-8 text-sm font-light text-pp-borda">
                Cliente do {dados.nome}?{' '}
                <button type="button" onClick={() => setContaAberta('cadastrar')} className="underline hover:text-pp-fundo">
                  Crie sua conta
                </button>{' '}
                ou{' '}
                <button type="button" onClick={() => setContaAberta('entrar')} className="underline hover:text-pp-fundo">
                  entre
                </button>{' '}
                para agendar online.
              </p>
            )}
          </div>
        </header>

        {promocao && (
          <section id="promocao" className="scroll-mt-16 border-b border-pp-borda bg-pp-fundo-alt px-6 py-20 md:px-10 md:py-24">
            <TituloSecao rotulo={`Promoção${promocaoAte(promocao.ate) ? ` · ${promocaoAte(promocao.ate)}` : ''}`} titulo={promocao.titulo} />
            {promocao.texto && (
              <p className="mx-auto mt-8 max-w-2xl whitespace-pre-line text-center text-2xl leading-snug" style={INFO}>
                {promocao.texto}
              </p>
            )}
            {temAgendar && (
              <div className="mt-10 text-center">
                <Agendar
                  onClick={abrirPrincipal}
                  href={dados.telefone ? linkWhatsapp(dados.telefone, `Olá! Vi a promoção ${promocao.titulo} na página do ${dados.nome} e gostaria de agendar.`) : null}
                  rotulo={`Agendar na promoção ${promocao.titulo}`}
                  className="inline-block bg-pp-tinta px-8 py-4 text-[11px] font-medium uppercase tracking-[0.3em] text-pp-fundo transition-colors hover:bg-pp-tinta-hover"
                >
                  Aproveitar e agendar
                </Agendar>
              </div>
            )}
          </section>
        )}

        {grupos.length > 0 && (
          <section id="servicos" className="scroll-mt-16 px-6 py-24 md:px-10 md:py-32">
            <TituloSecao rotulo="Menu" titulo="Serviços" />
            <div className="mx-auto mt-12 flex max-w-6xl flex-col items-center gap-6">
              <input
                type="search"
                value={busca}
                onChange={(e) => setBusca(e.target.value)}
                placeholder="Buscar serviço"
                aria-label="Buscar serviço"
                className="w-full max-w-sm border-b border-pp-tinta bg-transparent px-1 py-2 text-center text-sm font-light tracking-wide text-pp-tinta placeholder:text-pp-suave focus:outline-none"
              />
              {grupos.length > 1 && (
                <div className="flex flex-wrap justify-center gap-2" role="group" aria-label="Filtrar por categoria">
                  {grupos.map(([categoria]) => {
                    const ativo = categoriaAtiva === categoria;
                    return (
                      <button
                        key={categoria}
                        type="button"
                        aria-pressed={ativo}
                        onClick={() => {
                          setBusca('');
                          setCategoriaFiltro(categoria);
                        }}
                        className={`border px-3 py-1.5 text-[10px] uppercase tracking-[0.25em] transition-colors ${
                          ativo
                            ? 'border-pp-tinta bg-pp-tinta text-pp-fundo'
                            : 'border-pp-borda text-pp-tinta hover:border-pp-tinta'
                        }`}
                      >
                        {categoria}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
            {gruposVisiveis.length === 0 && (
              <p className="mt-12 text-center text-sm font-light text-pp-suave">Nenhum serviço encontrado.</p>
            )}
            <div className="mx-auto mt-16 grid max-w-6xl gap-x-20 gap-y-16 md:grid-cols-2">
              {gruposVisiveis.map(([categoria, servicos]) => (
                <div key={categoria}>
                  <h3 className="border-b border-pp-tinta pb-3 text-2xl uppercase tracking-[0.2em]" style={SERIF}>
                    {categoria}
                  </h3>
                  <ul>
                    {servicos.map((s) => {
                      const link = agendar(s.nome);
                      const reservavel = abrirAgendamento && online.some((o) => o.id === s.id);
                      return (
                        <li key={s.id ?? s.nome} className="border-b border-pp-borda py-5">
                          <div className="flex items-baseline gap-3">
                            <p className="text-2xl leading-tight" style={INFO}>
                              {s.nome}
                            </p>
                            <span className="min-w-4 flex-1 translate-y-[-4px] border-b border-dotted border-pp-detalhe" aria-hidden />
                            <Preco servico={s} modo={dados.exibicaoPrecos} />
                          </div>
                          <div className="mt-1.5 flex items-center justify-between gap-3">
                            <p className="text-xs font-light tracking-wide text-pp-suave">{formatDuracao(s.duracaoMinutos)}</p>
                            <Agendar
                              onClick={reservavel ? () => abrirAgendamento(s.id) : null}
                              href={link}
                              rotulo={reservavel ? `Agendar ${s.nome}` : `Agendar ${s.nome} pelo WhatsApp`}
                              className="border-b border-pp-tinta pb-0.5 text-[10px] uppercase tracking-[0.25em] transition-colors hover:border-pp-suave hover:text-pp-suave"
                            >
                              Agendar
                            </Agendar>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              ))}
            </div>
            {quemAtende.length > 0 && (
              <div role="group" aria-label="Quem atende" className="mx-auto mt-16 max-w-6xl border-t border-pp-borda pt-6 text-center">
                <p className={ROTULO}>Quem atende · {categoriaAtiva}</p>
                <p className="mt-3 text-2xl" style={INFO}>
                  {quemAtende.map((p, i) => (
                    <span key={p.id}>
                      {i > 0 && ' · '}
                      <button
                        type="button"
                        onClick={() => abrirProfissional(p.id)}
                        aria-label={`Ver a agenda de ${p.nome}`}
                        className="underline decoration-pp-detalhe decoration-1 underline-offset-4 transition-colors hover:text-pp-suave"
                      >
                        {p.nome}
                      </button>
                    </span>
                  ))}
                </p>
              </div>
            )}
          </section>
        )}

        {online.length > 0 && (
          <section id="profissionais" className="scroll-mt-16 border-t border-pp-borda bg-pp-fundo-alt px-6 py-24 md:px-10 md:py-32">
            <TituloSecao rotulo="Nossa equipe" titulo="Profissionais" />
            <p className="mx-auto mt-8 max-w-xl text-center text-sm font-light text-pp-suave">
              Escolha quem vai te atender, veja a agenda e toque num horário livre para agendar.
            </p>
            <div className="mx-auto mt-16 max-w-6xl">
              <Profissionais
                key={versaoAgenda}
                slug={dados.slug}
                servicos={online}
                perfis={perfis}
                escolhidoId={profissionalAberto}
                onEscolherProfissional={setProfissionalAberto}
                onEscolher={escolherNaAgenda}
              />
            </div>
          </section>
        )}

        {online.length > 0 && (
          <section id="agenda" className="scroll-mt-16 border-t border-pp-borda px-6 py-24 md:px-10 md:py-32">
            <TituloSecao rotulo="Próximos 3 meses" titulo="Agenda" />
            <p className="mx-auto mt-8 max-w-xl text-center text-sm font-light text-pp-suave">
              Os horários previstos de cada profissional. Escolha um dia e toque num horário livre para agendar.
            </p>
            {onlineDaCategoria !== online && (
              <p className="mx-auto mt-4 max-w-xl text-center text-sm font-light">
                Mostrando quem atende <span className="uppercase tracking-[0.2em]">{categoriaAtiva}</span>.{' '}
                <a href="#servicos" className="underline hover:text-pp-suave">
                  Trocar categoria
                </a>
              </p>
            )}
            <div className="mx-auto mt-16 max-w-6xl">
              <Agenda
                key={`${versaoAgenda}-${categoriaAtiva ?? ''}`}
                slug={dados.slug}
                servicos={onlineDaCategoria}
                comFiltroServico
                onEscolher={escolherNaAgenda}
              />
            </div>
          </section>
        )}

        {(temHorarios || temContato) && (
          <section id="visite" className="scroll-mt-16 border-t border-pp-borda bg-pp-fundo-alt px-6 py-24 md:px-10 md:py-32">
            <TituloSecao rotulo="Visite" titulo="Horários e contato" />
            <div className="mx-auto mt-16 grid max-w-6xl gap-16 md:grid-cols-2 md:gap-20">
              {temHorarios && (
                <div>
                  <p className={ROTULO}>Horário de funcionamento</p>
                  <ul className="mt-4 divide-y divide-pp-divisor border-y border-pp-divisor">
                    {ORDEM_DIAS.map((dia) => {
                      const h = dados.horarios.find((x) => x.diaSemana === dia);
                      if (!h) return null;
                      return (
                        <li key={dia} className="flex items-baseline justify-between py-3.5">
                          <span className="text-xl" style={INFO}>
                            {DIAS[dia]}
                          </span>
                          <span className={`text-sm font-light ${h.aberto ? 'tracking-wide' : 'uppercase tracking-[0.25em] text-pp-suave'}`}>
                            {h.aberto && h.abertura && h.fechamento
                              ? `${h.abertura.slice(0, 5)} às ${h.fechamento.slice(0, 5)}`
                              : 'FECHADO'}
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}
              {temContato && (
                <div className="space-y-10">
                  {dados.endereco && (
                    <div>
                      <p className={ROTULO}>Endereço</p>
                      <a
                        href={linkMaps(dados.endereco)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="mt-3 block text-2xl leading-snug hover:italic md:text-3xl"
                        style={INFO}
                      >
                        {dados.endereco}
                      </a>
                    </div>
                  )}
                  {dados.telefone && (
                    <div>
                      <p className={ROTULO}>Telefone</p>
                      <a href={`tel:${dados.telefone.replace(/\D/g, '')}`} className="mt-3 block text-2xl hover:italic" style={INFO}>
                        {formatTelefone(dados.telefone)}
                      </a>
                    </div>
                  )}
                  {dados.instagram && (
                    <div>
                      <p className={ROTULO}>Instagram</p>
                      <a
                        href={`https://instagram.com/${dados.instagram}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="mt-3 block text-2xl hover:italic"
                        style={INFO}
                      >
                        @{dados.instagram}
                      </a>
                    </div>
                  )}
                </div>
              )}
            </div>
            {dados.endereco && (
              // Keyless Google Maps embed; greyscale keeps it in the page's palette.
              <iframe
                title={`Mapa: ${dados.endereco}`}
                src={`https://www.google.com/maps?q=${encodeURIComponent(dados.endereco)}&output=embed`}
                loading="lazy"
                referrerPolicy="no-referrer-when-downgrade"
                className="mx-auto mt-16 block h-72 w-full max-w-6xl border-0 grayscale md:h-96"
              />
            )}
          </section>
        )}
        </>
      )}

      <footer className="bg-pp-tinta px-6 pb-28 pt-20 text-center text-pp-fundo md:pb-20">
        {marca.logos ? (
          <img src={marca.logos.horizontal} alt={dados.nome} className="mx-auto w-64 md:w-80" />
        ) : (
          <p className="text-3xl uppercase tracking-[0.3em] md:text-4xl" style={SERIF}>
            {dados.nome}
          </p>
        )}
        <Agendar
          onClick={abrirPrincipal}
          href={linkPrincipal}
          rotulo="Agendar horário pelo rodapé"
          className="mt-8 inline-block border border-pp-fundo/60 px-8 py-3 text-[11px] uppercase tracking-[0.3em] transition-colors hover:bg-pp-fundo hover:text-pp-tinta"
        >
          Agende seu horário
        </Agendar>
        <p className="mt-12 text-[10px] uppercase tracking-[0.3em] text-pp-fundo/50">
          © {new Date().getFullYear()} {dados.nome} ·{' '}
          <a href={linkPrivacidade(dados.slug)} className="underline hover:text-pp-fundo">
            Privacidade
          </a>
        </p>
      </footer>

      {/* Mobile keeps the booking action one tap away while scrolling the menu. */}
      {/* On a profissional's page the bar leads to their own agenda instead. */}
      {daPagina ? (
        <div className="fixed inset-x-0 bottom-0 z-20 border-t border-pp-borda bg-pp-fundo/95 p-3 backdrop-blur md:hidden">
          <button
            type="button"
            onClick={() => document.getElementById('agenda-profissional')?.scrollIntoView?.({ behavior: 'smooth', block: 'start' })}
            className="block w-full bg-pp-tinta py-4 text-center text-[11px] font-medium uppercase tracking-[0.3em] text-pp-fundo"
          >
            Ver horários de {daPagina.nome.split(' ')[0]}
          </button>
        </div>
      ) : temAgendar && (
        <div className="fixed inset-x-0 bottom-0 z-20 border-t border-pp-borda bg-pp-fundo/95 p-3 backdrop-blur md:hidden">
          <Agendar
            onClick={abrirPrincipal}
            href={linkPrincipal}
            rotulo={abrirPrincipal ? 'Agendar horário online' : 'Agendar horário pelo WhatsApp'}
            className="block w-full bg-pp-tinta py-4 text-center text-[11px] font-medium uppercase tracking-[0.3em] text-pp-fundo"
          >
            Agendar horário
          </Agendar>
        </div>
      )}

      {promocao && avisoAberto && !agendando && !contaAberta && !profissionalParam && (
        <AvisoPromocao promocao={promocao} onAbrir={abrirPromocao} onFechar={fecharAviso} />
      )}

      {agendando && (
        <AgendamentoOnline
          slug={dados.slug}
          nomeSalao={dados.nome}
          telefoneSalao={dados.telefone}
          exibicaoPrecos={dados.exibicaoPrecos}
          servicos={online}
          servicoInicialId={agendando.servicoId}
          horarioInicial={agendando.horario ?? null}
          sessao={sessao}
          onSessao={setSessao}
          onFechar={fecharAgendamento}
        />
      )}

      {contaAberta && (
        <PainelConta
          slug={dados.slug}
          nomeSalao={dados.nome}
          sessao={sessao}
          modoInicial={contaAberta}
          onSessao={setSessao}
          onFechar={fecharConta}
        />
      )}
    </div>
  );
}
