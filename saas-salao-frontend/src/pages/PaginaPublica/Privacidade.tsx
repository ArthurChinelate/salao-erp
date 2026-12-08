import { ReactNode, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../../services/api';
import { formatTelefone } from '../../utils/format';
import { MARCA_PADRAO, carregarFontes, estiloMarca, marcaDoSalao } from '../../config/marcas';

// Keep equal to POLITICA_PRIVACIDADE_VERSAO in the backend
// (contas/contaCliente.ts): each client's consent records this version.
export const VERSAO_AVISO = '2026-10-21';

interface DadosSalao {
  nome: string;
  slug: string;
  telefone: string | null;
  endereco: string | null;
}

const SERIF = { fontFamily: 'var(--pp-fonte-titulo)' };
const ROTULO = 'text-[11px] uppercase tracking-[0.3em] text-pp-suave';

function Secao({ titulo, children }: { titulo: string; children: ReactNode }) {
  return (
    <section className="mt-10">
      <h2 className="text-2xl font-normal" style={SERIF}>
        {titulo}
      </h2>
      <div className="mt-3 space-y-3 text-sm font-light leading-relaxed">{children}</div>
    </section>
  );
}

// /s/:slug/privacidade — the privacy notice (LGPD, Lei 13.709/2018) a
// client agrees to when creating an account on the salão's page.
export default function Privacidade() {
  const { slug } = useParams<{ slug: string }>();
  const [salao, setSalao] = useState<DadosSalao | null>(null);
  const [naoEncontrada, setNaoEncontrada] = useState(false);
  const marca = salao ? marcaDoSalao(salao.slug) : MARCA_PADRAO;

  useEffect(() => carregarFontes(marca), [marca]);

  useEffect(() => {
    api
      .get<DadosSalao>(`/public/saloes/${encodeURIComponent(slug ?? '')}`)
      .then((res) => {
        setSalao(res.data);
        document.title = `Privacidade · ${res.data.nome}`;
      })
      .catch(() => setNaoEncontrada(true));
  }, [slug]);

  if (naoEncontrada) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-pp-fundo p-6 text-center" style={estiloMarca(marca)}>
        <h1 className="text-4xl font-normal text-pp-tinta" style={SERIF}>
          Página não encontrada
        </h1>
      </div>
    );
  }
  if (!salao) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-pp-fundo" style={estiloMarca(marca)}>
        <p className={ROTULO}>Carregando...</p>
      </div>
    );
  }

  const contato = [salao.telefone && formatTelefone(salao.telefone), salao.endereco].filter(Boolean).join(' · ');

  return (
    <div className="min-h-screen bg-pp-fundo px-6 py-16 text-pp-tinta antialiased md:py-24" style={estiloMarca(marca)}>
      <article className="mx-auto max-w-2xl">
        <Link to={`/s/${salao.slug}`} className={`${ROTULO} hover:text-pp-tinta`}>
          ← {salao.nome}
        </Link>
        <h1 className="mt-8 text-4xl font-normal leading-tight md:text-5xl" style={SERIF}>
          Aviso de privacidade
        </h1>
        <p className="mt-3 text-xs font-light text-pp-suave">
          Versão de {VERSAO_AVISO.split('-').reverse().join('/')} · Lei Geral de Proteção de Dados (Lei nº 13.709/2018)
        </p>

        <Secao titulo="Quem cuida dos seus dados">
          <p>
            O <strong className="font-medium">{salao.nome}</strong> é o controlador dos dados pessoais que você informa ao
            criar sua conta nesta página.{contato && ` Contato: ${contato}.`} A plataforma Salão ERP, que hospeda esta página e a
            agenda do salão, trata os dados apenas em nome do salão.
          </p>
        </Secao>

        <Secao titulo="Quais dados pedimos">
          <p>Somente o necessário para agendar com você:</p>
          <ul className="list-disc space-y-1 pl-5">
            <li>nome, para saber quem você é no atendimento;</li>
            <li>e-mail, para você entrar na sua conta;</li>
            <li>celular, para o salão confirmar e falar com você sobre seus horários;</li>
            <li>CPF, para identificar você com segurança e evitar cadastros duplicados.</li>
          </ul>
          <p>
            Também ficam registrados os horários que você agenda e os atendimentos realizados, e a data em que você
            concordou com este aviso.
          </p>
        </Secao>

        <Secao titulo="Para que usamos">
          <p>
            Para criar e manter sua conta, marcar, confirmar e organizar seus atendimentos no salão. A base legal é o seu
            consentimento e a execução do serviço que você solicita (art. 7º, I e V, da LGPD). Seus dados não são vendidos
            nem compartilhados com terceiros para publicidade.
          </p>
        </Secao>

        <Secao titulo="Quem tem acesso">
          <p>
            A gestão e a recepção do salão veem seus dados para cuidar da agenda. O CPF aparece por completo apenas para
            elas; os profissionais veem o necessário para atender você. Cada salão só acessa os dados de quem se
            cadastrou nele.
          </p>
        </Secao>

        <Secao titulo="Por quanto tempo">
          <p>
            Enquanto sua conta existir. Se você pedir a exclusão, seus dados pessoais são apagados; o salão guarda apenas
            os registros financeiros dos atendimentos, sem nada que identifique você, pelo tempo que a lei exige.
          </p>
        </Secao>

        <Secao titulo="Seus direitos">
          <p>
            Você pode, a qualquer momento, ver e corrigir seus dados e pedir a exclusão da sua conta em{' '}
            <strong className="font-medium">Minha conta</strong>, nesta página. Para revogar o consentimento, tirar
            dúvidas ou exercer outros direitos do art. 18 da LGPD, fale com o salão.
          </p>
        </Secao>
      </article>
    </div>
  );
}
