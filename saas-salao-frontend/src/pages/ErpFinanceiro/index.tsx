import { useCallback, useEffect, useState } from 'react';
import { api } from '../../services/api';
import { useAuth } from '../../contexts/AuthContext';
import { formatBRL } from '../../utils/format';
import { mensagemDeErro } from '../../utils/erro';
import { Abas, Card, Erro, Kpi, Pagina, Tabela, btnCls, btnSecCls, dataBR, fimMesISO, hojeISO, inicioMesISO, inputCls } from '../../components/erp/ui';

type Aba = 'fluxo' | 'dre' | 'receber' | 'pagar' | 'taxas' | 'comissoes' | 'config';

interface Dia { dia: string; entradas: number; saidas: number; entradasPrevistas: number; saidasPrevistas: number; saldoAcumulado: number; saldoProjetado: number }
interface Dre { linhas: Record<string, number | Record<string, number>> }
interface Receber { id: number; descricao: string; origem: string; parcela: number | null; valorBruto: number; taxa: number; valorLiquido: number; vencimento: string; status: string; valorRecebido: number | null; diferenca: number | null }
interface Pagar { id: number; descricao: string; categoria: string; fornecedorNome: string | null; valor: number; vencimento: string; status: string; pagoEm: string | null }
interface Taxa { forma: 'credito' | 'debito' | 'pix'; parcelasDe: number; parcelasAte: number; taxaPercentual: number; prazoDias: number; taxaAntecipacaoMensal: number }
interface Regra { id: number; profissionalNome: string | null; categoria: string | null; servicoNome: string | null; percentual: number; descontarTaxaCartao: boolean; descontarInsumos: boolean }

const CATEGORIAS = ['compra_estoque', 'despesa_operacional', 'aluguel', 'pessoal', 'impostos', 'marketing', 'financeira', 'outros'];
const ROTULO_CAT: Record<string, string> = {
  compra_estoque: 'Compra de estoque', despesa_operacional: 'Despesa operacional', aluguel: 'Aluguel', pessoal: 'Pessoal',
  impostos: 'Impostos', marketing: 'Marketing', financeira: 'Financeira', outros: 'Outros',
};

export default function ErpFinanceiro() {
  const { usuario } = useAuth();
  const pode = (p: string) => usuario?.permissoes?.includes(p as never) ?? usuario?.papel === 'gestor';
  const editar = pode('financeiro.editar');
  const [aba, setAba] = useState<Aba>('fluxo');
  const [de, setDe] = useState(inicioMesISO());
  const [ate, setAte] = useState(fimMesISO());
  const [erro, setErro] = useState<string | null>(null);

  const abas: { id: Aba; label: string }[] = [
    { id: 'fluxo', label: 'Fluxo de caixa' },
    { id: 'dre', label: 'DRE' },
    { id: 'receber', label: 'Contas a receber' },
    { id: 'pagar', label: 'Contas a pagar' },
    { id: 'taxas', label: 'Taxas e prazos' },
    { id: 'comissoes', label: 'Regras de comissão' },
    ...(editar ? [{ id: 'config' as Aba, label: 'Cashback e split' }] : []),
  ];

  return (
    <Pagina
      titulo="Finanças"
      subtitulo="Caixa, competência e recebíveis. Nada aqui movimenta dinheiro: registra o que aconteceu no banco e na maquininha."
      acoes={
        ['fluxo', 'dre', 'receber', 'pagar'].includes(aba) && (
          <div className="flex items-center gap-2 text-sm">
            <input type="date" value={de} onChange={(e) => setDe(e.target.value)} className={inputCls} aria-label="De" />
            <span className="text-slate-400">até</span>
            <input type="date" value={ate} onChange={(e) => setAte(e.target.value)} className={inputCls} aria-label="Até" />
          </div>
        )
      }
    >
      <Abas abas={abas} atual={aba} onChange={(a) => { setErro(null); setAba(a); }} />
      <Erro msg={erro} />
      {aba === 'fluxo' && <Fluxo de={de} ate={ate} onErro={setErro} />}
      {aba === 'dre' && <DreView de={de} ate={ate} onErro={setErro} />}
      {aba === 'receber' && <ContasReceber de={de} ate={ate} editar={editar} onErro={setErro} />}
      {aba === 'pagar' && <ContasPagar de={de} ate={ate} editar={editar} onErro={setErro} />}
      {aba === 'taxas' && <Taxas editar={editar} onErro={setErro} />}
      {aba === 'comissoes' && <Regras editar={pode('comissao.editar')} onErro={setErro} />}
      {aba === 'config' && <Config onErro={setErro} />}
    </Pagina>
  );
}

