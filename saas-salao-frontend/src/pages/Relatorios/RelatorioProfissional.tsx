import { useEffect, useState } from 'react';
import { api } from '../../services/api';
import { formatBRL } from '../../utils/format';
import { RelatorioDoProfissional, RelatorioProfissional as ResumoEquipe } from './types';
import { DIA_LABEL, NOME_GRANULARIDADE, ORIGEM_LABEL, formatPercentual, inteiro, rotuloBucket } from './periodo';
import { BarrasHorizontais, Cartao, Colunas, CORES, Indicador, TabelaDados, Variacao } from './graficos';

// O relatório de um profissional (Relatórios → Profissionais → nome): os
// mesmos KPIs do salão, só com os serviços e a agenda dele.
export default function RelatorioProfissional({
  id,
  intervalo,
  equipe,
  onTrocar,
}: {
  id: number;
  // [de, ate) em ISO; null enquanto as datas personalizadas não são válidas.
  intervalo: { de: string; ate: string } | null;
  equipe: ResumoEquipe[];
  onTrocar: (id: number | null) => void;
}) {
  const [r, setR] = useState<RelatorioDoProfissional | null>(null);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState<string | null>(null);

  useEffect(() => {
    if (!intervalo) return;
    setCarregando(true);
    setErro(null);
    api
      .get<RelatorioDoProfissional>(`/relatorios/profissionais/${id}`, { params: intervalo })
      .then((res) => setR(res.data))
      .catch(() => setErro('Não foi possível carregar o relatório deste profissional.'))
      .finally(() => setCarregando(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- refetch only when the dates change
  }, [id, intervalo?.de, intervalo?.ate]);

  // A equipe do período pode não incluir alguém aberto por link; mantém na lista.
  const opcoes = equipe.map((p) => ({ id: p.id, nome: p.nome }));
  if (r && !opcoes.some((p) => p.id === id)) opcoes.push({ id: r.profissional.id, nome: r.profissional.nome });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <button onClick={() => onTrocar(null)} className="text-sm text-slate-500 hover:text-slate-800">
          ← Equipe toda
        </button>
        <select
          aria-label="Profissional"
          value={id}
          onChange={(e) => onTrocar(Number(e.target.value))}
          className="rounded border border-slate-300 bg-white px-2 py-1.5 text-sm text-slate-800"
        >
          {opcoes.map((p) => (
            <option key={p.id} value={p.id}>
              {p.nome}
            </option>
          ))}
        </select>
      </div>

      {erro && <p className="text-sm text-red-600">{erro}</p>}
      {!r && carregando && !erro && <p className="text-sm text-slate-500">Carregando…</p>}
      {r && !erro && (
        <div className={`space-y-4 ${carregando ? 'opacity-60' : ''}`}>
          <Conteudo r={r} />
        </div>
      )}
    </div>
  );
}

function Conteudo({ r }: { r: RelatorioDoProfissional }) {
  const { profissional, financeiro, atendimentos, servicos } = r;
  const fin = financeiro.resumo;
  const at = atendimentos.resumo;
  const g = r.periodo.granularidade;

  return (
    <>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="inline-block h-3.5 w-3.5 rounded-full" style={{ backgroundColor: profissional.cor }} />
        <h2 className="text-lg font-semibold text-slate-800">{profissional.nome}</h2>
        <span className="text-sm text-slate-500">
          Comissão de {profissional.comissaoPercentual.toLocaleString('pt-BR')}%
          {profissional.removido ? ' · removido da equipe' : !profissional.ativo ? ' · inativo' : ''}
        </span>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Indicador
          rotulo="Faturamento líquido"
          valor={formatBRL(fin.liquido)}
          variacao={<Variacao atual={fin.liquido} anterior={financeiro.anterior.liquido} />}
          dica="Serviços deste profissional fechados em comanda, já com descontos."
        />
        <Indicador
          rotulo="Participação no salão"
          valor={formatPercentual(r.participacaoNoSalao)}
          variacao={<span className="text-xs text-slate-500">do faturamento líquido</span>}
        />
        <Indicador rotulo="Ticket médio" valor={formatBRL(fin.ticketMedio)} variacao={<Variacao atual={fin.ticketMedio} anterior={financeiro.anterior.ticketMedio} />} />
        <Indicador
          rotulo="Comissões geradas"
          valor={formatBRL(fin.comissoes)}
          variacao={
            <span className="text-xs text-slate-500">
              {formatBRL(r.comissoes.pagas)} pagas · {formatBRL(r.comissoes.pendentes)} a pagar
            </span>
          }
        />
        <Indicador rotulo="Concluídos" valor={inteiro(at.concluidos)} variacao={<Variacao atual={at.concluidos} anterior={atendimentos.anterior.concluidos} />} />
        <Indicador
          rotulo="Horas atendidas"
          valor={`${at.horasAtendidas.toLocaleString('pt-BR')} h`}
          variacao={<Variacao atual={at.horasAtendidas} anterior={atendimentos.anterior.horasAtendidas} />}
        />
        <Indicador
          rotulo="Taxa de falta"
          valor={formatPercentual(at.taxaFalta)}
          variacao={<Variacao atual={at.taxaFalta} anterior={atendimentos.anterior.taxaFalta} menorEMelhor emPontos />}
          dica="Não compareceu ÷ (concluídos + não compareceu)."
        />
        <Indicador
          rotulo="Clientes atendidos"
          valor={inteiro(at.clientesAtendidos)}
          variacao={<span className="text-xs text-slate-500">{inteiro(at.clientesNovos)} novos no salão</span>}
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Cartao titulo={`Faturamento líquido por ${NOME_GRANULARIDADE[g]}`} subtitulo="Pela data do atendimento.">
          <Colunas
            dados={financeiro.serie.map((s) => ({ rotulo: rotuloBucket(s.bucket, g),
              rotuloCurto: rotuloBucket(s.bucket, g, true), valores: { liquido: s.liquido } }))}
            series={[{ chave: 'liquido', nome: 'Faturamento', cor: CORES.serie1 }]}
            formatar={formatBRL}
          />
          <TabelaDados>
            <table className="w-full text-left text-xs">
              <thead className="text-slate-500">
                <tr>
                  <th className="py-1">{g === 'mes' ? 'Mês' : g === 'dia' ? 'Dia' : 'Semana'}</th>
                  <th className="text-right">Faturamento</th>
                  <th className="text-right">Comissões</th>
                </tr>
              </thead>
              <tbody className="tabular-nums">
                {financeiro.serie.map((s) => (
                  <tr key={s.bucket} className="border-t border-slate-100">
                    <td className="py-1">{rotuloBucket(s.bucket, g)}</td>
                    <td className="text-right">{formatBRL(s.liquido)}</td>
                    <td className="text-right">{formatBRL(s.comissoes)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TabelaDados>
        </Cartao>
        <Cartao titulo={`Atendimentos por ${NOME_GRANULARIDADE[g]}`}>
          <Colunas
            dados={atendimentos.serie.map((s) => ({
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
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <Cartao titulo="Serviços que mais fez" subtitulo="Por faturamento líquido.">
          <BarrasHorizontais
            itens={servicos.slice(0, 10).map((s) => ({ rotulo: s.nome, valor: s.liquido, detalhe: `(${s.quantidade})` }))}
            formatar={formatBRL}
            vazio="Nenhum serviço fechado no período."
          />
        </Cartao>
        <Cartao titulo="Clientes que mais voltaram" subtitulo="Atendimentos concluídos no período.">
          <BarrasHorizontais
            itens={r.clientesFrequentes.map((c) => ({ rotulo: c.nome, valor: c.visitas }))}
            formatar={(v) => `${inteiro(v)} ${v === 1 ? 'visita' : 'visitas'}`}
            vazio="Nenhum atendimento concluído no período."
          />
        </Cartao>
        <Cartao titulo="Como foram agendados">
          <BarrasHorizontais
            itens={atendimentos.porOrigem.map((o) => ({
              rotulo: ORIGEM_LABEL[o.origem] ?? o.origem,
              valor: o.quantidade,
              detalhe: at.total > 0 ? `(${formatPercentual(o.quantidade / at.total)})` : undefined,
            }))}
            formatar={inteiro}
          />
        </Cartao>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Cartao titulo="Movimento por dia da semana" subtitulo="Atendimentos não cancelados.">
          <Colunas
            dados={atendimentos.porDiaSemana.map((d) => ({ rotulo: DIA_LABEL[d.dia], valores: { q: d.quantidade } }))}
            series={[{ chave: 'q', nome: 'Atendimentos', cor: CORES.serie1 }]}
            formatar={inteiro}
            altura="h-32"
          />
        </Cartao>
        <Cartao titulo="Horários de pico" subtitulo="Pela hora de início.">
          {atendimentos.porHora.length === 0 ? (
            <p className="text-sm text-slate-500">Sem dados no período.</p>
          ) : (
            <Colunas
              dados={atendimentos.porHora.map((h) => ({ rotulo: `${h.hora}h`, valores: { q: h.quantidade } }))}
              series={[{ chave: 'q', nome: 'Atendimentos', cor: CORES.serie1 }]}
              formatar={inteiro}
              altura="h-32"
            />
          )}
        </Cartao>
      </div>
    </>
  );
}
