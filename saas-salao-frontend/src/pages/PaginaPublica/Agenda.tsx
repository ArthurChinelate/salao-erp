import { useEffect, useMemo, useState } from 'react';
import { api } from '../../services/api';
import {
  AgendaPublica,
  horariosDoProfissional,
  mesesDaJanela,
  semanasDoMes,
  servicosQueCabem,
} from '../../utils/agendaPublica';
import { formatarDiaLongo, type ServicoOnline } from './AgendamentoOnline';
import { buscaCombina } from '../../utils/format';
import BuscaServico from '../../components/BuscaServico';

export interface EscolhaAgenda {
  profissionalId: number;
  data: string; // YYYY-MM-DD
  hora: string; // HH:MM
  // The serviços (of those the Agenda was showing) that fit at that time.
  servicoIds: number[];
}

const INFO = { fontFamily: 'var(--pp-fonte-info)' };
const ROTULO = 'text-[11px] uppercase tracking-[0.3em] text-pp-suave';
const MESES = [
  'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
  'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro',
];
const INICIAIS = ['D', 'S', 'T', 'Q', 'Q', 'S', 'S'];

interface DiaDoProfissional {
  id: number;
  nome: string;
  expediente: string | null; // null = doesn't work that day
  horarios: Array<{ hora: string; livre: boolean }> | null;
}

interface Props {
  slug: string;
  // Bookable serviços, each with who performs it.
  servicos: ServicoOnline[];
  // Only this serviço's times / only this profissional (the booking panel
  // expanding its 7 days). Without them, any serviço and everyone.
  servicoId?: number | null;
  profissionalId?: number | null;
  // Lets the client narrow the Agenda to one serviço (the page's section).
  comFiltroServico?: boolean;
  // An agenda already loaded by the caller (the Profissionais section, which
  // reads it for every profissional's card): used as-is, not fetched again.
  agendaPronta?: AgendaPublica | null;
  onEscolher: (escolha: EscolhaAgenda) => void;
}