function Fluxo({ de, ate, onErro }: { de: string; ate: string; onErro: (m: string) => void }) {
  const [dias, setDias] = useState<Dia[]>([]);
  useEffect(() => {
    api.get('/erp/financeiro/fluxo-caixa', { params: { de, ate } }).then((r) => setDias(r.data.dias)).catch((e) => onErro(mensagemDeErro(e, 'Falha ao carregar o fluxo.')));
  }, [de, ate, onErro]);
  const soma = (k: keyof Dia) => dias.reduce((t, d) => t + Number(d[k]), 0);
  const ultimo = dias[dias.length - 1];
  const comMovimento = dias.filter((d) => d.entradas || d.saidas || d.entradasPrevistas || d.saidasPrevistas);
  return (
    <>
      <div className="mb-4 grid gap-3 sm:grid-cols-4">
        <Kpi rotulo="Entradas realizadas" valor={formatBRL(soma('entradas'))} tom="bom" />
        <Kpi rotulo="Saídas realizadas" valor={formatBRL(soma('saidas'))} tom="ruim" />
        <Kpi rotulo="A receber no período" valor={formatBRL(soma('entradasPrevistas'))} />
        <Kpi rotulo="Saldo projetado" valor={formatBRL(ultimo?.saldoProjetado ?? 0)} tom={(ultimo?.saldoProjetado ?? 0) >= 0 ? 'bom' : 'ruim'} />
      </div>
      <Card titulo="Dia a dia">
        <Tabela colunas={['Dia', 'Entradas', 'Saídas', 'Previsto entrar', 'Previsto sair', 'Saldo', 'Projetado']} vazio={comMovimento.length === 0}>
          {comMovimento.map((d) => (
            <tr key={d.dia}>
              <td className="px-2 py-1.5">{dataBR(d.dia.slice(0, 10))}</td>
              <td className="px-2 py-1.5 text-emerald-700">{formatBRL(d.entradas)}</td>
              <td className="px-2 py-1.5 text-red-600">{formatBRL(d.saidas)}</td>
              <td className="px-2 py-1.5">{formatBRL(d.entradasPrevistas)}</td>
              <td className="px-2 py-1.5">{formatBRL(d.saidasPrevistas)}</td>
              <td className="px-2 py-1.5 font-medium">{formatBRL(d.saldoAcumulado)}</td>
              <td className="px-2 py-1.5 text-slate-500">{formatBRL(d.saldoProjetado)}</td>
            </tr>
          ))}
        </Tabela>
      </Card>
    </>
  );
}

const LINHAS_DRE: [string, string, 'soma' | 'sub' | 'total'][] = [
  ['receitaServicos', 'Receita de serviços', 'soma'],
  ['receitaProdutos', 'Receita de produtos', 'soma'],
  ['receitaBruta', 'Receita bruta', 'total'],
  ['descontos', '(−) Descontos', 'sub'],
  ['receitaLiquida', 'Receita líquida', 'total'],
  ['taxasCartao', '(−) Taxas de cartão', 'sub'],
  ['cotaParteParceiros', '(−) Cota-parte de parceiros (Lei 13.352)', 'sub'],
  ['comissoes', '(−) Comissões', 'sub'],
  ['custoInsumos', '(−) Insumos consumidos', 'sub'],
  ['cmvProdutos', '(−) CMV de produtos', 'sub'],
  ['margemContribuicao', 'Margem de contribuição', 'total'],
];

