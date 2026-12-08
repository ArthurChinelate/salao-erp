import { useEffect, useState } from 'react';
import CheckoutAvancado from './CheckoutAvancado';
import { api } from '../../services/api';
import { useAuth } from '../../contexts/AuthContext';
import NotasFiscaisComanda from './NotasFiscaisComanda';
import { buscaCombina, formatBRL, formatDataLonga, formatHora, formatQuantidade } from '../../utils/format';
import BuscaServico from '../../components/BuscaServico';
import { Produto } from '../Configuracoes/types';
import { Comanda, ComandaItem, DescontoComanda, Servico } from './types';
import DescontoEditor from './DescontoEditor';

// Opened from an agendamento (Agenda's detail modal, may create the comanda)
// or straight from an existing comanda (Financeiro → Fechamentos).
type Props = ({ agendamentoId: number; comandaId?: never } | { comandaId: number; agendamentoId?: never }) & {
  onFechada?: () => void;
};

type FormaFechamento = 'dinheiro' | 'cartao' | 'pix';

// What staff confirm was used on one comanda item before it can be closed.
interface Declaracao {
  semProdutos: boolean;
  produtos: { produtoId: number | ''; quantidade: string }[];
}

const declaracaoInicial = (item: ComandaItem): Declaracao => ({
  semProdutos: false,
  produtos: item.produtos.map((p) => ({ produtoId: p.id, quantidade: String(Number(p.quantidadeConsumida)) })),
});

// Commission base: the item's valor minus its desconto (its own + its share
// of the comanda's).
const valorLiquido = (item: ComandaItem) => Number(item.valor) - Number(item.desconto ?? 0);

const comissaoPrevista = (item: ComandaItem) =>
  valorLiquido(item) * (Number(item.profissional.comissaoPercentual) / 100);

const rotuloDesconto = (d: DescontoComanda) => (d.tipo === 'percentual' ? ` (${formatQuantidade(d.valor)}%)` : '');

const ehPacote = (item: ComandaItem) => item.servico.tipo === 'pacote';

const mensagemDeErro = (e: unknown, padrao: string) =>
  (e as { response?: { data?: { error?: string } } })?.response?.data?.error ?? padrao;

