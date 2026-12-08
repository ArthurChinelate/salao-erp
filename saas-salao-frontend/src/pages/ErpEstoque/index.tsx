import { useCallback, useEffect, useState } from 'react';
import { api } from '../../services/api';
import { useAuth } from '../../contexts/AuthContext';
import { formatBRL, formatQuantidade } from '../../utils/format';
import { mensagemDeErro } from '../../utils/erro';
import { Abas, Card, Erro, Pagina, Tabela, btnCls, btnSecCls, dataBR, inputCls } from '../../components/erp/ui';

type Aba = 'alertas' | 'produtos' | 'fichas' | 'inventario' | 'compras';

interface Produto {
  id: number; nome: string; unidade: string; quantidade_atual: string; quantidade_minima: string; tipo: string; sku: string | null;
  codigo_barras: string | null; unidade_compra: string | null; fator_conversao: string; custo_unitario: string; preco_venda: string | null;
  controla_validade: boolean;
}
interface Ficha {
  servicoId: number; servico: string; preco: number; custoInsumos: number; percentualCusto: number | null; margem: number; alerta: boolean;
  limitePercentual: number; itens: { produtoId: number; produto: string; quantidade: number; unidade: string; custo: number }[];
}

export default function ErpEstoque() {
  const { usuario } = useAuth();
  const [aba, setAba] = useState<Aba>('alertas');
  const [erro, setErro] = useState<string | null>(null);
  const gestor = usuario?.papel === 'gestor';
  return (
    <Pagina titulo="Compras e estoque" subtitulo="Ficha técnica com consumo fracionado, revenda com SKU, lotes e validade, inventário e entrada por XML de NF-e.">
      <Abas
        abas={[
          { id: 'alertas', label: 'Alertas' },
          { id: 'produtos', label: 'Produtos (ERP)' },
          { id: 'fichas', label: 'Fichas técnicas' },
          { id: 'inventario', label: 'Inventário' },
          { id: 'compras', label: 'Compras (NF-e)' },
        ]}
        atual={aba}
        onChange={(a) => { setErro(null); setAba(a); }}
      />
      <Erro msg={erro} />
      {aba === 'alertas' && <Alertas onErro={setErro} />}
      {aba === 'produtos' && <Produtos onErro={setErro} />}
      {aba === 'fichas' && <Fichas gestor={gestor} onErro={setErro} />}
      {aba === 'inventario' && <Inventario gestor={gestor} onErro={setErro} />}
      {aba === 'compras' && <Compras onErro={setErro} />}
    </Pagina>
  );
}

function Alertas({ onErro }: { onErro: (m: string) => void }) {
  const [a, setA] = useState<{ abaixoDoMinimo: { id: number; nome: string; unidade: string; quantidadeAtual: number; quantidadeMinima: number }[]; validade: { loteId: number; produto: string; lote: string | null; validade: string; quantidade: number; unidade: string; diasRestantes: number; vencido: boolean }[] } | null>(null);
  useEffect(() => { api.get('/erp/estoque/alertas', { params: { dias: 60 } }).then((r) => setA(r.data)).catch((e) => onErro(mensagemDeErro(e, 'Falha.'))); }, [onErro]);
  if (!a) return null;
  return (
    <div className="grid gap-4 md:grid-cols-2">
      <Card titulo={`Abaixo do mínimo (${a.abaixoDoMinimo.length})`}>
        <Tabela colunas={['Produto', 'Atual', 'Mínimo']} vazio={a.abaixoDoMinimo.length === 0}>
          {a.abaixoDoMinimo.map((p) => (
            <tr key={p.id}><td className="px-2 py-1.5">{p.nome}</td><td className="px-2 py-1.5 text-red-600">{formatQuantidade(p.quantidadeAtual)} {p.unidade}</td><td className="px-2 py-1.5">{formatQuantidade(p.quantidadeMinima)} {p.unidade}</td></tr>
          ))}
        </Tabela>
      </Card>
      <Card titulo={`Validade nos próximos 60 dias (${a.validade.length})`}>
        <Tabela colunas={['Produto', 'Lote', 'Validade', 'Qtd']} vazio={a.validade.length === 0}>
          {a.validade.map((l) => (
            <tr key={l.loteId}>
              <td className="px-2 py-1.5">{l.produto}</td><td className="px-2 py-1.5">{l.lote ?? '—'}</td>
              <td className={`px-2 py-1.5 ${l.vencido ? 'font-medium text-red-600' : 'text-amber-700'}`}>{dataBR(l.validade)} {l.vencido ? '(vencido)' : `(${l.diasRestantes} d)`}</td>
              <td className="px-2 py-1.5">{formatQuantidade(l.quantidade)} {l.unidade}</td>
            </tr>
          ))}
        </Tabela>
      </Card>
    </div>
  );
}