function DreView({ de, ate, onErro }: { de: string; ate: string; onErro: (m: string) => void }) {
  const [dre, setDre] = useState<Dre | null>(null);
  useEffect(() => {
    api.get('/erp/financeiro/dre', { params: { de, ate } }).then((r) => setDre(r.data)).catch((e) => onErro(mensagemDeErro(e, 'Falha ao montar a DRE.')));
  }, [de, ate, onErro]);
  if (!dre) return null;
  const l = dre.linhas as Record<string, number> & { despesas: Record<string, number> };
  return (
    <Card titulo="DRE gerencial (competência)">
      <table className="w-full max-w-xl text-sm">
        <tbody>
          {LINHAS_DRE.map(([k, rot, t]) => (
            <tr key={k} className={t === 'total' ? 'border-t border-slate-200 font-semibold' : ''}>
              <td className={`py-1.5 ${t === 'sub' ? 'pl-4 text-slate-600' : ''}`}>{rot}</td>
              <td className="py-1.5 text-right">{formatBRL(Number(l[k] ?? 0))}</td>
            </tr>
          ))}
          {Object.entries(l.despesas ?? {}).map(([cat, v]) => (
            <tr key={cat}>
              <td className="py-1.5 pl-4 text-slate-600">(−) {ROTULO_CAT[cat] ?? cat}</td>
              <td className="py-1.5 text-right">{formatBRL(-Math.abs(Number(v)))}</td>
            </tr>
          ))}
          <tr className="border-t-2 border-slate-300 text-base font-semibold">
            <td className="py-2">Resultado operacional</td>
            <td className={`py-2 text-right ${l.resultadoOperacional >= 0 ? 'text-emerald-700' : 'text-red-600'}`}>{formatBRL(Number(l.resultadoOperacional))}</td>
          </tr>
        </tbody>
      </table>
    </Card>
  );
}

function ContasReceber({ de, ate, editar, onErro }: { de: string; ate: string; editar: boolean; onErro: (m: string) => void }) {
  const [itens, setItens] = useState<Receber[]>([]);
  const [totais, setTotais] = useState({ aberto: 0, recebido: 0, taxas: 0 });
  const carregar = useCallback(() => {
    api.get('/erp/financeiro/contas-receber', { params: { de, ate } }).then((r) => { setItens(r.data.itens); setTotais(r.data.totais); }).catch((e) => onErro(mensagemDeErro(e, 'Falha ao carregar.')));
  }, [de, ate, onErro]);
  useEffect(carregar, [carregar]);

  const receber = async (c: Receber) => {
    const v = window.prompt(`Valor que caiu no banco para "${c.descricao}"`, c.valorLiquido.toFixed(2));
    if (v === null) return;
    try {
      await api.put(`/erp/financeiro/contas-receber/${c.id}/receber`, { valorRecebido: Number(v.replace(',', '.')) });
      carregar();
    } catch (e) { onErro(mensagemDeErro(e, 'Falha na baixa.')); }
  };
  const antecipar = async (c: Receber) => {
    try {
      const sim = await api.post(`/erp/financeiro/contas-receber/${c.id}/antecipar?simular=1`);
      if (!window.confirm(`Antecipar ${sim.data.dias} dias custa ${formatBRL(sim.data.custo)}. Você recebe ${formatBRL(sim.data.valorAntecipado)}. Confirmar?`)) return;
      await api.post(`/erp/financeiro/contas-receber/${c.id}/antecipar`);
      carregar();
    } catch (e) { onErro(mensagemDeErro(e, 'Falha na antecipação.')); }
  };

  return (
    <>
      <div className="mb-4 grid gap-3 sm:grid-cols-3">
        <Kpi rotulo="Em aberto (líquido)" valor={formatBRL(totais.aberto)} />
        <Kpi rotulo="Recebido" valor={formatBRL(totais.recebido)} tom="bom" />
        <Kpi rotulo="Taxas de cartão" valor={formatBRL(totais.taxas)} tom="ruim" />
      </div>
      <Card titulo="Recebíveis (cartão D+N, PIX, mensalidades)">
        <Tabela colunas={['Vencimento', 'Descrição', 'Bruto', 'Taxa', 'Líquido', 'Situação', '']} vazio={itens.length === 0}>
          {itens.map((c) => (
            <tr key={c.id}>
              <td className="px-2 py-1.5">{dataBR(c.vencimento)}</td>
              <td className="px-2 py-1.5">{c.descricao}{c.parcela ? ` · parc. ${c.parcela}` : ''}</td>
              <td className="px-2 py-1.5">{formatBRL(c.valorBruto)}</td>
              <td className="px-2 py-1.5 text-red-600">{formatBRL(c.taxa)}</td>
              <td className="px-2 py-1.5 font-medium">{formatBRL(c.valorLiquido)}</td>
              <td className="px-2 py-1.5">
                {c.status}
                {c.diferenca ? <span className="ml-1 text-xs text-amber-700">(dif. {formatBRL(c.diferenca)})</span> : null}
              </td>
              <td className="whitespace-nowrap px-2 py-1.5 text-right">
                {editar && c.status === 'aberto' && (
                  <>
                    <button onClick={() => receber(c)} className="mr-2 text-xs text-emerald-700 hover:underline">Conciliar</button>
                    <button onClick={() => antecipar(c)} className="text-xs text-slate-600 hover:underline">Antecipar</button>
                  </>
                )}
              </td>
            </tr>
          ))}
        </Tabela>
      </Card>
    </>
  );
}

