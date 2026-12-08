import { useEffect, useMemo, useState } from 'react';
import { Navigate, useSearchParams } from 'react-router-dom';
import { api } from '../../services/api';
import { useAuth } from '../../contexts/AuthContext';
import { buscaCombina, formatBRL } from '../../utils/format';
import CampoBusca from '../../components/CampoBusca';
import { Relatorio } from './types';
import {
  PERIODOS,
  PeriodoRelatorio,
  DatasPersonalizadas,
  NOME_GRANULARIDADE,
  datasDoIntervalo,
  formatIntervalo,
  intervaloRelatorio,
  validarPersonalizado,
  rotuloBucket,
  formatPercentual,
  ORIGEM_LABEL,
  DIA_LABEL,
  inteiro,
} from './periodo';
import RelatorioProfissional from './RelatorioProfissional';
import { BarrasHorizontais, Cartao, Colunas, CORES, Indicador, TabelaDados, Variacao } from './graficos';

const ABAS = [
  { id: 'financeiro', label: 'Financeiro' },
  { id: 'atendimentos', label: 'Atendimentos' },
  { id: 'profissionais', label: 'Profissionais' },
  { id: 'servicos', label: 'Serviços' },
] as const;
type Aba = (typeof ABAS)[number]['id'];

const FORMA_LABEL: Record<string, string> = { pix: 'PIX', dinheiro: 'Dinheiro', cartao: 'Cartão' };
const brlCurto = (v: number) =>
  v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 });