// The Agenda: every profissional's predicted schedule up to 3 months
// ahead (their working hours, minus agendamentos and the time already
// past), as a month calendar and, for the chosen day, each profissional's
// times. A free time opens the booking on it. "Previsto" because it's a
// snapshot: the booking re-checks the time when it's confirmed.
export default function Agenda({
  slug,
  servicos,
  servicoId = null,
  profissionalId = null,
  comFiltroServico = false,
  agendaPronta = null,
  onEscolher,
}: Props) {
  const [agenda, setAgenda] = useState<AgendaPublica | null>(agendaPronta);
  const [erro, setErro] = useState(false);
  const [filtro, setFiltro] = useState<number | null>(servicoId);
  const [buscaServico, setBuscaServico] = useState('');
  const [mes, setMes] = useState(0);
  const [data, setData] = useState<string | null>(null);

  useEffect(() => {
    setErro(false);
    if (agendaPronta) {
      setAgenda(agendaPronta);
      return;
    }
    setAgenda(null);
    api
      .get<AgendaPublica>(`/public/saloes/${encodeURIComponent(slug)}/agenda`)
      .then((res) => setAgenda(res.data))
      .catch(() => setErro(true));
  }, [slug, agendaPronta]);

  const relevantes = useMemo(
    () => (filtro !== null ? servicos.filter((s) => s.id === filtro) : servicos),
    [servicos, filtro]
  );
  const profissionais = useMemo(
    () =>
      (agenda?.profissionais ?? []).filter(
        (p) =>
          (profissionalId === null || p.id === profissionalId) &&
          relevantes.some((s) => s.profissionais.some((x) => x.id === p.id))
      ),
    [agenda, profissionalId, relevantes]
  );

  // Per day, each shown profissional's grid (null = doesn't work that day).
  const porDia = useMemo(() => {
    const mapa = new Map<string, DiaDoProfissional[]>();
    for (const d of agenda?.dias ?? []) {
      mapa.set(
        d.data,
        profissionais.map((p) => {
          const doDia = d.profissionais.find((x) => x.id === p.id);
          return {
            id: p.id,
            nome: p.nome,
            expediente: doDia ? `${doDia.expediente.inicio} às ${doDia.expediente.fim}` : null,
            horarios: doDia ? horariosDoProfissional(doDia, relevantes) : null,
          };
        })
      );
    }
    return mapa;
  }, [agenda, profissionais, relevantes]);
  const temLivre = (d: string) => (porDia.get(d) ?? []).some((p) => p.horarios?.some((h) => h.livre));

  // Lands on the first day with a free time, and keeps a still-valid choice.
  useEffect(() => {
    if (!agenda) return;
    if (data && temLivre(data)) return;
    const primeiro = agenda.dias.find((d) => temLivre(d.data))?.data ?? null;
    setData(primeiro);
    if (primeiro) {
      const meses = mesesDaJanela(agenda.de, agenda.ate);
      const [ano, m] = primeiro.split('-').map(Number);
      setMes(Math.max(0, meses.findIndex((x) => x.ano === ano && x.mes === m - 1)));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [agenda, porDia]);

  if (erro) {
    return <p className="text-sm font-light text-pp-suave">Não conseguimos carregar a agenda agora. Tente de novo em instantes.</p>;
  }
  if (!agenda) return <p className={ROTULO}>Carregando agenda...</p>;

  const meses = mesesDaJanela(agenda.de, agenda.ate);
  const atual = meses[Math.min(mes, meses.length - 1)];
  const doDia = data ? porDia.get(data) ?? [] : [];

  const escolher = (profissional: number, hora: string) => {
    const dia = agenda.dias.find((d) => d.data === data);
    const p = dia?.profissionais.find((x) => x.id === profissional);
    if (!data || !p) return;
    onEscolher({
      profissionalId: profissional,
      data,
      hora,
      servicoIds: servicosQueCabem(relevantes, p, hora).map((s) => s.id),
    });
  };

  return (
    <div>
      {comFiltroServico && servicos.length > 1 && (
        <div className="mb-8">
          <span className={ROTULO}>Serviço</span>
          <BuscaServico
            valor={buscaServico}
            onChange={setBuscaServico}
            className="mt-2 block w-full border-b border-pp-tinta bg-transparent px-1 py-2 text-sm font-light tracking-wide text-pp-tinta placeholder:text-pp-suave focus:outline-none md:max-w-sm"
          />
          <select
            aria-label="Serviço"
            value={filtro ?? ''}
            onChange={(e) => setFiltro(e.target.value ? Number(e.target.value) : null)}
            className="mt-2 block w-full border border-pp-borda bg-pp-fundo px-4 py-3 text-base text-pp-tinta focus:border-pp-tinta focus:outline-none md:max-w-sm"
          >
            <option value="">Todos os serviços</option>
            {/* The chosen one stays listed even when the search no longer matches it. */}
            {servicos
              .filter((s) => s.id === filtro || buscaCombina(buscaServico, s.nome))
              .map((s) => (
                <option key={s.id} value={s.id}>
                  {s.nome}
                </option>
              ))}
          </select>
        </div>
      )}

      <div className="grid gap-10 md:grid-cols-[18rem_minmax(0,1fr)]">
        <div>
          <div className="flex items-center justify-between">
            <button
              type="button"
              aria-label="Mês anterior"
              disabled={mes === 0}
              onClick={() => setMes((m) => m - 1)}
              className="px-2 text-xl text-pp-suave hover:text-pp-tinta disabled:opacity-30"
            >
              ‹
            </button>
            <p className="text-xl" style={INFO} aria-live="polite">
              {MESES[atual.mes]} {atual.ano}
            </p>
            <button
              type="button"
              aria-label="Próximo mês"
              disabled={mes >= meses.length - 1}
              onClick={() => setMes((m) => m + 1)}
              className="px-2 text-xl text-pp-suave hover:text-pp-tinta disabled:opacity-30"
            >
              ›
            </button>
          </div>
          <table className="mt-4 w-full table-fixed text-center" role="grid" aria-label={`${MESES[atual.mes]} ${atual.ano}`}>
            <thead>
              <tr>
                {INICIAIS.map((d, i) => (
                  <th key={i} className="pb-2 text-[10px] font-normal uppercase tracking-[0.2em] text-pp-suave">
                    {d}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {semanasDoMes(atual.ano, atual.mes).map((semana, i) => (
                <tr key={i}>
                  {semana.map((d, j) => {
                    if (!d) return <td key={j} />;
                    const naJanela = d >= agenda.de && d <= agenda.ate;
                    const livre = naJanela && temLivre(d);
                    const ativo = d === data;
                    return (
                      <td key={j} className="p-0.5">
                        <button
                          type="button"
                          disabled={!livre}
                          aria-pressed={ativo}
                          aria-label={`${formatarDiaLongo(d)}${livre ? '' : ', sem horários livres'}`}
                          onClick={() => setData(d)}
                          className={`relative h-10 w-full text-sm transition-colors ${
                            ativo
                              ? 'bg-pp-tinta text-pp-fundo'
                              : livre
                                ? 'hover:bg-pp-fundo-alt'
                                : naJanela
                                  ? 'text-pp-suave/60'
                                  : 'text-pp-suave/30'
                          }`}
                        >
                          {Number(d.slice(8))}
                          {livre && !ativo && (
                            <span className="absolute bottom-1 left-1/2 h-1 w-1 -translate-x-1/2 rounded-full bg-pp-detalhe" aria-hidden />
                          )}
                        </button>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-4 text-xs font-light text-pp-suave">
            Até {formatarDiaLongo(agenda.ate).toLowerCase()}. Agenda prevista: o horário é confirmado na hora de agendar.
          </p>
        </div>

        <div>
          {!data ? (
            <p className="text-sm font-light text-pp-suave">
              Não há horários livres nos próximos 3 meses{filtro !== null ? ' para este serviço' : ''}.
            </p>
          ) : (
            <>
              <p className="text-2xl" style={INFO}>
                {formatarDiaLongo(data)}
              </p>
              <ul className="mt-6 space-y-8">
                {doDia.map((p) => (
                  <li key={p.id}>
                    <div className="flex items-baseline justify-between gap-3 border-b border-pp-borda pb-2">
                      <p className="text-xl" style={INFO}>
                        {p.nome}
                      </p>
                      <p className="text-xs font-light text-pp-suave">
                        {p.expediente ?? 'Não atende neste dia'}
                      </p>
                    </div>
                    {p.horarios && p.horarios.length > 0 && (
                      <div className="mt-3 grid grid-cols-4 gap-2 lg:grid-cols-6" role="group" aria-label={`Horários de ${p.nome}`}>
                        {p.horarios.map((h) =>
                          h.livre ? (
                            <button
                              key={h.hora}
                              type="button"
                              aria-label={`${h.hora} com ${p.nome}`}
                              onClick={() => escolher(p.id, h.hora)}
                              className="border border-pp-borda py-2.5 text-sm transition-colors hover:border-pp-tinta hover:bg-pp-tinta hover:text-pp-fundo"
                            >
                              {h.hora}
                            </button>
                          ) : (
                            <span
                              key={h.hora}
                              aria-label={`${h.hora} ocupado`}
                              className="py-2.5 text-center text-sm text-pp-suave/50 line-through"
                            >
                              {h.hora}
                            </span>
                          )
                        )}
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