function ContasPagar({ de, ate, editar, onErro }: { de: string; ate: string; editar: boolean; onErro: (m: string) => void }) {
  const [itens, setItens] = useState<Pagar[]>([]);
  const [nova, setNova] = useState({ descricao: '', valor: '', vencimento: hojeISO(), categoria: 'despesa_operacional' });
  const carregar = useCallback(() => {
    api.get('/erp/financeiro/contas-pagar', { params: { de, ate } }).then((r) => setItens(r.data.itens)).catch((e) => onErro(mensagemDeErro(e, 'Falha ao carregar.')));
  }, [de, ate, onErro]);
  useEffect(carregar, [carregar]);
  const criar = async () => {
    try {
      await api.post('/erp/financeiro/contas-pagar', { ...nova, valor: Number(nova.valor.replace(',', '.')) });
      setNova({ ...nova, descricao: '', valor: '' });
      carregar();
    } catch (e) { onErro(mensagemDeErro(e, 'Falha ao lançar a conta.')); }
  };
  const acao = async (id: number, a: 'pagar' | 'cancelar') => {
    try { await api.put(`/erp/financeiro/contas-pagar/${id}/${a}`, {}); carregar(); } catch (e) { onErro(mensagemDeErro(e, 'Falha.')); }
  };
  return (
    <>
      {editar && (
        <Card titulo="Lançar despesa">
          <div className="flex flex-wrap gap-2">
            <input placeholder="Descrição" value={nova.descricao} onChange={(e) => setNova({ ...nova, descricao: e.target.value })} className={`${inputCls} flex-1`} aria-label="Descrição" />
            <input placeholder="Valor" value={nova.valor} onChange={(e) => setNova({ ...nova, valor: e.target.value })} className={`${inputCls} w-28`} aria-label="Valor" />
            <input type="date" value={nova.vencimento} onChange={(e) => setNova({ ...nova, vencimento: e.target.value })} className={inputCls} aria-label="Vencimento" />
            <select value={nova.categoria} onChange={(e) => setNova({ ...nova, categoria: e.target.value })} className={inputCls} aria-label="Categoria">
              {CATEGORIAS.map((c) => <option key={c} value={c}>{ROTULO_CAT[c]}</option>)}
            </select>
            <button onClick={criar} disabled={!nova.descricao || !nova.valor} className={btnCls}>Lançar</button>
          </div>
        </Card>
      )}
      <Card titulo="Contas a pagar">
        <Tabela colunas={['Vencimento', 'Descrição', 'Categoria', 'Valor', 'Situação', '']} vazio={itens.length === 0}>
          {itens.map((c) => (
            <tr key={c.id}>
              <td className="px-2 py-1.5">{dataBR(c.vencimento)}</td>
              <td className="px-2 py-1.5">{c.descricao}</td>
              <td className="px-2 py-1.5 text-slate-500">{ROTULO_CAT[c.categoria] ?? c.categoria}</td>
              <td className="px-2 py-1.5 font-medium">{formatBRL(c.valor)}</td>
              <td className="px-2 py-1.5">{c.status === 'pago' ? `pago em ${dataBR(c.pagoEm)}` : c.status}</td>
              <td className="whitespace-nowrap px-2 py-1.5 text-right">
                {editar && c.status === 'aberto' && (
                  <>
                    <button onClick={() => acao(c.id, 'pagar')} className="mr-2 text-xs text-emerald-700 hover:underline">Pagar</button>
                    <button onClick={() => acao(c.id, 'cancelar')} className="text-xs text-red-600 hover:underline">Cancelar</button>
                  </>
                )}
              </td>
            </tr>
          ))}
        </Tabela>
      </Card>
    </>
  );
}