function Produtos({ onErro }: { onErro: (m: string) => void }) {
  const [lista, setLista] = useState<Produto[]>([]);
  const [editando, setEditando] = useState<Produto | null>(null);
  const [entrada, setEntrada] = useState<{ p: Produto; quantidade: string; unidade: string; custoTotal: string; lote: string; validade: string } | null>(null);
  const carregar = useCallback(() => { api.get('/estoque').then((r) => setLista(r.data)).catch((e) => onErro(mensagemDeErro(e, 'Falha.'))); }, [onErro]);
  useEffect(carregar, [carregar]);
  const salvar = async () => {
    if (!editando) return;
    try {
      await api.put(`/erp/estoque/produtos/${editando.id}`, {
        tipo: editando.tipo, sku: editando.sku ?? '', codigoBarras: editando.codigo_barras ?? '', unidadeCompra: editando.unidade_compra || null,
        fatorConversao: Number(editando.fator_conversao), custoUnitario: Number(editando.custo_unitario),
        precoVenda: editando.preco_venda ? Number(editando.preco_venda) : undefined, controlaValidade: editando.controla_validade,
      });
      setEditando(null);
      carregar();
    } catch (e) { onErro(mensagemDeErro(e, 'Falha ao salvar.')); }
  };
  const darEntrada = async () => {
    if (!entrada) return;
    try {
      await api.post(`/erp/estoque/produtos/${entrada.p.id}/entrada`, {
        quantidade: Number(entrada.quantidade.replace(',', '.')), unidade: entrada.unidade, custoTotal: Number(entrada.custoTotal.replace(',', '.') || 0),
        lote: entrada.lote || null, validade: entrada.validade || null,
      });
      setEntrada(null);
      carregar();
    } catch (e) { onErro(mensagemDeErro(e, 'Falha na entrada.')); }
  };
  const campo = (k: keyof Produto, rot: string, w = 'w-28') => editando && (
    <label className="flex flex-col text-xs text-slate-500">{rot}
      <input value={String(editando[k] ?? '')} onChange={(e) => setEditando({ ...editando, [k]: e.target.value })} className={`${inputCls} ${w}`} />
    </label>
  );
  return (
    <>
      {editando && (
        <Card titulo={`Dados de ERP · ${editando.nome}`} acoes={<div className="flex gap-2"><button className={btnSecCls} onClick={() => setEditando(null)}>Cancelar</button><button className={btnCls} onClick={salvar}>Salvar</button></div>}>
          <div className="flex flex-wrap items-end gap-3">
            <label className="flex flex-col text-xs text-slate-500">Tipo
              <select value={editando.tipo} onChange={(e) => setEditando({ ...editando, tipo: e.target.value })} className={inputCls}>
                <option value="insumo">Insumo (uso interno)</option><option value="revenda">Revenda</option><option value="ambos">Ambos</option>
              </select>
            </label>
            {campo('sku', 'SKU')}
            {campo('codigo_barras', 'Código de barras (EAN)', 'w-40')}
            {campo('unidade_compra', 'Unidade de compra (ex.: tubo)')}
            {campo('fator_conversao', `Fator (${editando.unidade} por unid. de compra)`)}
            {campo('custo_unitario', `Custo por ${editando.unidade}`)}
            {campo('preco_venda', 'Preço de venda')}
            <label className="flex items-center gap-1 text-xs text-slate-600"><input type="checkbox" checked={editando.controla_validade} onChange={(e) => setEditando({ ...editando, controla_validade: e.target.checked })} />controla lote/validade</label>
          </div>
        </Card>
      )}
      {entrada && (
        <Card titulo={`Entrada · ${entrada.p.nome}`} acoes={<div className="flex gap-2"><button className={btnSecCls} onClick={() => setEntrada(null)}>Cancelar</button><button className={btnCls} onClick={darEntrada}>Dar entrada</button></div>}>
          <div className="flex flex-wrap items-end gap-3 text-xs text-slate-500">
            <label className="flex flex-col">Quantidade<input value={entrada.quantidade} onChange={(e) => setEntrada({ ...entrada, quantidade: e.target.value })} className={`${inputCls} w-24`} /></label>
            <label className="flex flex-col">Unidade<select value={entrada.unidade} onChange={(e) => setEntrada({ ...entrada, unidade: e.target.value })} className={inputCls}>
              {[entrada.p.unidade, entrada.p.unidade_compra, entrada.p.unidade === 'g' ? 'kg' : null, entrada.p.unidade === 'ml' ? 'l' : null].filter(Boolean).map((u) => <option key={u!}>{u}</option>)}
            </select></label>
            <label className="flex flex-col">Custo total (R$)<input value={entrada.custoTotal} onChange={(e) => setEntrada({ ...entrada, custoTotal: e.target.value })} className={`${inputCls} w-28`} /></label>
            <label className="flex flex-col">Lote<input value={entrada.lote} onChange={(e) => setEntrada({ ...entrada, lote: e.target.value })} className={`${inputCls} w-28`} /></label>
            <label className="flex flex-col">Validade<input type="date" value={entrada.validade} onChange={(e) => setEntrada({ ...entrada, validade: e.target.value })} className={inputCls} /></label>
          </div>
        </Card>
      )}
      <Card titulo="Produtos">
        <Tabela colunas={['Produto', 'Tipo', 'SKU / EAN', 'Saldo', 'Custo médio', 'Preço', '']} vazio={lista.length === 0}>
          {lista.map((p) => (
            <tr key={p.id}>
              <td className="px-2 py-1.5">{p.nome}</td>
              <td className="px-2 py-1.5 text-slate-500">{p.tipo}</td>
              <td className="px-2 py-1.5 text-xs text-slate-500">{[p.sku, p.codigo_barras].filter(Boolean).join(' · ') || '—'}</td>
              <td className="px-2 py-1.5">{formatQuantidade(p.quantidade_atual)} {p.unidade}{p.unidade_compra ? <span className="text-xs text-slate-400"> ({formatQuantidade(Number(p.quantidade_atual) / Number(p.fator_conversao))} {p.unidade_compra})</span> : null}</td>
              <td className="px-2 py-1.5">{formatBRL(Number(p.custo_unitario))}/{p.unidade}</td>
              <td className="px-2 py-1.5">{p.preco_venda ? formatBRL(Number(p.preco_venda)) : '—'}</td>
              <td className="whitespace-nowrap px-2 py-1.5 text-right">
                <button onClick={() => setEntrada({ p, quantidade: '1', unidade: p.unidade_compra ?? p.unidade, custoTotal: '', lote: '', validade: '' })} className="mr-2 text-xs text-emerald-700 hover:underline">Entrada</button>
                <button onClick={() => setEditando(p)} className="text-xs text-slate-600 hover:underline">Editar</button>
              </td>
            </tr>
          ))}
        </Tabela>
      </Card>
    </>
  );
}

