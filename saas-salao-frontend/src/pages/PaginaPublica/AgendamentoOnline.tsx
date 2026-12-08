import { FormEvent, useEffect, useRef, useState } from 'react';
import { api } from '../../services/api';
import { buscaCombina, formatBRL } from '../../utils/format';
import BuscaServico from '../../components/BuscaServico';
import { agruparPorCategoria, formatDuracao, linkWhatsapp, profissionaisDaCategoria } from '../../utils/paginaPublica';
import { comTokenCliente } from '../../utils/contaCliente';
import { formatTelefone } from '../../utils/format';
import { AcessoConta, Sessao } from './ContaCliente';
import Agenda, { EscolhaAgenda } from './Agenda';

export interface ProfissionalOnline {
  id: number;
  nome: string;
  duracaoMinutos?: number; // their own time for the serviço (the serviço's default when absent)
}

export interface ServicoOnline {
  id: number;
  nome: string;
  categoria: string | null;
  duracaoMinutos: number;
  valor: number | null;
  sobConsulta?: boolean;
  aPartirDe?: boolean; // this serviço's valor is a starting price
  profissionais: ProfissionalOnline[];
}

interface DiaLivre {
  data: string; // YYYY-MM-DD
  horarios: string[]; // HH:MM
}

interface Confirmacao {
  servico: string | null;
  profissional: string | null;
  data: string;
  hora: string;
  nome: string;
}

type Etapa = 'servico' | 'profissional' | 'horario' | 'dados' | 'feito';

const SERIF = { fontFamily: 'var(--pp-fonte-titulo)' };
const INFO = { fontFamily: 'var(--pp-fonte-info)' };
const ROTULO = 'text-[11px] uppercase tracking-[0.3em] text-pp-suave';
const BOTAO =
  'w-full bg-pp-tinta py-4 text-[11px] font-medium uppercase tracking-[0.3em] text-pp-fundo transition-colors hover:bg-pp-tinta-hover disabled:opacity-50';
const OPCAO = 'w-full border border-pp-borda px-4 py-4 text-left transition-colors hover:border-pp-tinta';

const DIAS_CURTOS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];

const deData = (data: string) => {
  const [ano, mes, dia] = data.split('-').map(Number);
  return new Date(ano, mes - 1, dia);
};

const relativo = (data: string) => {
  const hoje = new Date();
  const amanha = new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate() + 1);
  const d = deData(data);
  if (d.toDateString() === hoje.toDateString()) return 'Hoje';
  if (d.toDateString() === amanha.toDateString()) return 'Amanhã';
  return DIAS_CURTOS[d.getDay()];
};