function Taxas({ editar, onErro }: { editar: boolean; onErro: (m: string) => void }) {
  const [taxas, setTaxas] = useState<Taxa[]>([]);
  const [salvo, setSalvo] = useState(false);
  useEffect(() => { api.get('/erp/financeiro/taxas').then((r) => setTaxas(r.data)).catch((e) => onErro(mensagemDeErro(e, 'Falha.'))); }, [onErro]);
  const mudar = (i: number, c: Partial<Taxa>) => setTaxas((t) => t.map((x, j) => (j === i ? { ...x, ...c } : x)));
  const salvar = async () => {
    try { await api.put('/erp/financeiro/taxas', { taxas }); setSalvo(true); setTimeout(() => setSalvo(false), 2000); } catch (e) { onErro(mensagemDeErro(e, 'Falha ao salvar.')); }
  };
  return (
    <Card
      titulo="Taxas da maquininha e prazos de recebimento"
      acoes={editar && (
        <div className="flex gap-2">
          <button className={btnSecCls} onClick={() => setTaxas((t) => [...t, { forma: 'credito', parcelasDe: 1, parcelasAte: 1, taxaPercentual: 3, prazoDias: 30, taxaAntecipacaoMensal: 2 }])}>+ faixa</button>
          <button className={btnCls} onClick={salvar}>{salvo ? 'Salvo' : 'Salvar'}</button>
        </div>
      )}
    >
      <p className="mb-3 text-xs text-slate-500">Ex.: débito 1,5% em D+1; crédito à vista 3% em D+30; crédito 2–6× 4% com parcelas em D+30, D+60... A antecipação usa a taxa mensal pró-rata.</p>
      <Tabela colunas={['Forma', 'Parcelas de', 'até', 'Taxa %', 'Prazo (dias)', 'Antecipação % a.m.', '']} vazio={taxas.length === 0}>
        {taxas.map((t, i) => (
          <tr key={i}>
            <td className="px-2 py-1"><select disabled={!editar} value={t.forma} onChange={(e) => mudar(i, { forma: e.target.value as Taxa['forma'] })} className={inputCls}><option value="credito">Crédito</option><option value="debito">Débito</option><option value="pix">PIX</option></select></td>
            {(['parcelasDe', 'parcelasAte', 'taxaPercentual', 'prazoDias', 'taxaAntecipacaoMensal'] as const).map((k) => (
              <td key={k} className="px-2 py-1"><input disabled={!editar} type="number" step="0.01" value={t[k]} onChange={(e) => mudar(i, { [k]: Number(e.target.value) })} className={`${inputCls} w-24`} aria-label={k} /></td>
            ))}
            <td className="px-2 py-1">{editar && <button onClick={() => setTaxas((x) => x.filter((_, j) => j !== i))} className="text-xs text-red-600">remover</button>}</td>
          </tr>
        ))}
      </Tabela>
    </Card>
  );
}

