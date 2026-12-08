import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../services/api';
import { formatBRL } from '../../utils/format';
import { formatDuracao } from '../../utils/paginaPublica';
import { carregarFontes, estiloMarca, marcaDoSalao } from '../../config/marcas';

// The product's own landing page at "/" for visitors who aren't logged
// in. It presents the product, links to the login, and showcases one salão
// that already runs on the system, read live from that salão's public page data
// (same unauthenticated endpoint /s/:slug uses), so it never shows anything
// the salão itself hasn't published.
const SLUG_VITRINE = import.meta.env.VITE_VITRINE_SLUG || 'nosso-ritual';
const NOME_VITRINE_PADRAO = 'Nosso Ritual';

interface VitrineDados {
  nome: string;
  slug: string;
  logoUrl: string | null;
  descricao: string | null;
  endereco: string | null;
  exibicaoPrecos: 'exibir' | 'a_partir_de' | 'ocultar';
  servicos: { nome: string; categoria: string | null; duracaoMinutos: number; valor: number | null; sobConsulta?: boolean; aPartirDe?: boolean }[];
}

const RECURSOS = [
  {
    titulo: 'Agenda interativa',
    texto: 'Agendamentos por profissional, horários de funcionamento e escala de cada um, com alertas de encaixe duplo.',
  },
  {
    titulo: 'Atenção agora',
    texto: 'A recepção vê na hora quem chegou, quem está atrasado e quais conversas precisam de resposta.',
  },
  {
    titulo: 'Comandas e pagamentos',
    texto: 'Feche atendimentos com serviços e produtos e registre PIX, cartão ou dinheiro conferidos pela recepção.',
  },
  {
    titulo: 'Comissões e receita',
    texto: 'Comissão de cada profissional calculada a partir das comandas, e a receita do salão por período.',
  },
  {
    titulo: 'Reengajamento',
    texto: 'Saiba quais clientes passaram do tempo de retorno do serviço e chame cada um pelo WhatsApp.',
  },
  {
    titulo: 'Estoque',
    texto: 'Entradas, saídas e ajustes de produtos, com o histórico de cada movimentação.',
  },
];

function useVitrine() {
  const [dados, setDados] = useState<VitrineDados | null>(null);
  useEffect(() => {
    api
      .get<VitrineDados>(`/public/saloes/${encodeURIComponent(SLUG_VITRINE)}`)
      .then((res) => setDados(res.data))
      // Unpublished or unreachable: the section falls back to name + link.
      .catch(() => setDados(null));
  }, []);
  return dados;
}

function BotaoEntrar({ className = '' }: { className?: string }) {
  return (
    <Link
      to="/login"
      className={`inline-block rounded-md bg-slate-900 px-5 py-2.5 text-sm font-medium text-white transition-colors hover:bg-slate-700 ${className}`}
    >
      Acesso da equipe
    </Link>
  );
}

function Vitrine() {
  const dados = useVitrine();
  const marca = marcaDoSalao(dados?.slug ?? SLUG_VITRINE);
  const nome = dados?.nome ?? NOME_VITRINE_PADRAO;
  const linkPagina = `/s/${dados?.slug ?? SLUG_VITRINE}`;
  const servicos = dados?.servicos.slice(0, 4) ?? [];
  const TITULO = { fontFamily: 'var(--pp-fonte-titulo)' };
  const INFO = { fontFamily: 'var(--pp-fonte-info)' };

  useEffect(() => carregarFontes(marca), [marca]);

  // Styled in the salão's own brand (config/marcas.ts), like its public page.
  return (
    <section
      id="nosso-ritual"
      className="scroll-mt-16 bg-pp-tinta px-4 py-20 text-pp-fundo md:px-10 md:py-28"
      style={estiloMarca(marca)}
    >
      <div className="mx-auto grid max-w-6xl items-center gap-12 md:grid-cols-2 md:gap-20">
        <div>
          <p className="text-xs font-medium uppercase tracking-[0.3em] text-pp-detalhe">Quem já usa o Salão ERP</p>
          {marca.logos ? (
            <h2 className="mt-8">
              <img src={marca.logos.horizontal} alt={nome} className="w-72 md:w-96" />
            </h2>
          ) : (
            <div className="mt-6 flex items-center gap-4">
              {dados?.logoUrl && (
                <img
                  src={dados.logoUrl}
                  alt={`Logo ${nome}`}
                  className="h-16 w-16 shrink-0 rounded-full object-cover ring-1 ring-pp-fundo/30"
                />
              )}
              <h2 className="text-4xl leading-tight md:text-6xl" style={TITULO}>
                {nome}
              </h2>
            </div>
          )}
          {dados?.descricao && (
            <p className="mt-8 text-xl text-pp-borda md:text-2xl" style={{ ...INFO, fontStyle: 'var(--pp-estilo-frase)' }}>
              {dados.descricao}
            </p>
          )}
          <p className="mt-6 max-w-md text-sm leading-relaxed text-pp-fundo/70">
            O {nome} organiza agenda, atendimentos e clientes no Salão ERP, e usa a página pública do salão para mostrar seus
            serviços e receber agendamentos pelo WhatsApp.
          </p>
          {dados?.endereco && <p className="mt-3 text-sm text-pp-fundo/50">{dados.endereco}</p>}
          <Link
            to={linkPagina}
            className="mt-10 inline-block bg-pp-fundo px-8 py-4 text-xs font-medium uppercase tracking-[0.3em] text-pp-tinta transition-colors hover:bg-pp-borda"
          >
            Conhecer o {nome}
          </Link>
        </div>

        {servicos.length > 0 && (
          <div className="border border-pp-detalhe/40 bg-pp-fundo/[0.03] p-6 md:p-10">
            <p className="text-xs uppercase tracking-[0.3em] text-pp-detalhe">Alguns serviços</p>
            <ul className="mt-4 divide-y divide-pp-fundo/10">
              {servicos.map((s) => (
                <li key={s.nome} className="flex items-baseline justify-between gap-4 py-4">
                  <div className="min-w-0">
                    <p className="truncate text-lg" style={INFO}>
                      {s.nome}
                    </p>
                    <p className="mt-0.5 text-xs text-pp-fundo/50">{formatDuracao(s.duracaoMinutos)}</p>
                  </div>
                  {dados?.exibicaoPrecos !== 'ocultar' && s.sobConsulta && (
                    <p className="whitespace-nowrap text-[10px] uppercase tracking-[0.2em] text-pp-fundo/50">Sob consulta</p>
                  )}
                  {dados?.exibicaoPrecos !== 'ocultar' && !s.sobConsulta && s.valor !== null && (
                    <p className="whitespace-nowrap text-base" style={INFO}>
                      {(dados?.exibicaoPrecos === 'a_partir_de' || s.aPartirDe) && (
                        <span className="mr-1 text-[10px] uppercase tracking-[0.2em] text-pp-fundo/50">a partir de</span>
                      )}
                      {formatBRL(s.valor)}
                    </p>
                  )}
                </li>
              ))}
            </ul>
            <Link
              to={linkPagina}
              className="mt-6 inline-block border-b border-pp-detalhe pb-0.5 text-xs uppercase tracking-[0.25em] hover:border-pp-fundo"
            >
              Ver todos os serviços
            </Link>
          </div>
        )}
      </div>
    </section>
  );
}