export default function ComandaPanel({ agendamentoId, comandaId, onFechada }: Props) {
  // Comissão is the gestor's: recepção doesn't see it (nor gets it from the API).
  const veComissao = useAuth().usuario?.papel === 'gestor';
  const [carregando, setCarregando] = useState(true);
  const [comanda, setComanda] = useState<Comanda | null>(null);
  const [abrindo, setAbrindo] = useState(false);
  const [fechando, setFechando] = useState(false);
  const [adicionando, setAdicionando] = useState(false);
  const [removendo, setRemovendo] = useState<number | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  const [servicos, setServicos] = useState<Servico[]>([]);
  const [profissionaisDoServico, setProfissionaisDoServico] = useState<{ id: number; nome: string }[]>([]);
  const [servicoIdNovo, setServicoIdNovo] = useState<number | ''>('');
  const [buscaServico, setBuscaServico] = useState('');
  const [profissionalIdNovo, setProfissionalIdNovo] = useState<number | ''>('');

  const [produtosEstoque, setProdutosEstoque] = useState<Produto[]>([]);
  const [declaracoes, setDeclaracoes] = useState<Record<number, Declaracao>>({});
  const [pagoConfirmado, setPagoConfirmado] = useState(false);
  // Price typed in for each sob consulta / a partir de item, before it's saved.
  const [valoresCombinados, setValoresCombinados] = useState<Record<number, string>>({});
  const [definindoValor, setDefinindoValor] = useState<number | null>(null);
  const [salvandoDesconto, setSalvandoDesconto] = useState(false);
  // Item whose "Desconto neste serviço" editor is open.
  const [itemComEditorDeDesconto, setItemComEditorDeDesconto] = useState<number | null>(null);
  const [alternandoPacote, setAlternandoPacote] = useState<number | null>(null);

  const carregar = async () => {
    setCarregando(true);
    const id = comandaId ?? (await api.get<{ id: number }[]>('/comandas', { params: { agendamentoId } })).data[0]?.id;
    if (id === undefined) {
      setComanda(null);
    } else {
      const detalhe = await api.get<Comanda>(`/comandas/${id}`);
      setComanda(detalhe.data);
      // Keep what was already filled in for existing itens; new itens start
      // from their serviço's default produtos.
      setDeclaracoes((atuais) =>
        Object.fromEntries(detalhe.data.itens.map((i) => [i.id, atuais[i.id] ?? declaracaoInicial(i)]))
      );
    }
    setCarregando(false);
  };

  useEffect(() => {
    carregar();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [agendamentoId, comandaId]);

  useEffect(() => {
    if (comanda?.status === 'aberta' && servicos.length === 0) {
      api.get<Servico[]>('/servicos', { params: { incluirPacotes: true } }).then((res) => setServicos(res.data));
    }
  }, [comanda?.status, servicos.length]);

  useEffect(() => {
    if (comanda?.status === 'aberta') {
      api.get<Produto[]>('/estoque').then((res) => setProdutosEstoque(res.data));
    }
  }, [comanda?.status]);

  // A changed total (an item was added or removed) must be confirmed again.
  useEffect(() => {
    setPagoConfirmado(false);
  }, [comanda?.valorTotal]);

  const atualizarDeclaracao = (itemId: number, mudar: (d: Declaracao) => Declaracao) =>
    setDeclaracoes((atuais) => ({ ...atuais, [itemId]: mudar(atuais[itemId] ?? { semProdutos: false, produtos: [] }) }));

  const pendencias: string[] = [];
  if (comanda?.status === 'aberta') {
    if (!comanda.agendamentoId) {
      pendencias.push('Esta comanda não está ligada a um agendamento (data e horário marcados).');
    }
    if (comanda.itens.length === 0) pendencias.push('Adicione ao menos um item à comanda.');
    for (const item of comanda.itens) {
      if (item.servico.sobConsulta && !(Number(item.valor) > 0)) {
        pendencias.push(`Defina o valor de "${item.servico.nome}" (preço sob consulta).`);
      }
    }
    for (const item of comanda.itens) {
      const d = declaracoes[item.id];
      // Selling a pacote uses no produto.
      if (!d || d.semProdutos || ehPacote(item)) continue;
      if (d.produtos.length === 0) {
        pendencias.push(`Informe os produtos usados em "${item.servico.nome}" ou marque "Nenhum produto usado".`);
      } else if (d.produtos.some((p) => !p.produtoId || !(Number(p.quantidade.replace(',', '.')) > 0))) {
        pendencias.push(`Complete produto e quantidade em "${item.servico.nome}".`);
      }
    }
    if (!pagoConfirmado) pendencias.push('Confirme o valor pago pelo cliente.');
  }

  useEffect(() => {
    setProfissionalIdNovo('');
    if (!servicoIdNovo) {
      setProfissionaisDoServico([]);
      return;
    }
    // A pacote is sold by whoever does its serviço.
    const escolhido = servicos.find((s) => s.id === servicoIdNovo);
    const servicoDosProfissionais = escolhido?.tipo === 'pacote' ? escolhido.pacote_servico_id : servicoIdNovo;
    api.get(`/servicos/${servicoDosProfissionais}/profissionais`).then((res) => setProfissionaisDoServico(res.data));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [servicoIdNovo]);

  const abrirComanda = async () => {
    setAbrindo(true);
    setErro(null);
    try {
      await api.post('/comandas', { agendamentoId });
      await carregar();
    } catch {
      setErro('Não foi possível abrir a comanda.');
    } finally {
      setAbrindo(false);
    }
  };

  const adicionarItem = async () => {
    if (!comanda || !servicoIdNovo || !profissionalIdNovo) return;
    setAdicionando(true);
    setErro(null);
    try {
      await api.post(`/comandas/${comanda.id}/itens`, { servicoId: servicoIdNovo, profissionalId: profissionalIdNovo });
      setServicoIdNovo('');
      await carregar();
    } catch {
      setErro('Não foi possível adicionar o item.');
    } finally {
      setAdicionando(false);
    }
  };

  const removerItem = async (item: ComandaItem) => {
    if (!comanda) return;
    if (!window.confirm(`Remover "${item.servico.nome}" (${item.profissional.nome}) da comanda?`)) return;
    setRemovendo(item.id);
    setErro(null);
    try {
      await api.delete(`/comandas/${comanda.id}/itens/${item.id}`);
      await carregar();
    } catch (e) {
      setErro(mensagemDeErro(e, 'Não foi possível remover o item.'));
    } finally {
      setRemovendo(null);
    }
  };

  // Pays the item with a carga of the cliente's pacote, or back to its price.
  const alternarPacote = async (item: ComandaItem) => {
    if (!comanda) return;
    setAlternandoPacote(item.id);
    setErro(null);
    try {
      await api.put(`/comandas/${comanda.id}/itens/${item.id}/pacote`, { usar: !item.usaPacote });
      await carregar();
    } catch (e) {
      setErro(mensagemDeErro(e, 'Não foi possível alterar o uso do pacote.'));
    } finally {
      setAlternandoPacote(null);
    }
  };

  const definirValor = async (item: ComandaItem) => {
    if (!comanda) return;
    const valor = Number((valoresCombinados[item.id] ?? '').replace(',', '.'));
    if (!(valor > 0)) {
      setErro(`Informe o valor combinado de "${item.servico.nome}".`);
      return;
    }
    if (item.servico.aPartirDe && valor < Number(item.servico.valorMinimo ?? 0)) {
      setErro(`O valor de "${item.servico.nome}" é a partir de ${formatBRL(Number(item.servico.valorMinimo))}.`);
      return;
    }
    setDefinindoValor(item.id);
    setErro(null);
    try {
      await api.patch(`/comandas/${comanda.id}/itens/${item.id}/valor`, { valor });
      setValoresCombinados(({ [item.id]: _, ...resto }) => resto);
      await carregar();
    } catch (e) {
      setErro(mensagemDeErro(e, 'Não foi possível definir o valor.'));
    } finally {
      setDefinindoValor(null);
    }
  };

  // itemId: that serviço's own desconto; otherwise the whole comanda's.
  // tipo null removes it.
  const salvarDesconto = async (
    desconto: { tipo: DescontoComanda['tipo']; valor: number } | { tipo: null },
    itemId?: number
  ) => {
    if (!comanda) return;
    setSalvandoDesconto(true);
    setErro(null);
    try {
      const url = itemId ? `/comandas/${comanda.id}/itens/${itemId}/desconto` : `/comandas/${comanda.id}/desconto`;
      await api.put(url, desconto);
      if (itemId) setItemComEditorDeDesconto(null);
      await carregar();
    } catch (e) {
      setErro(mensagemDeErro(e, 'Não foi possível aplicar o desconto.'));
    } finally {
      setSalvandoDesconto(false);
    }
  };

  const fechar = async (
    forma: FormaFechamento | null,
    dividido?: { pagamentos: { forma: string; valor: number; parcelas: number; pagadorNome?: string }[]; gorjetas: { profissionalId: number; valor: number }[] }
  ) => {
    if (!comanda) return;
    setFechando(true);
    setErro(null);
    try {
      await api.post(`/comandas/${comanda.id}/fechar`, {
        ...(dividido ? { pagamentos: dividido.pagamentos, gorjetas: dividido.gorjetas } : { forma }),
        valorConfirmado: Number(comanda.valorTotal),
        itens: comanda.itens.filter((item) => !ehPacote(item)).map((item) => {
          const d = declaracoes[item.id];
          return {
            itemId: item.id,
            semProdutos: d.semProdutos,
            produtos: d.semProdutos
              ? []
              : d.produtos.map((p) => ({ produtoId: p.produtoId, quantidade: Number(p.quantidade.replace(',', '.')) })),
          };
        }),
      });
      await carregar();
      onFechada?.();
    } catch (e) {
      setErro(mensagemDeErro(e, 'Não foi possível fechar a comanda.'));
    } finally {
      setFechando(false);
    }
  };

  if (carregando) {
    return <p className="mt-4 text-sm text-slate-400">Carregando comanda...</p>;
  }

  if (!comanda) {
    return (
      <div className="mt-4 rounded border border-dashed border-slate-300 p-4 text-center">
        <p className="text-sm text-slate-500">Nenhuma comanda aberta para este atendimento.</p>
        <button
          type="button"
          onClick={abrirComanda}
          disabled={abrindo}
          className="mt-2 rounded bg-slate-800 px-3 py-1.5 text-sm font-medium text-white hover:bg-slate-700 disabled:opacity-50"
        >
          {abrindo ? 'Abrindo...' : 'Abrir comanda'}
        </button>
        {erro && <p className="mt-2 text-xs text-red-600">{erro}</p>}
      </div>
    );
  }

  return (
    <div className="mt-4 rounded border border-slate-200 p-3">
      <div className="flex items-center justify-between">
        <span className="text-xs font-medium uppercase text-slate-500">Comanda</span>
        <span
          className={`rounded-full px-2 py-0.5 text-xs font-semibold ${
            comanda.status === 'aberta' ? 'bg-blue-100 text-blue-700' : 'bg-emerald-100 text-emerald-700'
          }`}
        >
          {comanda.status === 'aberta' ? 'Aberta' : 'Fechada'}
        </span>
      </div>

      <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-xs">
        <dt className="text-slate-400">Cliente</dt>
        <dd className="text-slate-700">{comanda.cliente.nome}</dd>
        <dt className="text-slate-400">Agendado para</dt>
        <dd className="text-slate-700">
          {comanda.agendadoPara
            ? `${formatDataLonga(new Date(comanda.agendadoPara))} às ${formatHora(comanda.agendadoPara)}`
            : 'Sem agendamento'}
        </dd>
      </dl>

      {comanda.status === 'aberta' && (comanda.pacotesCliente?.length ?? 0) > 0 && (
        <div className="mt-2 rounded bg-violet-50 px-2 py-1.5 text-xs text-violet-800">
          <span className="font-medium">Pacotes da cliente:</span>{' '}
          {comanda.pacotesCliente!.map((p) => `${p.servicoNome} (${p.restantes} ${p.restantes === 1 ? 'carga' : 'cargas'})`).join(', ')}
        </div>
      )}

      <ul className="mt-3 space-y-3 text-sm">
        {comanda.itens.map((item) => {
          const d = declaracoes[item.id];
          return (
            <li key={item.id} className="text-slate-600">
              <div className="flex items-start justify-between gap-2">
                <span className="min-w-0">
                  {item.servico.nome} <span className="text-slate-400">· {item.profissional.nome}</span>
                  {ehPacote(item) && (
                    <span className="ml-1.5 rounded-full bg-violet-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-violet-700">
                      Pacote · {item.servico.pacoteCargas} cargas
                    </span>
                  )}
                </span>
                <span className="flex shrink-0 items-center gap-2">
                  <span className="font-medium text-slate-800">
                    {item.usaPacote ? <span className="text-violet-700">1 carga</span> : formatBRL(Number(item.valor))}
                  </span>
                  {comanda.status === 'aberta' && (
                    <button
                      type="button"
                      onClick={() => removerItem(item)}
                      disabled={removendo === item.id}
                      className="rounded border border-red-200 px-2 py-0.5 text-xs font-medium text-red-600 hover:bg-red-50 disabled:opacity-50"
                    >
                      {removendo === item.id ? 'Removendo...' : 'Remover'}
                    </button>
                  )}
                </span>
              </div>
              {item.usaPacote && (
                <p className="text-xs text-violet-700">
                  {comanda.status === 'aberta'
                    ? 'Pago com o pacote da cliente: usa uma carga quando a comanda fechar.'
                    : 'Pago com uma carga do pacote da cliente.'}
                </p>
              )}
              {comanda.status === 'aberta' && !ehPacote(item) && (item.usaPacote || item.podeUsarPacote) && (
                <button
                  type="button"
                  onClick={() => alternarPacote(item)}
                  disabled={alternandoPacote === item.id}
                  className="text-xs font-medium text-violet-700 hover:text-violet-900 disabled:opacity-50"
                >
                  {item.usaPacote ? 'Cobrar normalmente (não usar o pacote)' : 'Usar uma carga do pacote'}
                </button>
              )}
              {comanda.status === 'aberta' && !item.usaPacote && (item.servico.sobConsulta || item.servico.aPartirDe) && (
                <div className="mt-1 flex flex-wrap items-center gap-1.5">
                  <span className="text-xs text-amber-700">
                    {item.servico.sobConsulta
                      ? 'Preço sob consulta: valor combinado'
                      : `A partir de ${formatBRL(Number(item.servico.valorMinimo ?? 0))}: valor cobrado`}
                  </span>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={valoresCombinados[item.id] ?? ''}
                    onChange={(e) => setValoresCombinados((v) => ({ ...v, [item.id]: e.target.value }))}
                    placeholder="R$"
                    aria-label={`Valor combinado de ${item.servico.nome}`}
                    className="w-20 rounded border border-slate-300 bg-white px-2 py-1 text-right text-xs focus:border-slate-500 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => definirValor(item)}
                    disabled={definindoValor === item.id}
                    className="text-xs font-medium text-slate-600 hover:text-slate-800 disabled:opacity-50"
                  >
                    Definir
                  </button>
                </div>
              )}
              {item.descontoProprio && (
                <p className="text-xs text-emerald-700">
                  Desconto neste serviço{rotuloDesconto(item.descontoProprio)}: − {formatBRL(Number(item.descontoProprio.total))}
                </p>
              )}
              {comanda.status === 'aberta' && !item.usaPacote &&
                (itemComEditorDeDesconto === item.id ? (
                  <div className="mt-1">
                    <DescontoEditor
                      atual={item.descontoProprio ?? null}
                      sufixoRotulo={` em ${item.servico.nome}`}
                      salvando={salvandoDesconto}
                      onSalvar={(tipo, valor) => salvarDesconto({ tipo, valor }, item.id)}
                      onRemover={() => salvarDesconto({ tipo: null }, item.id)}
                      onErro={setErro}
                    />
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setItemComEditorDeDesconto(item.id)}
                    className="text-xs font-medium text-slate-500 hover:text-slate-800"
                  >
                    {item.descontoProprio ? 'Alterar desconto deste serviço' : '+ desconto neste serviço'}
                  </button>
                ))}
              {item.profissional.comissaoPercentual != null && ehPacote(item) && (
                <p className="text-xs text-slate-400">
                  Venda de pacote: sem comissão. Cada atendimento do pacote gera comissão sobre o valor da carga.
                </p>
              )}
              {item.profissional.comissaoPercentual != null && item.usaPacote && !item.comissao && (
                <p className="text-xs text-slate-400">
                  Comissão de {item.profissional.nome}: {formatQuantidade(item.profissional.comissaoPercentual)}% do valor da
                  carga do pacote (calculada ao fechar)
                </p>
              )}
              {item.profissional.comissaoPercentual != null && !ehPacote(item) && !(item.usaPacote && !item.comissao) && (
                <p className="text-xs text-slate-400">
                  Comissão de {item.profissional.nome}:{' '}
                  {item.comissao
                    ? `${formatQuantidade(item.comissao.percentual ?? item.profissional.comissaoPercentual)}%`
                    : `${formatQuantidade(item.profissional.comissaoPercentual)}%`}
                  {Number(item.desconto) > 0 && ` de ${formatBRL(valorLiquido(item))} (desconto de ${formatBRL(Number(item.desconto))})`}
                  {' · '}
                  {formatBRL(item.comissao ? Number(item.comissao.valor) : comissaoPrevista(item))}
                </p>
              )}

              {comanda.status === 'fechada' && !ehPacote(item) && (
                <p className="text-xs text-slate-400">
                  {item.semProdutos || item.produtos.length === 0
                    ? 'Nenhum produto usado'
                    : `Produtos usados: ${item.produtos
                        .map((p) => `${p.nome} (${formatQuantidade(p.quantidadeConsumida)}${p.unidade})`)
                        .join(', ')}`}
                </p>
              )}

              {comanda.status === 'aberta' && d && !ehPacote(item) && (
                <fieldset className="mt-1 min-w-0 rounded bg-slate-50 p-2">
                  <legend className="sr-only">Produtos usados em {item.servico.nome}</legend>
                  <p className="text-xs font-medium text-slate-500">Produtos do estoque usados</p>
                  {!d.semProdutos &&
                    d.produtos.map((p, idx) => {
                      const unidade = produtosEstoque.find((pe) => pe.id === p.produtoId)?.unidade
                        ?? item.produtos.find((ip) => ip.id === p.produtoId)?.unidade;
                      return (
                        <div key={idx} className="mt-1 flex items-center gap-1.5">
                          <select
                            aria-label="Produto usado"
                            value={p.produtoId}
                            onChange={(e) =>
                              atualizarDeclaracao(item.id, (dd) => ({
                                ...dd,
                                produtos: dd.produtos.map((x, i) =>
                                  i === idx ? { ...x, produtoId: e.target.value ? Number(e.target.value) : '' } : x
                                ),
                              }))
                            }
                            className="min-w-0 flex-1 rounded border border-slate-300 bg-white px-2 py-1 text-xs focus:border-slate-500 focus:outline-none"
                          >
                            <option value="">produto...</option>
                            {produtosEstoque.map((pe) => (
                              <option key={pe.id} value={pe.id}>
                                {pe.nome}
                              </option>
                            ))}
                            {/* Keep a linked produto selectable even if it isn't in the active list. */}
                            {p.produtoId !== '' && !produtosEstoque.some((pe) => pe.id === p.produtoId) && (
                              <option value={p.produtoId}>
                                {item.produtos.find((ip) => ip.id === p.produtoId)?.nome ?? `Produto ${p.produtoId}`}
                              </option>
                            )}
                          </select>
                          <input
                            aria-label="Quantidade usada"
                            inputMode="decimal"
                            value={p.quantidade}
                            onChange={(e) =>
                              atualizarDeclaracao(item.id, (dd) => ({
                                ...dd,
                                produtos: dd.produtos.map((x, i) => (i === idx ? { ...x, quantidade: e.target.value } : x)),
                              }))
                            }
                            className="w-16 rounded border border-slate-300 bg-white px-2 py-1 text-right text-xs focus:border-slate-500 focus:outline-none"
                          />
                          <span className="w-6 text-xs text-slate-400">{unidade ?? ''}</span>
                          <button
                            type="button"
                            aria-label="Remover produto"
                            onClick={() =>
                              atualizarDeclaracao(item.id, (dd) => ({
                                ...dd,
                                produtos: dd.produtos.filter((_, i) => i !== idx),
                              }))
                            }
                            className="text-xs text-slate-400 hover:text-red-600"
                          >
                            ✕
                          </button>
                        </div>
                      );
                    })}
                  <div className="mt-1.5 flex items-center justify-between">
                    {!d.semProdutos ? (
                      <button
                        type="button"
                        onClick={() =>
                          atualizarDeclaracao(item.id, (dd) => ({
                            ...dd,
                            produtos: [...dd.produtos, { produtoId: '', quantidade: '' }],
                          }))
                        }
                        className="text-xs font-medium text-slate-600 hover:text-slate-800"
                      >
                        + produto
                      </button>
                    ) : (
                      <span />
                    )}
                    <label className="flex items-center gap-1.5 text-xs text-slate-600">
                      <input
                        type="checkbox"
                        checked={d.semProdutos}
                        onChange={(e) =>
                          atualizarDeclaracao(item.id, (dd) => ({
                            semProdutos: e.target.checked,
                            // Unticking brings the serviço's default produtos back.
                            produtos: e.target.checked ? [] : dd.produtos.length ? dd.produtos : declaracaoInicial(item).produtos,
                          }))
                        }
                      />
                      Nenhum produto usado
                    </label>
                  </div>
                </fieldset>
              )}
            </li>
          );
        })}
      </ul>

      {comanda.desconto && (
        <div className="mt-2 space-y-0.5 border-t border-slate-100 pt-2 text-xs text-slate-500">
          <div className="flex items-center justify-between">
            <span>Subtotal</span>
            <span>{formatBRL(Number(comanda.subtotal))}</span>
          </div>
          <div className="flex items-center justify-between text-emerald-700">
            <span>Desconto na comanda{rotuloDesconto(comanda.desconto)}</span>
            <span>− {formatBRL(Number(comanda.desconto.total))}</span>
          </div>
        </div>
      )}
      <div
        className={`flex items-center justify-between text-sm font-semibold text-slate-800 ${
          comanda.desconto ? 'mt-1' : 'mt-2 border-t border-slate-100 pt-2'
        }`}
      >
        <span>Total</span>
        <span>{formatBRL(Number(comanda.valorTotal))}</span>
      </div>

      {comanda.status === 'aberta' && (
        <fieldset className="mt-3 min-w-0 rounded border border-slate-200 bg-slate-50 p-2">
          <legend className="px-1 text-xs font-medium text-slate-500">Desconto na comanda</legend>
          <DescontoEditor
            atual={comanda.desconto}
            salvando={salvandoDesconto}
            onSalvar={(tipo, valor) => salvarDesconto({ tipo, valor })}
            onRemover={() => salvarDesconto({ tipo: null })}
            onErro={setErro}
          />
          <p className="mt-1 text-[11px] text-slate-400">
            Vale para a comanda inteira e é dividido entre os serviços pelo valor de cada um. Para um serviço só, use
            &quot;+ desconto neste serviço&quot;.
            {veComissao && ' A comissão sai sobre o valor com desconto.'}
          </p>
        </fieldset>
      )}

      {comanda.status === 'aberta' && (
        <>
          <fieldset className="mt-3 min-w-0 rounded border border-slate-200 bg-slate-50 p-2">
            <legend className="px-1 text-xs font-medium text-slate-500">Adicionar item</legend>
            <div className="mb-1.5">
              <BuscaServico
                valor={buscaServico}
                onChange={setBuscaServico}
                className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs focus:border-slate-500 focus:outline-none"
              />
            </div>
            <div className="grid gap-1.5 sm:grid-cols-2">
              <select
                value={servicoIdNovo}
                onChange={(e) => setServicoIdNovo(e.target.value ? Number(e.target.value) : '')}
                aria-label="Serviço"
                className="min-w-0 rounded border border-slate-300 bg-white px-2 py-1.5 text-xs focus:border-slate-500 focus:outline-none"
              >
                <option value="">
                  {servicos.some((s) => buscaCombina(buscaServico, s.nome, s.nome_consulta)) ? 'Serviço...' : 'Nenhum serviço encontrado'}
                </option>
                {/* The chosen one stays listed even when the search no longer matches it. */}
                {servicos.filter((s) => s.id === servicoIdNovo || buscaCombina(buscaServico, s.nome, s.nome_consulta)).map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.tipo === 'pacote' ? `Pacote: ${s.nome} (${s.pacote_cargas}×)` : s.nome}
                  </option>
                ))}
              </select>
              <select
                value={profissionalIdNovo}
                onChange={(e) => setProfissionalIdNovo(e.target.value ? Number(e.target.value) : '')}
                disabled={!servicoIdNovo}
                aria-label="Profissional"
                className="min-w-0 rounded border border-slate-300 bg-white px-2 py-1.5 text-xs focus:border-slate-500 focus:outline-none disabled:bg-slate-100 disabled:text-slate-400"
              >
                <option value="">Profissional...</option>
                {profissionaisDoServico.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.nome}
                  </option>
                ))}
              </select>
            </div>
            <button
              type="button"
              onClick={adicionarItem}
              disabled={!servicoIdNovo || !profissionalIdNovo || adicionando}
              className="mt-2 w-full rounded bg-slate-800 py-1.5 text-xs font-medium text-white hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {adicionando ? 'Adicionando...' : 'Adicionar'}
            </button>
          </fieldset>

          <label className="mt-3 flex items-start gap-2 text-xs text-slate-700">
            <input
              type="checkbox"
              checked={pagoConfirmado}
              onChange={(e) => setPagoConfirmado(e.target.checked)}
              className="mt-0.5"
            />
            <span>
              Confirmo que o cliente pagou <strong>{formatBRL(Number(comanda.valorTotal))}</strong>
            </span>
          </label>

          {pendencias.length > 0 && (
            <ul className="mt-2 list-disc space-y-0.5 pl-4 text-xs text-amber-700">
              {pendencias.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          )}

          <CheckoutAvancado
            comandaId={comanda.id}
            total={Number(comanda.valorTotal)}
            produtosVenda={comanda.produtosVenda ?? []}
            saldoCashback={Number(comanda.saldoCashback ?? 0)}
            profissionais={[...new Map(comanda.itens.map((i) => [i.profissional.id, { id: i.profissional.id, nome: i.profissional.nome }])).values()]}
            fechando={fechando}
            bloqueado={pendencias.length > 0 || !pagoConfirmado}
            onMudou={carregar}
            onFechar={(pagamentos, gorjetas) => fechar(null, { pagamentos, gorjetas })}
          />

          <div className="mt-3">
            <p className="mb-1 text-xs font-medium text-slate-500">Fechar com (uma forma só)</p>
            <div className="grid grid-cols-3 gap-1.5">
              {(['dinheiro', 'cartao', 'pix'] as FormaFechamento[]).map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => fechar(f)}
                  disabled={fechando || pendencias.length > 0}
                  className="rounded border border-slate-300 py-1.5 text-xs font-medium capitalize text-slate-600 hover:bg-slate-50 disabled:opacity-50"
                >
                  {f}
                </button>
              ))}
            </div>
          </div>
        </>
      )}

      {comanda.status === 'fechada' && (comanda.pagamentos?.length ?? 0) > 1 && (
        <ul className="mt-3 space-y-0.5 text-xs text-slate-500">
          {comanda.pagamentos!.map((pg) => (
            <li key={pg.id}>
              {formatBRL(Number(pg.valor))} via <span className="font-medium capitalize">{pg.forma}</span>
              {pg.parcelas > 1 ? ` em ${pg.parcelas}×` : ''}
              {pg.pagadorNome ? ` · ${pg.pagadorNome}` : ''}
            </li>
          ))}
        </ul>
      )}
      {comanda.status === 'fechada' && (comanda.gorjetas?.length ?? 0) > 0 && (
        <p className="mt-1 text-xs text-slate-500">
          Gorjetas: {comanda.gorjetas!.map((g) => `${g.nome} ${formatBRL(Number(g.valor))}`).join(' · ')}
        </p>
      )}
      {comanda.status === 'fechada' && comanda.pagamento && (comanda.pagamentos?.length ?? 0) <= 1 && (
        <p className="mt-3 text-xs text-slate-500">
          {formatBRL(Number(comanda.pagamento.valor))} pago via{' '}
          <span className="font-medium capitalize">{comanda.pagamento.forma}</span> ·{' '}
          {comanda.pagamento.status === 'confirmado' ? 'Confirmado' : 'Aguardando validação do PIX'}
        </p>
      )}

      {comanda.status === 'fechada' && <NotasFiscaisComanda comandaId={comanda.id} />}

      {erro && <p className="mt-2 text-xs text-red-600">{erro}</p>}
    </div>
  );
}
