import { useEffect } from 'react';
import { Link } from 'react-router-dom';

// The product's own landing page at "/" for visitors who aren't logged
// in. It presents the product and links to the login.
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
            <Link
              to="/s/salao-bella-vista"
              className="w-full rounded-md border border-slate-300 px-8 py-3 text-base font-medium text-slate-700 transition-colors hover:bg-white sm:w-auto"
            >
              Veja um salão no Salão ERP
            </Link>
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

      <footer className="px-4 py-14 text-center md:px-10">
        <p className="text-lg font-semibold">Já tem acesso ao Salão ERP?</p>
        <BotaoEntrar className="mt-5" />
        <p className="mt-10 text-xs text-slate-400">© {new Date().getFullYear()} Salão ERP</p>
      </footer>
    </div>
  );
}