function Fichas({ gestor, onErro }: { gestor: boolean; onErro: (m: string) => void }) {
  const [fichas, setFichas] = useState<Ficha[]>([]);
  const [produtos, setProdutos] = useState<Produto[]>([]);
  const [editando, setEditando] = useState<{ servicoId: number; servico: string; itens: { produtoId: number; quantidade: string; unidade: string }[] } | null>(null);
  const carregar = useCallback(() => { api.get('/erp/estoque/fichas').then((r) => setFichas(r.data)).catch((e) => onErro(mensagemDeErro(e, 'Falha.'))); }, [onErro]);
  useEffect(() => { carregar(); api.get('/estoque').then((r) => setProdutos(r.data)).catch(() => {}); }, [carregar]);
  const salvar = async () => {
    if (!editando) return;
    try {
      await api.put(`/erp/estoque/fichas/${editando.servicoId}`, { itens: editando.itens.filter((i) => i.produtoId).map((i) => ({ ...i, quantidade: Number(i.quantidade.replace(',', '.')) })) });
      setEditando(null);
      carregar();
    } catch (e) { onErro(mensagemDeErro(e, 'Falha ao salvar a ficha.')); }
  };
  return (
    <>
      {editando && (
        <Card titulo={`Ficha técnica · ${editando.servico}`} acoes={<div className="flex gap-2"><button className={btnSecCls} onClick={() => setEditando(null)}>Cancelar</button><button className={btnCls} onClick={salvar}>Salvar</button></div>}>
          <div className="space-y-2">
            {editando.itens.map((i, idx) => {
              const p = produtos.find((x) => x.id === i.produtoId);
              const unidades = p ? [p.unidade, p.unidade_compra, p.unidade === 'g' ? 'kg' : p.unidade === 'ml' ? 'l' : null].filter(Boolean) : [];
              const mudar = (c: Partial<typeof i>) => setEditando({ ...editando, itens: editando.itens.map((x, j) => (j === idx ? { ...x, ...c } : x)) });
              return (
                <div key={idx} className="flex flex-wrap gap-2">
                  <select value={i.produtoId || ''} onChange={(e) => { const np = produtos.find((x) => x.id === Number(e.target.value)); mudar({ produtoId: Number(e.target.value), unidade: np?.unidade ?? '' }); }} className={`${inputCls} flex-1`} aria-label="Insumo">
                    <option value="">Insumo...</option>
                    {produtos.filter((x) => x.tipo !== 'revenda').map((x) => <option key={x.id} value={x.id}>{x.nome}</option>)}
                  </select>
                  <input value={i.quantidade} onChange={(e) => mudar({ quantidade: e.target.value })} className={`${inputCls} w-24`} aria-label="Quantidade" />
                  <select value={i.unidade} onChange={(e) => mudar({ unidade: e.target.value })} className={inputCls} aria-label="Unidade">{unidades.map((u) => <option key={u!}>{u}</option>)}</select>
                  <button onClick={() => setEditando({ ...editando, itens: editando.itens.filter((_, j) => j !== idx) })} className="text-xs text-red-600">remover</button>
                </div>
              );
            })}
            <button className="text-sm text-slate-600 hover:underline" onClick={() => setEditando({ ...editando, itens: [...editando.itens, { produtoId: 0, quantidade: '', unidade: '' }] })}>+ insumo</button>
          </div>
        </Card>
      )}
      <Card titulo="Custo real por serviço">
        <Tabela colunas={['Serviço', 'Preço', 'Insumos', 'Custo', '% do preço', 'Margem', '']} vazio={fichas.length === 0}>
          {fichas.map((f) => (
            <tr key={f.servicoId} className={f.alerta ? 'bg-red-50' : ''}>
              <td className="px-2 py-1.5">{f.servico}</td>
              <td className="px-2 py-1.5">{formatBRL(f.preco)}</td>
              <td className="px-2 py-1.5 text-xs text-slate-500">{f.itens.map((i) => `${i.produto} ${formatQuantidade(i.quantidade)}${i.unidade}`).join(', ') || '—'}</td>
              <td className="px-2 py-1.5">{formatBRL(f.custoInsumos)}</td>
              <td className={`px-2 py-1.5 ${f.alerta ? 'font-semibold text-red-600' : ''}`}>{f.percentualCusto === null ? '—' : `${f.percentualCusto}%`}{f.alerta ? ` (limite ${f.limitePercentual}%)` : ''}</td>
              <td className="px-2 py-1.5">{formatBRL(f.margem)}</td>
              <td className="px-2 py-1.5 text-right">{gestor && <button onClick={() => setEditando({ servicoId: f.servicoId, servico: f.servico, itens: f.itens.map((i) => ({ produtoId: i.produtoId, quantidade: String(i.quantidade), unidade: i.unidade })) })} className="text-xs text-slate-600 hover:underline">Editar</button>}</td>
            </tr>
          ))}
        </Tabela>
      </Card>
    </>
  );
}