function Regras({ editar, onErro }: { editar: boolean; onErro: (m: string) => void }) {
  const [regras, setRegras] = useState<Regra[]>([]);
  const [profs, setProfs] = useState<{ id: number; nome: string }[]>([]);
  const [servicos, setServicos] = useState<{ id: number; nome_mostra: string; categoria: string | null }[]>([]);
  const [nova, setNova] = useState({ profissionalId: '', alvo: 'geral', categoria: '', servicoId: '', percentual: '40', descontarTaxaCartao: true, descontarInsumos: false });
  const carregar = useCallback(() => { api.get('/erp/financeiro/regras-comissao').then((r) => setRegras(r.data)).catch((e) => onErro(mensagemDeErro(e, 'Falha.'))); }, [onErro]);
  useEffect(() => {
    carregar();
    api.get('/profissionais').then((r) => setProfs(r.data)).catch(() => {});
    api.get('/servicos').then((r) => setServicos(r.data)).catch(() => {});
  }, [carregar]);
  const categorias = [...new Set(servicos.map((s) => s.categoria).filter(Boolean))] as string[];
  const criar = async () => {
    try {
      await api.post('/erp/financeiro/regras-comissao', {
        profissionalId: nova.profissionalId ? Number(nova.profissionalId) : null,
        categoria: nova.alvo === 'categoria' ? nova.categoria || null : null,
        servicoId: nova.alvo === 'servico' && nova.servicoId ? Number(nova.servicoId) : null,
        percentual: Number(nova.percentual.replace(',', '.')),
        descontarTaxaCartao: nova.descontarTaxaCartao,
        descontarInsumos: nova.descontarInsumos,
      });
      carregar();
    } catch (e) { onErro(mensagemDeErro(e, 'Falha ao criar regra.')); }
  };
  const remover = async (id: number) => { try { await api.delete(`/erp/financeiro/regras-comissao/${id}`); carregar(); } catch (e) { onErro(mensagemDeErro(e, 'Falha.')); } };
  return (
    <>
      {editar && (
        <Card titulo="Nova regra">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <select value={nova.profissionalId} onChange={(e) => setNova({ ...nova, profissionalId: e.target.value })} className={inputCls} aria-label="Profissional">
              <option value="">Todos os profissionais</option>
              {profs.map((p) => <option key={p.id} value={p.id}>{p.nome}</option>)}
            </select>
            <select value={nova.alvo} onChange={(e) => setNova({ ...nova, alvo: e.target.value })} className={inputCls} aria-label="Vale para">
              <option value="geral">Todos os serviços</option><option value="categoria">Uma categoria</option><option value="servico">Um serviço</option>
            </select>
            {nova.alvo === 'categoria' && (
              <select value={nova.categoria} onChange={(e) => setNova({ ...nova, categoria: e.target.value })} className={inputCls} aria-label="Categoria">
                <option value="">Categoria...</option>{categorias.map((c) => <option key={c}>{c}</option>)}<option value="revenda">revenda (produtos)</option>
              </select>
            )}
            {nova.alvo === 'servico' && (
              <select value={nova.servicoId} onChange={(e) => setNova({ ...nova, servicoId: e.target.value })} className={inputCls} aria-label="Serviço">
                <option value="">Serviço...</option>{servicos.map((s) => <option key={s.id} value={s.id}>{s.nome_mostra}</option>)}
              </select>
            )}
            <input value={nova.percentual} onChange={(e) => setNova({ ...nova, percentual: e.target.value })} className={`${inputCls} w-20`} aria-label="Percentual" />%
            <label className="flex items-center gap-1"><input type="checkbox" checked={nova.descontarTaxaCartao} onChange={(e) => setNova({ ...nova, descontarTaxaCartao: e.target.checked })} />desconta taxa do cartão</label>
            <label className="flex items-center gap-1"><input type="checkbox" checked={nova.descontarInsumos} onChange={(e) => setNova({ ...nova, descontarInsumos: e.target.checked })} />desconta insumos</label>
            <button onClick={criar} className={btnCls}>Salvar regra</button>
          </div>
          <p className="mt-2 text-xs text-slate-500">A regra mais específica vence: serviço + profissional, serviço, categoria + profissional, categoria, profissional, geral. Sem regra, vale o % do cadastro do profissional.</p>
        </Card>
      )}
      <Card titulo="Regras ativas">
        <Tabela colunas={['Profissional', 'Vale para', '%', 'Deduções', '']} vazio={regras.length === 0}>
          {regras.map((r) => (
            <tr key={r.id}>
              <td className="px-2 py-1.5">{r.profissionalNome ?? 'Todos'}</td>
              <td className="px-2 py-1.5">{r.servicoNome ?? (r.categoria ? `Categoria ${r.categoria}` : 'Todos os serviços')}</td>
              <td className="px-2 py-1.5 font-medium">{r.percentual}%</td>
              <td className="px-2 py-1.5 text-slate-500">{[r.descontarTaxaCartao && 'taxa do cartão', r.descontarInsumos && 'insumos'].filter(Boolean).join(' + ') || '—'}</td>
              <td className="px-2 py-1.5 text-right">{editar && <button onClick={() => remover(r.id)} className="text-xs text-red-600 hover:underline">remover</button>}</td>
            </tr>
          ))}
        </Tabela>
      </Card>
    </>
  );
}