function AbaFinanceiro({ r }: { r: Relatorio }) {
  const { resumo, anterior, serie, formasPagamento } = r.financeiro;
  const g = r.periodo.granularidade;
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-6">
        <Indicador
          rotulo="Faturamento líquido"
          valor={formatBRL(resumo.liquido)}
          variacao={<Variacao atual={resumo.liquido} anterior={anterior.liquido} />}
          dica="Soma das comandas fechadas, já com os descontos."
        />
        <Indicador rotulo="Ticket médio" valor={formatBRL(resumo.ticketMedio)} variacao={<Variacao atual={resumo.ticketMedio} anterior={anterior.ticketMedio} />} />
        <Indicador rotulo="Comandas fechadas" valor={inteiro(resumo.comandas)} variacao={<Variacao atual={resumo.comandas} anterior={anterior.comandas} />} />
        <Indicador
          rotulo="Descontos concedidos"
          valor={formatBRL(resumo.descontos)}
          variacao={<Variacao atual={resumo.descontos} anterior={anterior.descontos} menorEMelhor />}
          dica={resumo.bruto > 0 ? `${formatPercentual(resumo.descontos / resumo.bruto)} do valor bruto` : undefined}
        />
        <Indicador rotulo="Comissões geradas" valor={formatBRL(resumo.comissoes)} variacao={<Variacao atual={resumo.comissoes} anterior={anterior.comissoes} />} />
        <Indicador
          rotulo="Após comissões"
          dica="Faturamento líquido menos as comissões geradas."
          valor={formatBRL(resumo.resultado)}
          variacao={<Variacao atual={resumo.resultado} anterior={anterior.resultado} />}
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="min-w-0 lg:col-span-2">
          <Cartao
            titulo={`Faturamento líquido por ${NOME_GRANULARIDADE[g]}`}
            subtitulo="Comandas fechadas, pela data do atendimento."
          >
            <Colunas
              dados={serie.map((s) => ({ rotulo: rotuloBucket(s.bucket, g),
              rotuloCurto: rotuloBucket(s.bucket, g, true), valores: { liquido: s.liquido } }))}
              series={[{ chave: 'liquido', nome: 'Faturamento', cor: CORES.serie1 }]}
              formatar={formatBRL}
            />
            <TabelaDados>
              <table className="w-full text-left text-xs">
                <thead className="text-slate-500">
                  <tr><th className="py-1">{g === 'mes' ? 'Mês' : g === 'dia' ? 'Dia' : 'Semana'}</th><th className="text-right">Faturamento</th><th className="text-right">Descontos</th></tr>
                </thead>
                <tbody className="tabular-nums">
                  {serie.map((s) => (
                    <tr key={s.bucket} className="border-t border-slate-100">
                      <td className="py-1">{rotuloBucket(s.bucket, g)}</td>
                      <td className="text-right">{formatBRL(s.liquido)}</td>
                      <td className="text-right">{formatBRL(s.descontos)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TabelaDados>
          </Cartao>
        </div>
        <Cartao titulo="Recebido por forma de pagamento" subtitulo="Sinais e fechamentos registrados no período.">
          <BarrasHorizontais
            itens={formasPagamento.map((f) => ({
              rotulo: FORMA_LABEL[f.forma] ?? f.forma,
              valor: f.valor,
              detalhe: `(${f.quantidade})`,
            }))}
            formatar={formatBRL}
            vazio="Nenhum pagamento registrado no período."
          />
        </Cartao>
      </div>
    </div>
  );
}

function AbaAtendimentos({ r }: { r: Relatorio }) {
  const { resumo, anterior, serie, porOrigem, porDiaSemana, porHora } = r.atendimentos;
  const g = r.periodo.granularidade;
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-6">
        <Indicador rotulo="Atendimentos agendados" valor={inteiro(resumo.total)} variacao={<Variacao atual={resumo.total} anterior={anterior.total} />} />
        <Indicador rotulo="Concluídos" valor={inteiro(resumo.concluidos)} variacao={<Variacao atual={resumo.concluidos} anterior={anterior.concluidos} />} />
        <Indicador
          rotulo="Taxa de falta"
          valor={formatPercentual(resumo.taxaFalta)}
          variacao={<Variacao atual={resumo.taxaFalta} anterior={anterior.taxaFalta} menorEMelhor emPontos />}
          dica="Não compareceu ÷ (concluídos + não compareceu)."
        />
        <Indicador
          rotulo="Taxa de cancelamento"
          valor={formatPercentual(resumo.taxaCancelamento)}
          variacao={<Variacao atual={resumo.taxaCancelamento} anterior={anterior.taxaCancelamento} menorEMelhor emPontos />}
          dica="Cancelados ÷ atendimentos agendados."
        />
        <Indicador rotulo="Clientes atendidos" valor={inteiro(resumo.clientesAtendidos)} variacao={<Variacao atual={resumo.clientesAtendidos} anterior={anterior.clientesAtendidos} />} />
        <Indicador
          rotulo="Clientes novos"
          valor={inteiro(resumo.clientesNovos)}
          variacao={<span className="text-xs text-slate-500">{inteiro(resumo.clientesRecorrentes)} voltaram</span>}
          dica="Primeiro atendimento concluído no salão foi dentro do período."
        />
      </div>

      <Cartao
        titulo={`Atendimentos por ${NOME_GRANULARIDADE[g]}`}
        subtitulo="Pela data agendada. Vários serviços na mesma visita contam como um atendimento."
      >
        <Colunas
          dados={serie.map((s) => ({
            rotulo: rotuloBucket(s.bucket, g),
              rotuloCurto: rotuloBucket(s.bucket, g, true),
            valores: { concluidos: s.concluidos, faltas: s.faltas, cancelados: s.cancelados, confirmados: s.confirmados },
          }))}
          series={[
            { chave: 'concluidos', nome: 'Concluídos', cor: CORES.serie1 },
            { chave: 'faltas', nome: 'Não compareceu', cor: CORES.serie2 },
            { chave: 'cancelados', nome: 'Cancelados', cor: CORES.serie3 },
            { chave: 'confirmados', nome: 'Ainda a realizar', cor: CORES.serie4 },
          ]}
          formatar={inteiro}
        />
      </Cartao>

      <div className="grid gap-4 lg:grid-cols-3">
        <Cartao titulo="Movimento por dia da semana" subtitulo="Atendimentos não cancelados.">
          <Colunas
            dados={porDiaSemana.map((d) => ({ rotulo: DIA_LABEL[d.dia], valores: { q: d.quantidade } }))}
            series={[{ chave: 'q', nome: 'Atendimentos', cor: CORES.serie1 }]}
            formatar={inteiro}
            altura="h-32"
          />
        </Cartao>
        <Cartao titulo="Horários de pico" subtitulo="Atendimentos não cancelados, pela hora de início.">
          {porHora.length === 0 ? (
            <p className="text-sm text-slate-500">Sem dados no período.</p>
          ) : (
            <Colunas
              dados={porHora.map((h) => ({ rotulo: `${h.hora}h`, valores: { q: h.quantidade } }))}
              series={[{ chave: 'q', nome: 'Atendimentos', cor: CORES.serie1 }]}
              formatar={inteiro}
              altura="h-32"
            />
          )}
        </Cartao>
        <Cartao titulo="Como foram agendados">
          <BarrasHorizontais
            itens={porOrigem.map((o) => ({
              rotulo: ORIGEM_LABEL[o.origem] ?? o.origem,
              valor: o.quantidade,
              detalhe: resumo.total > 0 ? `(${formatPercentual(o.quantidade / resumo.total)})` : undefined,
            }))}
            formatar={inteiro}
          />
        </Cartao>
      </div>
    </div>
  );
}

function AbaProfissionais({ r, onAbrir }: { r: Relatorio; onAbrir: (id: number) => void }) {
  const profs = r.profissionais;
  const nome = (p: { nome: string; removido: boolean }) => (p.removido ? `${p.nome} (removida/o)` : p.nome);
  // A busca filtra a tabela; os gráficos seguem mostrando a equipe inteira.
  const [busca, setBusca] = useState('');
  const visiveis = profs.filter((p) => buscaCombina(busca, p.nome));
  return (
    <div className="space-y-4">
      {profs.length > 0 && (
        <div className="rounded-lg bg-white p-4 shadow-sm">
          <p className="text-sm font-medium text-slate-700">Relatório individual</p>
          <div className="mt-2 flex flex-wrap gap-2">
            {profs.map((p) => (
              <button
                key={p.id}
                onClick={() => onAbrir(p.id)}
                className="flex items-center gap-2 rounded-full border border-slate-300 px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-50"
              >
                <span className="inline-block h-2.5 w-2.5 rounded-full" style={{ backgroundColor: p.cor }} />
                {nome(p)}
              </button>
            ))}
          </div>
        </div>
      )}
      <div className="grid gap-4 lg:grid-cols-2">
        <Cartao titulo="Faturamento por profissional" subtitulo="Serviços fechados em comanda, já com descontos.">
          <BarrasHorizontais
            itens={profs.map((p) => ({ rotulo: nome(p), valor: p.liquido }))}
            formatar={formatBRL}
            vazio="Nenhum profissional com movimento no período."
          />
        </Cartao>
        <Cartao titulo="Atendimentos concluídos por profissional">
          <BarrasHorizontais
            itens={[...profs]
              .sort((a, b) => b.concluidos - a.concluidos)
              .map((p) => ({ rotulo: nome(p), valor: p.concluidos, detalhe: `· ${p.horasAtendidas.toLocaleString('pt-BR')} h` }))}
            formatar={inteiro}
            vazio="Nenhum profissional com movimento no período."
          />
        </Cartao>
      </div>

      <Cartao titulo="Desempenho da equipe">
        {profs.length > 0 && (
          <CampoBusca valor={busca} onChange={setBusca} placeholder="Buscar profissional" className="mb-3 w-full sm:w-64" />
        )}
        <div className="-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0">
          <table className="w-full min-w-[640px] text-left text-sm">
            <thead className="text-xs text-slate-500">
              <tr className="border-b border-slate-200">
                <th className="py-2 font-medium">Profissional</th>
                <th className="py-2 text-right font-medium">Faturamento</th>
                <th className="py-2 text-right font-medium">Ticket médio</th>
                <th className="py-2 text-right font-medium">Comissões</th>
                <th className="py-2 text-right font-medium">Descontos</th>
                <th className="py-2 text-right font-medium">Concluídos</th>
                <th className="py-2 text-right font-medium">Faltas</th>
                <th className="py-2 text-right font-medium">Cancelados</th>
              </tr>
            </thead>
            <tbody className="tabular-nums">
              {visiveis.length === 0 && (
                <tr>
                  <td colSpan={8} className="py-3 text-slate-500">
                    {profs.length === 0 ? 'Nenhum profissional com movimento no período.' : 'Nenhum profissional com esse nome.'}
                  </td>
                </tr>
              )}
              {visiveis.map((p) => (
                <tr key={p.id} className="border-b border-slate-100">
                  <td className="py-2">
                    <span className="mr-2 inline-block h-2.5 w-2.5 rounded-full align-middle" style={{ backgroundColor: p.cor }} />
                    <button onClick={() => onAbrir(p.id)} className="text-left text-slate-800 underline-offset-2 hover:underline">
                      {nome(p)}
                    </button>
                  </td>
                  <td className="py-2 text-right">{formatBRL(p.liquido)}</td>
                  <td className="py-2 text-right">{formatBRL(p.ticketMedio)}</td>
                  <td className="py-2 text-right">{formatBRL(p.comissoes)}</td>
                  <td className="py-2 text-right">{formatBRL(p.descontos)}</td>
                  <td className="py-2 text-right">{inteiro(p.concluidos)}</td>
                  <td className="py-2 text-right">
                    {inteiro(p.faltas)}
                    {p.taxaFalta !== null && p.faltas > 0 && <span className="ml-1 text-xs text-slate-500">({formatPercentual(p.taxaFalta)})</span>}
                  </td>
                  <td className="py-2 text-right">{inteiro(p.cancelados)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Cartao>
    </div>
  );
}

function AbaServicos({ r }: { r: Relatorio }) {
  const servicos = r.servicos;
  const porCategoria = new Map<string, { liquido: number; quantidade: number }>();
  for (const s of servicos) {
    const c = s.categoria || 'Sem categoria';
    const atual = porCategoria.get(c) ?? { liquido: 0, quantidade: 0 };
    porCategoria.set(c, { liquido: atual.liquido + s.liquido, quantidade: atual.quantidade + s.quantidade });
  }
  const categorias = [...porCategoria.entries()].sort((a, b) => b[1].liquido - a[1].liquido);
  const totalLiquido = servicos.reduce((acc, s) => acc + s.liquido, 0);
  // A busca (nome ou categoria) filtra só a tabela completa.
  const [busca, setBusca] = useState('');
  const visiveis = servicos.filter((s) => buscaCombina(busca, s.nome, s.categoria));

  return (
    <div className="space-y-4">
      <div className="grid gap-4 lg:grid-cols-3">
        <Cartao titulo="Serviços que mais faturaram" subtitulo="Top 10, já com descontos.">
          <BarrasHorizontais itens={servicos.slice(0, 10).map((s) => ({ rotulo: s.nome, valor: s.liquido }))} formatar={formatBRL} />
        </Cartao>
        <Cartao titulo="Serviços mais realizados" subtitulo="Top 10, em quantidade.">
          <BarrasHorizontais
            itens={[...servicos]
              .sort((a, b) => b.quantidade - a.quantidade)
              .slice(0, 10)
              .map((s) => ({ rotulo: s.nome, valor: s.quantidade }))}
            formatar={inteiro}
          />
        </Cartao>
        <Cartao titulo="Faturamento por categoria">
          <BarrasHorizontais
            itens={categorias.map(([c, v]) => ({
              rotulo: c,
              valor: v.liquido,
              detalhe: totalLiquido > 0 ? `(${formatPercentual(v.liquido / totalLiquido)})` : undefined,
            }))}
            formatar={brlCurto}
          />
        </Cartao>
      </div>

      <Cartao titulo="Todos os serviços realizados">
        {servicos.length === 0 ? (
          <p className="text-sm text-slate-500">Nenhum serviço fechado no período.</p>
        ) : (
          <>
            <CampoBusca valor={busca} onChange={setBusca} placeholder="Buscar serviço ou categoria" className="mb-3 w-full sm:w-64" />
            <div className="-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0">
              <table className="w-full min-w-[520px] text-left text-sm">
                <thead className="text-xs text-slate-500">
                  <tr className="border-b border-slate-200">
                    <th className="py-2 font-medium">Serviço</th>
                    <th className="py-2 font-medium">Categoria</th>
                    <th className="py-2 text-right font-medium">Qtd.</th>
                    <th className="py-2 text-right font-medium">Faturamento</th>
                    <th className="py-2 text-right font-medium">Preço médio</th>
                    <th className="py-2 text-right font-medium">Descontos</th>
                  </tr>
                </thead>
                <tbody className="tabular-nums">
                  {visiveis.length === 0 && (
                    <tr>
                      <td colSpan={6} className="py-3 text-slate-500">
                        Nenhum serviço com esse nome ou categoria.
                      </td>
                    </tr>
                  )}
                  {visiveis.map((s) => (
                    <tr key={s.id} className="border-b border-slate-100">
                      <td className="py-2 text-slate-800">{s.nome}</td>
                      <td className="py-2 text-slate-500">{s.categoria || '—'}</td>
                      <td className="py-2 text-right">{inteiro(s.quantidade)}</td>
                      <td className="py-2 text-right">{formatBRL(s.liquido)}</td>
                      <td className="py-2 text-right">{formatBRL(s.ticketMedio)}</td>
                      <td className="py-2 text-right">{formatBRL(s.descontos)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </Cartao>
    </div>
  );
}

// Relatórios (gestor): KPIs do período escolhido, comparados com o período
// anterior de mesma duração. Aba, período (e as datas de um período
// personalizado: ?periodo=personalizado&de=YYYY-MM-DD&ate=YYYY-MM-DD,
// inclusivas) ficam na URL.
export default function Relatorios() {
  const { usuario } = useAuth();
  const [params, setParams] = useSearchParams();
  const aba: Aba = ABAS.some((a) => a.id === params.get('aba')) ? (params.get('aba') as Aba) : 'financeiro';
  const periodo: PeriodoRelatorio = PERIODOS.some((p) => p.id === params.get('periodo'))
    ? (params.get('periodo') as PeriodoRelatorio)
    : '30dias';
  const deParam = params.get('de') ?? '';
  const ateParam = params.get('ate') ?? '';
  const personalizado = periodo === 'personalizado';
  const erroPeriodo = personalizado ? validarPersonalizado({ de: deParam, ate: ateParam }) : null;
  const intervalo = useMemo(
    () =>
      erroPeriodo
        ? null
        : intervaloRelatorio(periodo, new Date(), personalizado ? { de: deParam, ate: ateParam } : undefined),
    [periodo, personalizado, deParam, ateParam, erroPeriodo]
  );
  const [relatorio, setRelatorio] = useState<Relatorio | null>(null);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState<string | null>(null);
  const souGestor = usuario?.papel === 'gestor';

  useEffect(() => {
    if (!souGestor || !intervalo) return;
    setCarregando(true);
    setErro(null);
    api
      .get<Relatorio>('/relatorios', { params: intervalo })
      .then((res) => setRelatorio(res.data))
      .catch(() => setErro('Não foi possível carregar os relatórios.'))
      .finally(() => setCarregando(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- refetch only when the dates change
  }, [intervalo?.de, intervalo?.ate, souGestor]);

  if (usuario && !souGestor) return <Navigate to="/" replace />;

  // ?profissional=<id> abre o relatório individual (na aba Profissionais).
  const profissionalId = aba === 'profissionais' ? Number(params.get('profissional')) || null : null;
  const mudar = (mudanca: {
    aba?: Aba;
    periodo?: PeriodoRelatorio;
    datas?: Partial<DatasPersonalizadas>;
    profissional?: number | null;
  }) => {
    const novaAba = mudanca.aba ?? aba;
    const novoPeriodo = mudanca.periodo ?? periodo;
    const prof = mudanca.profissional !== undefined ? mudanca.profissional : novaAba === 'profissionais' ? profissionalId : null;
    let datas: Record<string, string> = {};
    if (novoPeriodo === 'personalizado') {
      // Ao escolher "Personalizado", começa pelas datas do período que estava na tela.
      const atuais = personalizado
        ? { de: deParam, ate: ateParam }
        : datasDoIntervalo(intervaloRelatorio(periodo));
      datas = { de: mudanca.datas?.de ?? atuais.de, ate: mudanca.datas?.ate ?? atuais.ate };
    }
    setParams(
      { aba: novaAba, periodo: novoPeriodo, ...datas, ...(prof ? { profissional: String(prof) } : {}) },
      { replace: true }
    );
  };

  return (
    <div className="p-4 sm:p-8">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-slate-800">Relatórios</h1>
          <p className="mt-0.5 text-sm text-slate-500">
            {relatorio && !erroPeriodo
              ? `${formatIntervalo(relatorio.periodo.de, relatorio.periodo.ate)}, comparado com ${formatIntervalo(
                  relatorio.periodo.anteriorDe,
                  relatorio.periodo.de
                )}.`
              : 'Indicadores do período, comparados com o período anterior de mesma duração.'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-sm text-slate-600">
          <label className="flex items-center gap-2">
            Período
            <select
              value={periodo}
              onChange={(e) => mudar({ periodo: e.target.value as PeriodoRelatorio })}
              className="rounded border border-slate-300 bg-white px-2 py-1.5 text-sm text-slate-800"
            >
              {PERIODOS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
          </label>
          {personalizado && (
            <div className="flex items-center gap-2">
              <input
                type="date"
                aria-label="Data inicial"
                value={deParam}
                max={ateParam || undefined}
                onChange={(e) => mudar({ datas: { de: e.target.value } })}
                className="rounded border border-slate-300 bg-white px-2 py-1 text-sm text-slate-800"
              />
              <span>a</span>
              <input
                type="date"
                aria-label="Data final"
                value={ateParam}
                min={deParam || undefined}
                onChange={(e) => mudar({ datas: { ate: e.target.value } })}
                className="rounded border border-slate-300 bg-white px-2 py-1 text-sm text-slate-800"
              />
            </div>
          )}
        </div>
      </div>
      {erroPeriodo && <p className="mt-2 text-sm text-red-600">{erroPeriodo}</p>}

      <div role="tablist" className="mt-4 flex gap-1 overflow-x-auto border-b border-slate-200">
        {ABAS.map((a) => (
          <button
            key={a.id}
            role="tab"
            aria-selected={aba === a.id}
            onClick={() => mudar({ aba: a.id })}
            className={`-mb-px shrink-0 border-b-2 px-3 py-2 text-sm font-medium sm:px-4 ${
              aba === a.id ? 'border-slate-800 text-slate-800' : 'border-transparent text-slate-500 hover:text-slate-700'
            }`}
          >
            {a.label}
          </button>
        ))}
      </div>

      <div className={`mt-6 ${carregando && relatorio ? 'opacity-60' : ''}`}>
        {erro && <p className="text-sm text-red-600">{erro}</p>}
        {!relatorio && carregando && !erro && <p className="text-sm text-slate-500">Carregando…</p>}
        {relatorio && !erro && (
          <>
            {aba === 'financeiro' && <AbaFinanceiro r={relatorio} />}
            {aba === 'atendimentos' && <AbaAtendimentos r={relatorio} />}
            {aba === 'profissionais' && profissionalId === null && (
              <AbaProfissionais r={relatorio} onAbrir={(id) => mudar({ profissional: id })} />
            )}
            {aba === 'profissionais' && profissionalId !== null && (
              <RelatorioProfissional
                id={profissionalId}
                intervalo={intervalo}
                equipe={relatorio.profissionais}
                onTrocar={(id) => mudar({ profissional: id })}
              />
            )}
            {aba === 'servicos' && <AbaServicos r={relatorio} />}
          </>
        )}
      </div>
    </div>
  );
}