function Inventario({ gestor, onErro }: { gestor: boolean; onErro: (m: string) => void }) {
  const [id, setId] = useState<number | null>(() => Number(localStorage.getItem('erp_inventario_aberto')) || null);
  const [inv, setInv] = useState<{ status: string; itens: { produtoId: number; nome: string; unidade: string; quantidadeSistema: number; quantidadeContada: number | null; diferenca: number | null; valorDiferenca: number | null }[] } | null>(null);
  const [contagem, setContagem] = useState<Record<number, string>>({});
  const carregar = useCallback(() => {
    if (!id) return;
    api.get(`/erp/estoque/inventarios/${id}`).then((r) => setInv(r.data)).catch(() => { localStorage.removeItem('erp_inventario_aberto'); setId(null); });
  }, [id]);
  useEffect(carregar, [carregar]);
  const abrir = async () => {
    try {
      const r = await api.post('/erp/estoque/inventarios', {});
      localStorage.setItem('erp_inventario_aberto', String(r.data.id));
      setId(r.data.id);
    } catch (e) { onErro(mensagemDeErro(e, 'Falha ao abrir.')); }
  };
  const salvarContagem = async () => {
    try {
      await api.put(`/erp/estoque/inventarios/${id}/contagens`, { contagens: Object.entries(contagem).filter(([, v]) => v !== '').map(([p, v]) => ({ produtoId: Number(p), quantidade: Number(v.replace(',', '.')) })) });
      setContagem({});
      carregar();
    } catch (e) { onErro(mensagemDeErro(e, 'Falha ao salvar contagem.')); }
  };
  const fechar = async () => {
    if (!window.confirm('Fechar o inventário? As diferenças viram ajuste de estoque.')) return;
    try {
      const r = await api.post(`/erp/estoque/inventarios/${id}/fechar`);
      window.alert(`Inventário fechado com ${r.data.ajustes} ajuste(s).`);
      localStorage.removeItem('erp_inventario_aberto');
      setId(null);
      setInv(null);
    } catch (e) { onErro(mensagemDeErro(e, 'Falha ao fechar.')); }
  };
  if (!id || !inv) {
    return <Card titulo="Inventário periódico"><p className="mb-3 text-sm text-slate-500">Abre uma contagem com o saldo do sistema congelado. A equipe conta, você confere as diferenças e fecha.</p><button className={btnCls} onClick={abrir}>Abrir inventário</button></Card>;
  }
  const totalDif = inv.itens.reduce((t, i) => t + (i.valorDiferenca ?? 0), 0);
  return (
    <Card titulo={`Inventário #${id} · ${inv.status}`} acoes={<div className="flex gap-2"><button className={btnSecCls} onClick={salvarContagem}>Salvar contagem</button>{gestor && <button className={btnCls} onClick={fechar}>Fechar e ajustar</button>}</div>}>
      <p className="mb-2 text-sm text-slate-500">Diferença em valor: <strong className={totalDif < 0 ? 'text-red-600' : 'text-emerald-700'}>{formatBRL(totalDif)}</strong></p>
      <Tabela colunas={['Produto', 'Sistema', 'Contado', 'Diferença', 'Nova contagem']}>
        {inv.itens.map((i) => (
          <tr key={i.produtoId}>
            <td className="px-2 py-1.5">{i.nome}</td>
            <td className="px-2 py-1.5">{formatQuantidade(i.quantidadeSistema)} {i.unidade}</td>
            <td className="px-2 py-1.5">{i.quantidadeContada === null ? '—' : `${formatQuantidade(i.quantidadeContada)} ${i.unidade}`}</td>
            <td className={`px-2 py-1.5 ${i.diferenca && i.diferenca < 0 ? 'text-red-600' : ''}`}>{i.diferenca === null ? '—' : `${formatQuantidade(i.diferenca)} (${formatBRL(i.valorDiferenca ?? 0)})`}</td>
            <td className="px-2 py-1.5"><input value={contagem[i.produtoId] ?? ''} onChange={(e) => setContagem({ ...contagem, [i.produtoId]: e.target.value })} className={`${inputCls} w-24`} aria-label={`Contagem de ${i.nome}`} /></td>
          </tr>
        ))}
      </Tabela>
    </Card>
  );
}