export default function Inicio() {
  useEffect(() => {
    document.title = 'Salão ERP · Gestão para salões de beleza';
  }, []);

  return (
    <div className="min-h-screen bg-white text-slate-900 antialiased">
      <nav className="sticky top-0 z-20 border-b border-slate-200 bg-white/95 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 px-4 md:px-10">
          <span className="text-lg font-semibold tracking-wide">Salão ERP</span>
          <div className="flex items-center gap-6">
            <a href="#recursos" className="hidden text-sm text-slate-600 hover:text-slate-900 sm:inline">
              Recursos
            </a>
            <a href="#nosso-ritual" className="hidden text-sm text-slate-600 hover:text-slate-900 sm:inline">
              Quem usa
            </a>
            <BotaoEntrar />
          </div>
        </div>
      </nav>

      <header className="bg-slate-50 px-4 py-20 md:px-10 md:py-28">
        <div className="mx-auto max-w-3xl text-center">
          <p className="text-xs font-medium uppercase tracking-[0.25em] text-slate-500">Gestão para salões de beleza</p>
          <h1 className="mt-5 text-4xl font-semibold leading-tight tracking-tight md:text-6xl">
            O seu salão inteiro em um só painel
          </h1>
          <p className="mx-auto mt-6 max-w-xl text-lg leading-relaxed text-slate-600">
            Agenda, recepção, comandas, comissões, clientes e estoque, para a gestão, a recepção e cada profissional do
            salão.
          </p>
          <div className="mt-10 flex flex-col items-center justify-center gap-3 sm:flex-row">
            <BotaoEntrar className="w-full px-8 py-3 text-base sm:w-auto" />
            <a
              href="#nosso-ritual"
              className="w-full rounded-md border border-slate-300 px-8 py-3 text-base font-medium text-slate-700 transition-colors hover:bg-white sm:w-auto"
            >
              Ver um salão no Salão ERP
            </a>
          </div>
        </div>
      </header>

      <section id="recursos" className="scroll-mt-16 px-4 py-20 md:px-10 md:py-28">
        <div className="mx-auto max-w-6xl">
          <h2 className="text-center text-3xl font-semibold tracking-tight md:text-4xl">Tudo o que o dia a dia do salão pede</h2>
          <div className="mt-14 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {RECURSOS.map((r) => (
              <div key={r.titulo} className="rounded-lg border border-slate-200 p-6">
                <h3 className="text-lg font-semibold">{r.titulo}</h3>
                <p className="mt-2 text-sm leading-relaxed text-slate-600">{r.texto}</p>
              </div>
            ))}
          </div>
          <p className="mx-auto mt-10 max-w-2xl text-center text-sm text-slate-500">
            Cada salão também ganha a sua própria página pública, sem login, com serviços, horários e contato.
          </p>
        </div>
      </section>

      <Vitrine />

      <footer className="px-4 py-14 text-center md:px-10">
        <p className="text-lg font-semibold">Já tem acesso ao Salão ERP?</p>
        <BotaoEntrar className="mt-5" />
        <p className="mt-10 text-xs text-slate-400">© {new Date().getFullYear()} Salão ERP</p>
      </footer>
    </div>
  );
}