const diaMes = (data: string) => {
  const d = deData(data);
  return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}`;
};

export const formatarDiaLongo = (data: string) => {
  const d = deData(data);
  const nome = d.toLocaleDateString('pt-BR', { weekday: 'long' });
  return `${nome.charAt(0).toUpperCase()}${nome.slice(1)}, ${diaMes(data)}`;
};

const PERIODOS: Array<{ titulo: string; de: string; ate: string }> = [
  { titulo: 'Manhã', de: '00:00', ate: '12:00' },
  { titulo: 'Tarde', de: '12:00', ate: '18:00' },
  { titulo: 'Noite', de: '18:00', ate: '24:00' },
];

interface Props {
  slug: string;
  nomeSalao: string;
  telefoneSalao: string | null;
  exibicaoPrecos: 'exibir' | 'a_partir_de' | 'ocultar';
  servicos: ServicoOnline[];
  servicoInicialId: number | null;
  // A time already picked on the page's Agenda: only the serviço is left
  // to choose (or nothing, when the Agenda was narrowed to one).
  horarioInicial?: EscolhaAgenda | null;
  // The client's account: booking requires one (logged in on this salão's page).
  sessao: Sessao | null;
  onSessao: (sessao: Sessao | null) => void;
  onFechar: () => void;
}

// "Agendar online" on the public page: serviço → profissional (or sem
// preferência) → dia e horário (the next 7 days, or "Ver agenda completa"
// for the 3-month Agenda) → the client's account (log in or sign up, if
// not yet) → confirm. Started from a time on the page's Agenda, it asks
// only for the serviço. The backend re-checks the time is still free and saves it to the Agenda as origem
// 'online'. Opens as a side panel (full screen on mobile) over the page.
export default function AgendamentoOnline({
  slug,
  nomeSalao,
  telefoneSalao,
  exibicaoPrecos,
  servicos,
  servicoInicialId,
  horarioInicial = null,
  sessao,
  onSessao,
  onFechar,
}: Props) {
  const inicial = servicos.find((s) => s.id === servicoInicialId) ?? null;
  const profissionalDe = (id: number) => servicos.flatMap((s) => s.profissionais).find((p) => p.id === id);
  // The time picked on the page's Agenda, until it's given up (taken meanwhile).
  const [doAgenda, setDoAgenda] = useState<EscolhaAgenda | null>(horarioInicial);
  const [servico, setServico] = useState<ServicoOnline | null>(inicial);
  // undefined = not chosen yet; null = sem preferência.
  const [profissional, setProfissional] = useState<ProfissionalOnline | null | undefined>(() =>
    horarioInicial
      ? profissionalDe(horarioInicial.profissionalId)
      : inicial && inicial.profissionais.length === 1
        ? inicial.profissionais[0]
        : undefined
  );
  const [etapa, setEtapa] = useState<Etapa>(() =>
    horarioInicial
      ? inicial
        ? 'dados'
        : 'servico'
      : !inicial
        ? 'servico'
        : inicial.profissionais.length === 1
          ? 'horario'
          : 'profissional'
  );
  const [dias, setDias] = useState<DiaLivre[] | null>(null);
  const [data, setData] = useState<string | null>(horarioInicial?.data ?? null);
  const [hora, setHora] = useState<string | null>(horarioInicial?.hora ?? null);
  // "Ver agenda completa": the time step shows the 3-month Agenda instead of 7 days.
  const [agendaCompleta, setAgendaCompleta] = useState(false);
  const [buscaServico, setBuscaServico] = useState('');
  // The serviço step opens on the categorias: null = the first one.
  const [categoria, setCategoria] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [confirmacao, setConfirmacao] = useState<Confirmacao | null>(null);
  const painel = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const aoTeclar = (e: KeyboardEvent) => e.key === 'Escape' && onFechar();
    document.addEventListener('keydown', aoTeclar);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', aoTeclar);
      document.body.style.overflow = overflow;
    };
  }, [onFechar]);

  useEffect(() => {
    painel.current?.scrollTo?.({ top: 0 });
  }, [etapa, agendaCompleta]);

  const carregarHorarios = (s: ServicoOnline, p: ProfissionalOnline | null) => {
    setDias(null);
    api
      .get<{ dias: DiaLivre[] }>(`/public/saloes/${encodeURIComponent(slug)}/agendamento/horarios`, {
        params: { servicoId: s.id, ...(p ? { profissionalId: p.id } : {}) },
      })
      .then((res) => {
        setDias(res.data.dias);
        setData((atual) => (atual && res.data.dias.some((d) => d.data === atual) ? atual : res.data.dias[0]?.data ?? null));
      })
      .catch(() => {
        setDias([]);
        setAviso('Não conseguimos carregar os horários agora. Tente de novo em instantes.');
      });
  };

  useEffect(() => {
    if (etapa === 'horario' && servico && profissional !== undefined && dias === null) {
      carregarHorarios(servico, profissional);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [etapa, servico, profissional, dias]);

  const escolherServico = (s: ServicoOnline) => {
    setServico(s);
    if (doAgenda) {
      // Profissional, day and time were picked on the Agenda.
      setAviso(null);
      setEtapa('dados');
      return;
    }
    setDias(null);
    setHora(null);
    setAviso(null);
    if (s.profissionais.length === 1) {
      setProfissional(s.profissionais[0]);
      setEtapa('horario');
    } else {
      setProfissional(undefined);
      setEtapa('profissional');
    }
  };

  const escolherProfissional = (p: ProfissionalOnline | null) => {
    setProfissional(p);
    setDias(null);
    setHora(null);
    setAviso(null);
    setEtapa('horario');
  };

  const voltar = () => {
    setAviso(null);
    if (etapa === 'dados' && doAgenda) setEtapa('servico');
    else if (etapa === 'dados') setEtapa('horario');
    else if (etapa === 'horario') setEtapa(servico && servico.profissionais.length > 1 ? 'profissional' : 'servico');
    else if (etapa === 'profissional') setEtapa('servico');
  };
  const podeVoltar =
    (etapa === 'dados' && !(doAgenda && inicial)) ||
    etapa === 'horario' ||
    (etapa === 'profissional' && servicos.length > 1);

  // A time picked on the expanded Agenda goes straight to the account step.
  const escolherNaAgenda = (escolha: EscolhaAgenda) => {
    setProfissional(profissionalDe(escolha.profissionalId));
    setData(escolha.data);
    setHora(escolha.hora);
    setAviso(null);
    setEtapa('dados');
  };

  const confirmar = async (e: FormEvent) => {
    e.preventDefault();
    if (!servico || !data || !hora || profissional === undefined || !sessao) return;
    setEnviando(true);
    setAviso(null);
    try {
      const res = await api.post<Confirmacao>(
        `/public/saloes/${encodeURIComponent(slug)}/agendamentos`,
        { servicoId: servico.id, profissionalId: profissional?.id ?? null, data, hora },
        comTokenCliente(sessao.token)
      );
      setConfirmacao(res.data);
      setEtapa('feito');
    } catch (err: any) {
      const status = err?.response?.status;
      const mensagem = err?.response?.data?.error ?? 'Não foi possível agendar agora. Tente de novo em instantes.';
      setAviso(mensagem);
      if (status === 401) {
        // Logged out meanwhile (expired, or the account was removed).
        onSessao(null);
        setAviso('Entre na sua conta de novo para agendar.');
      }
      if (status === 409) {
        // Taken meanwhile: back to the times, freshly loaded.
        if (doAgenda) {
          // The page's Agenda picked it: choose again on the Agenda.
          setDoAgenda(null);
          setAgendaCompleta(true);
        }
        setHora(null);
        setDias(null);
        setEtapa('horario');
      }
    } finally {
      setEnviando(false);
    }
  };

  const preco = (s: ServicoOnline) => {
    if (exibicaoPrecos === 'ocultar') return null;
    if (s.sobConsulta) return 'Sob consulta';
    if (s.valor === null) return null;
    return `${exibicaoPrecos === 'a_partir_de' || s.aPartirDe ? 'a partir de ' : ''}${formatBRL(s.valor)}`;
  };

  const resumo = servico && (
    <div className="border-y border-pp-borda py-4 text-sm font-light">
      <p className="text-xl text-pp-tinta" style={INFO}>
        {servico.nome}
      </p>
      <p className="mt-1 text-pp-suave">
        {formatDuracao(profissional?.duracaoMinutos ?? servico.duracaoMinutos)}
        {profissional !== undefined && ` · ${profissional ? `com ${profissional.nome}` : 'Sem preferência de profissional'}`}
      </p>
      {data && hora && etapa !== 'horario' && (
        <p className="mt-1 text-pp-tinta">
          {formatarDiaLongo(data)} às {hora}
        </p>
      )}
    </div>
  );

  const diaEscolhido = dias?.find((d) => d.data === data) ?? null;
  const verAgendaCompleta = (
    <button
      type="button"
      onClick={() => {
        setAviso(null);
        setAgendaCompleta(true);
      }}
      className="mt-4 w-full border border-pp-tinta py-3 text-[11px] uppercase tracking-[0.3em] transition-colors hover:bg-pp-tinta hover:text-pp-fundo"
    >
      Ver agenda completa · 3 meses
    </button>
  );
  const expandido = etapa === 'horario' && agendaCompleta;
  // On a time from the page's Agenda, only the serviços that fit it.
  const candidatos = doAgenda ? servicos.filter((s) => doAgenda.servicoIds.includes(s.id)) : servicos;
  // One categoria at a time, like the page's menu; a search runs over all of them.
  const categorias = agruparPorCategoria(candidatos);
  const categoriaAtiva = buscaServico.trim()
    ? null
    : ((categorias.find(([c]) => c === categoria) ?? categorias[0])?.[0] ?? null);
  const opcoesServico = candidatos.filter(
    (s) =>
      buscaCombina(buscaServico, s.nome) && (!categoriaAtiva || (s.categoria?.trim() || 'Outros') === categoriaAtiva)
  );
  const quemAtende = categoriaAtiva ? profissionaisDaCategoria(candidatos, categoriaAtiva) : [];

  return (
    <div className="fixed inset-0 z-40 flex justify-end">
      <button type="button" aria-label="Fechar agendamento" className="absolute inset-0 bg-pp-tinta/60" onClick={onFechar} />
      <div
        ref={painel}
        role="dialog"
        aria-modal="true"
        aria-labelledby="agendamento-online-titulo"
        className={`rolagem relative flex h-full w-full flex-col overflow-y-auto overscroll-contain bg-pp-fundo text-pp-tinta shadow-2xl ${
          expandido ? 'md:max-w-4xl' : 'md:max-w-md'
        }`}
      >
        <div className="sticky top-0 z-10 flex items-center justify-between border-b border-pp-borda bg-pp-fundo px-6 py-4">
          {podeVoltar ? (
            <button type="button" onClick={voltar} className={`${ROTULO} hover:text-pp-tinta`}>
              ← Voltar
            </button>
          ) : (
            <span className={ROTULO}>{nomeSalao}</span>
          )}
          <button type="button" onClick={onFechar} aria-label="Fechar" className="text-2xl leading-none text-pp-suave hover:text-pp-tinta">
            ×
          </button>
        </div>

        <div className="flex-1 px-6 pb-10 pt-8">
          {etapa !== 'feito' && (
            <h2 id="agendamento-online-titulo" className="text-3xl font-normal leading-tight" style={SERIF}>
              {etapa === 'servico' && 'Qual serviço?'}
              {etapa === 'profissional' && 'Com quem?'}
              {etapa === 'horario' && (expandido ? 'Agenda' : 'Escolha dia e horário')}
              {etapa === 'dados' && (sessao ? 'Confirme seu horário' : 'Entre para agendar')}
            </h2>
          )}

          {aviso && (
            <p role="alert" className="mt-4 border-l-2 border-pp-tinta bg-pp-fundo-alt px-4 py-3 text-sm">
              {aviso}
            </p>
          )}

          {etapa === 'servico' && doAgenda && (
            <p className="mt-6 border-y border-pp-borda py-4 text-sm font-light text-pp-tinta">
              {formatarDiaLongo(doAgenda.data)} às {doAgenda.hora}
              {profissional ? ` · com ${profissional.nome}` : ''}
            </p>
          )}

          {etapa === 'servico' && categorias.length > 1 && (
            <div className="mt-6">
              <p className={ROTULO}>Categorias</p>
              <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label="Categorias">
                {categorias.map(([c]) => {
                  const ativo = categoriaAtiva === c;
                  return (
                    <button
                      key={c}
                      type="button"
                      aria-pressed={ativo}
                      onClick={() => {
                        setBuscaServico('');
                        setCategoria(c);
                      }}
                      className={`border px-3 py-2 text-[10px] uppercase tracking-[0.25em] transition-colors ${
                        ativo ? 'border-pp-tinta bg-pp-tinta text-pp-fundo' : 'border-pp-borda hover:border-pp-tinta'
                      }`}
                    >
                      {c}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {etapa === 'servico' && (
            <div className="mt-6">
              <BuscaServico
                valor={buscaServico}
                onChange={setBuscaServico}
                className="w-full border-b border-pp-tinta bg-transparent px-1 py-2 text-sm font-light tracking-wide text-pp-tinta placeholder:text-pp-suave focus:outline-none"
              />
            </div>
          )}

          {etapa === 'servico' && opcoesServico.length === 0 && (
            <p className="mt-6 text-sm font-light text-pp-suave">Nenhum serviço encontrado.</p>
          )}

          {etapa === 'servico' && (
            <ul className="mt-6 space-y-3">
              {opcoesServico.map((s) => (
                <li key={s.id}>
                  <button type="button" className={OPCAO} onClick={() => escolherServico(s)}>
                    <span className="flex items-baseline justify-between gap-3">
                      <span className="text-xl" style={INFO}>
                        {s.nome}
                      </span>
                      {preco(s) && <span className="whitespace-nowrap text-sm text-pp-tinta">{preco(s)}</span>}
                    </span>
                    <span className="mt-1 block text-xs font-light text-pp-suave">{formatDuracao(s.duracaoMinutos)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}

          {etapa === 'servico' && categoriaAtiva && quemAtende.length > 0 && (
            <div className="mt-8 border-t border-pp-borda pt-4">
              <p className={ROTULO}>Quem atende · {categoriaAtiva}</p>
              <p className="mt-2 text-lg" style={INFO}>
                {quemAtende.join(' · ')}
              </p>
            </div>
          )}

          {etapa === 'profissional' && servico && (
            <>
              <div className="mt-6">{resumo}</div>
              <ul className="mt-6 space-y-3">
                <li>
                  <button type="button" className={OPCAO} onClick={() => escolherProfissional(null)}>
                    <span className="text-xl" style={INFO}>
                      Sem preferência
                    </span>
                    <span className="mt-1 block text-xs font-light text-pp-suave">Mostra todos os horários livres</span>
                  </button>
                </li>
                {servico.profissionais.map((p) => (
                  <li key={p.id}>
                    <button type="button" className={OPCAO} onClick={() => escolherProfissional(p)}>
                      <span className="text-xl" style={INFO}>
                        {p.nome}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}

          {etapa === 'horario' && servico && expandido && (
            <>
              <div className="mt-6">{resumo}</div>
              <button
                type="button"
                onClick={() => setAgendaCompleta(false)}
                className="mt-6 text-xs underline hover:text-pp-suave"
              >
                Ver só os próximos 7 dias
              </button>
              <div className="mt-8">
                <Agenda
                  slug={slug}
                  servicos={servicos}
                  servicoId={servico.id}
                  profissionalId={profissional?.id ?? null}
                  onEscolher={escolherNaAgenda}
                />
              </div>
            </>
          )}

          {etapa === 'horario' && servico && !expandido && (
            <>
              <div className="mt-6">{resumo}</div>
              {dias === null ? (
                <p className={`${ROTULO} mt-8`}>Buscando horários...</p>
              ) : dias.length === 0 ? (
                <p className="mt-8 text-sm font-light text-pp-suave">
                  Não há horários livres nos próximos 7 dias
                  {profissional ? ` com ${profissional.nome}` : ''}. Veja mais datas na agenda completa.
                  {telefoneSalao && (
                    <>
                      {' '}
                      <a
                        href={linkWhatsapp(telefoneSalao, `Olá! Gostaria de agendar: ${servico.nome}.`)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="underline"
                      >
                        Fale com o salão pelo WhatsApp
                      </a>
                      .
                    </>
                  )}
                </p>
              ) : null}
              {dias !== null && dias.length === 0 && verAgendaCompleta}
              {dias !== null && dias.length > 0 && (
                <>
                  <p className={`${ROTULO} mt-8`}>Dia</p>
                  <div className="-mx-6 mt-3 flex gap-2 overflow-x-auto px-6 pb-2" role="group" aria-label="Dias disponíveis">
                    {dias.map((d) => {
                      const ativo = d.data === data;
                      return (
                        <button
                          key={d.data}
                          type="button"
                          aria-pressed={ativo}
                          aria-label={formatarDiaLongo(d.data)}
                          onClick={() => {
                            setData(d.data);
                            setHora(null);
                          }}
                          className={`min-w-[4.5rem] shrink-0 border px-3 py-3 text-center transition-colors ${
                            ativo ? 'border-pp-tinta bg-pp-tinta text-pp-fundo' : 'border-pp-borda hover:border-pp-tinta'
                          }`}
                        >
                          <span className="block text-[10px] uppercase tracking-[0.2em]">{relativo(d.data)}</span>
                          <span className="mt-1 block text-lg" style={INFO}>
                            {diaMes(d.data)}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                  {verAgendaCompleta}

                  {diaEscolhido &&
                    PERIODOS.map((periodo) => {
                      const doPeriodo = diaEscolhido.horarios.filter((h) => h >= periodo.de && h < periodo.ate);
                      if (doPeriodo.length === 0) return null;
                      return (
                        <div key={periodo.titulo} className="mt-6">
                          <p className={ROTULO}>{periodo.titulo}</p>
                          <div className="mt-3 grid grid-cols-4 gap-2">
                            {doPeriodo.map((h) => (
                              <button
                                key={h}
                                type="button"
                                aria-pressed={h === hora}
                                onClick={() => setHora(h)}
                                className={`border py-2.5 text-sm transition-colors ${
                                  h === hora ? 'border-pp-tinta bg-pp-tinta text-pp-fundo' : 'border-pp-borda hover:border-pp-tinta'
                                }`}
                              >
                                {h}
                              </button>
                            ))}
                          </div>
                        </div>
                      );
                    })}

                  <button
                    type="button"
                    className={`${BOTAO} mt-8`}
                    disabled={!data || !hora}
                    onClick={() => {
                      setAviso(null);
                      setEtapa('dados');
                    }}
                  >
                    Continuar
                  </button>
                </>
              )}
            </>
          )}

          {etapa === 'dados' && !sessao && (
            <div className="mt-6">
              {resumo}
              <p className="mt-6 text-sm font-light text-pp-suave">
                Para agendar online, entre na sua conta do {nomeSalao} ou crie uma em poucos segundos.
              </p>
              <AcessoConta
                slug={slug}
                nomeSalao={nomeSalao}
                modoInicial="cadastrar"
                onEntrou={(nova) => {
                  setAviso(null);
                  onSessao(nova);
                }}
              />
            </div>
          )}

          {etapa === 'dados' && sessao && (
            <form onSubmit={confirmar} className="mt-6 space-y-6">
              {resumo}
              <div className="text-sm font-light">
                <p className={ROTULO}>Agendando como</p>
                <p className="mt-2 text-xl" style={INFO}>
                  {sessao.conta.nome}
                </p>
                <p className="text-pp-suave">
                  {formatTelefone(sessao.conta.telefone)} · {sessao.conta.email}
                </p>
                <button type="button" onClick={() => onSessao(null)} className="mt-2 text-xs underline">
                  Não é você? Sair
                </button>
              </div>
              <button type="submit" className={BOTAO} disabled={enviando}>
                {enviando ? 'Agendando...' : 'Confirmar agendamento'}
              </button>
            </form>
          )}

          {etapa === 'feito' && confirmacao && (
            <div className="pt-6 text-center">
              <p className={ROTULO}>Agendamento confirmado</p>
              <h2 id="agendamento-online-titulo" className="mt-4 text-4xl font-normal leading-tight" style={SERIF}>
                Até breve, {confirmacao.nome.split(' ')[0]}!
              </h2>
              <span className="mx-auto mt-6 block h-px w-12 bg-pp-detalhe" aria-hidden />
              <div className="mt-8 space-y-1 text-left">
                <p className="text-2xl" style={INFO}>
                  {confirmacao.servico}
                </p>
                {confirmacao.profissional && <p className="text-sm font-light">com {confirmacao.profissional}</p>}
                <p className="text-sm font-light">
                  {formatarDiaLongo(confirmacao.data)} às {confirmacao.hora}
                </p>
              </div>
              <p className="mt-8 text-left text-sm font-light text-pp-suave">
                Seu horário já está na agenda do {nomeSalao} e aparece em Minha conta. Se precisar remarcar ou
                cancelar, fale com o salão{telefoneSalao ? ' pelo WhatsApp.' : '.'}
              </p>
              {telefoneSalao && (
                <a
                  href={linkWhatsapp(
                    telefoneSalao,
                    `Olá! Agendei ${confirmacao.servico} para ${formatarDiaLongo(confirmacao.data)} às ${confirmacao.hora} pela página do salão.`
                  )}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-6 block border border-pp-tinta py-4 text-[11px] uppercase tracking-[0.3em] transition-colors hover:bg-pp-tinta hover:text-pp-fundo"
                >
                  Falar com o salão
                </a>
              )}
              <button type="button" onClick={onFechar} className={`${BOTAO} mt-3`}>
                Voltar para a página
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