interface ItemNfe {
  numeroItem: number; codigo: string; ean: string | null; descricao: string; unidade: string; quantidade: number; valorTotal: number;
  lotes: { lote: string; validade: string | null }[]; sugestao: { produtoId: number; nome: string; fator: number; motivo: string } | null;
}

function Compras({ onErro }: { onErro: (m: string) => void }) {
  const [xml, setXml] = useState<string | null>(null);
  const [prev, setPrev] = useState<{ chave: string; numero: string; emitente: { nome: string; cnpj: string }; valorTotal: number; duplicatas: { numero: string; vencimento: string; valor: number }[]; jaImportada: boolean; itens: ItemNfe[] } | null>(null);
  const [mapa, setMapa] = useState<Record<number, { produtoId: string; fator: string; ignorar: boolean }>>({});
  const [produtos, setProdutos] = useState<Produto[]>([]);
  const [notas, setNotas] = useState<{ id: number; numero: string; emitente: string; valorTotal: number; importadaEm: string; dataEmissao: string | null }[]>([]);
  const carregarNotas = useCallback(() => { api.get('/erp/estoque/compras/notas').then((r) => setNotas(r.data)).catch(() => {}); }, []);
  useEffect(() => { carregarNotas(); api.get('/estoque').then((r) => setProdutos(r.data)).catch(() => {}); }, [carregarNotas]);

  const ler = async (f: File) => {
    const texto = await f.text();
    try {
      const r = await api.post('/erp/estoque/compras/nfe/previsualizar', { xml: texto });
      setXml(texto);
      setPrev(r.data);
      setMapa(Object.fromEntries(r.data.itens.map((i: ItemNfe) => [i.numeroItem, { produtoId: i.sugestao ? String(i.sugestao.produtoId) : '', fator: String(i.sugestao?.fator ?? 1), ignorar: false }])));
    } catch (e) { onErro(mensagemDeErro(e, 'Não consegui ler esse XML.')); }
  };
  const importar = async () => {
    if (!xml || !prev) return;
    try {
      const r = await api.post('/erp/estoque/compras/nfe/importar', {
        xml,
        itens: prev.itens.map((i) => {
          const m = mapa[i.numeroItem];
          return m.ignorar ? { numeroItem: i.numeroItem, ignorar: true } : m.produtoId ? { numeroItem: i.numeroItem, produtoId: Number(m.produtoId), fator: Number(m.fator.replace(',', '.')) } : { numeroItem: i.numeroItem, fator: Number(m.fator.replace(',', '.')), novoProduto: { nome: i.descricao, unidade: 'un' } };
        }),
      });
      window.alert(`NF-e importada: ${r.data.itens} item(ns) no estoque e ${r.data.contasPagar} conta(s) a pagar.`);
      setXml(null);
      setPrev(null);
      carregarNotas();
    } catch (e) { onErro(mensagemDeErro(e, 'Falha ao importar.')); }
  };
  return (
    <>
      <Card titulo="Importar XML da NF-e do fornecedor">
        <input type="file" accept=".xml,text/xml" onChange={(e) => e.target.files?.[0] && ler(e.target.files[0])} aria-label="Arquivo XML" className="text-sm" />
        {prev && (
          <div className="mt-4">
            <p className="text-sm text-slate-600">NF-e {prev.numero} · {prev.emitente.nome} · {formatBRL(prev.valorTotal)} · {prev.duplicatas.length || 1} parcela(s) a pagar</p>
            {prev.jaImportada && <p className="mt-1 text-sm font-medium text-red-600">Esta nota já foi importada.</p>}
            <Tabela colunas={['Item', 'Qtd', 'Valor', 'Lote', 'Produto no estoque', 'Fator', '']}>
              {prev.itens.map((i) => {
                const m = mapa[i.numeroItem];
                const prod = produtos.find((p) => p.id === Number(m.produtoId));
                return (
                  <tr key={i.numeroItem} className={m.ignorar ? 'opacity-40' : ''}>
                    <td className="px-2 py-1.5">{i.descricao}<div className="text-xs text-slate-400">{i.codigo}{i.ean ? ` · ${i.ean}` : ''}</div></td>
                    <td className="px-2 py-1.5">{formatQuantidade(i.quantidade)} {i.unidade}</td>
                    <td className="px-2 py-1.5">{formatBRL(i.valorTotal)}</td>
                    <td className="px-2 py-1.5 text-xs">{i.lotes[0] ? `${i.lotes[0].lote} · ${dataBR(i.lotes[0].validade)}` : '—'}</td>
                    <td className="px-2 py-1.5">
                      <select value={m.produtoId} onChange={(e) => setMapa({ ...mapa, [i.numeroItem]: { ...m, produtoId: e.target.value } })} className={inputCls} aria-label={`Produto para ${i.descricao}`}>
                        <option value="">+ cadastrar novo</option>
                        {produtos.map((p) => <option key={p.id} value={p.id}>{p.nome}</option>)}
                      </select>
                      {i.sugestao && <div className="text-[11px] text-emerald-700">sugerido por {i.sugestao.motivo}</div>}
                    </td>
                    <td className="px-2 py-1.5"><input value={m.fator} onChange={(e) => setMapa({ ...mapa, [i.numeroItem]: { ...m, fator: e.target.value } })} className={`${inputCls} w-20`} aria-label="Fator" /><div className="text-[11px] text-slate-400">{prod ? `${prod.unidade} por ${i.unidade}` : ''}</div></td>
                    <td className="px-2 py-1.5"><label className="text-xs"><input type="checkbox" checked={m.ignorar} onChange={(e) => setMapa({ ...mapa, [i.numeroItem]: { ...m, ignorar: e.target.checked } })} /> ignorar</label></td>
                  </tr>
                );
              })}
            </Tabela>
            <button className={`${btnCls} mt-3`} disabled={prev.jaImportada} onClick={importar}>Importar para o estoque e contas a pagar</button>
          </div>
        )}
      </Card>
      <Card titulo="Notas importadas">
        <Tabela colunas={['Número', 'Fornecedor', 'Emissão', 'Valor', 'Importada em']} vazio={notas.length === 0}>
          {notas.map((n) => <tr key={n.id}><td className="px-2 py-1.5">{n.numero}</td><td className="px-2 py-1.5">{n.emitente}</td><td className="px-2 py-1.5">{dataBR(n.dataEmissao)}</td><td className="px-2 py-1.5">{formatBRL(n.valorTotal)}</td><td className="px-2 py-1.5">{dataBR(n.importadaEm)}</td></tr>)}
        </Tabela>
      </Card>
    </>
  );
}