function Config({ onErro }: { onErro: (m: string) => void }) {
  const [c, setC] = useState<{ cashbackPercentual: number; cashbackValidadeDias: number; splitAtivo: boolean; splitGateway: string } | null>(null);
  const [salvo, setSalvo] = useState(false);
  useEffect(() => { api.get('/erp/financeiro/config').then((r) => setC(r.data)).catch((e) => onErro(mensagemDeErro(e, 'Falha.'))); }, [onErro]);
  if (!c) return null;
  const salvar = async () => {
    try { await api.put('/erp/financeiro/config', c); setSalvo(true); setTimeout(() => setSalvo(false), 2000); } catch (e) { onErro(mensagemDeErro(e, 'Falha ao salvar.')); }
  };
  return (
    <Card titulo="Fidelidade e split" acoes={<button className={btnCls} onClick={salvar}>{salvo ? 'Salvo' : 'Salvar'}</button>}>
      <div className="grid max-w-lg gap-3 text-sm">
        <label className="flex items-center justify-between gap-3">Cashback sobre o valor pago (%)
          <input type="number" step="0.5" value={c.cashbackPercentual} onChange={(e) => setC({ ...c, cashbackPercentual: Number(e.target.value) })} className={`${inputCls} w-24`} />
        </label>
        <label className="flex items-center justify-between gap-3">Validade do cashback (dias)
          <input type="number" value={c.cashbackValidadeDias} onChange={(e) => setC({ ...c, cashbackValidadeDias: Number(e.target.value) })} className={`${inputCls} w-24`} />
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={c.splitAtivo} onChange={(e) => setC({ ...c, splitAtivo: e.target.checked })} />
          Registrar split de pagamento (cota do salão × cota do profissional parceiro)
        </label>
        <p className="text-xs text-slate-500">
          Gateway: <strong>{c.splitGateway}</strong>. O split é registrado para conciliação; a liquidação real depende de um gateway com split (não integrado neste MVP).
        </p>
      </div>
    </Card>
  );
}
