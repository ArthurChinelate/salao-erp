import { FormEvent, useEffect, useState } from 'react';
import { api } from '../../services/api';
import { formatBRL } from '../../utils/format';
import { ProfissionalResumo, Produto, Servico, ServicoProduto } from '../Configuracoes/types';

type TipoPreco = 'fixo' | 'a_partir_de' | 'sob_consulta';

const TIPOS_PRECO: { valor: TipoPreco; rotulo: string; ajuda: string }[] = [
  { valor: 'fixo', rotulo: 'Preço fixo', ajuda: 'Clientes veem o valor.' },
  {
    valor: 'a_partir_de',
    rotulo: 'A partir de',
    ajuda: 'Clientes veem "a partir de" e o valor; na comanda dá para cobrar mais.',
  },
  {
    valor: 'sob_consulta',
    rotulo: 'Sob consulta',
    ajuda: 'Clientes veem "Sob consulta" no lugar do preço, e o valor é definido na comanda.',
  },
];

interface Props {
  servico: Servico | null; // null = create mode
  // Recepção: every field shown but disabled, no Salvar/Remover.
  somenteLeitura?: boolean;
  onClose: () => void;
  onSalvo: () => void;
}

export default function ServicoModal({ servico, somenteLeitura = false, onClose, onSalvo }: Props) {
  const modoEdicao = servico !== null;
  // Pacote: N atendimentos (cargas) of one serviço, sold on the comanda. The
  // tipo is chosen when creating and never changes.
  const [tipo, setTipo] = useState<'servico' | 'pacote'>(servico?.tipo ?? 'servico');
  const ehPacote = tipo === 'pacote';
  const [pacoteServicoId, setPacoteServicoId] = useState(servico?.pacote_servico_id ? String(servico.pacote_servico_id) : '');
  const [pacoteCargas, setPacoteCargas] = useState(String(servico?.pacote_cargas ?? 5));
  const [servicosBase, setServicosBase] = useState<Servico[] | null>(null);

  const [nomeMostra, setNomeMostra] = useState(servico?.nome_mostra ?? '');
  const [nomeConsulta, setNomeConsulta] = useState(servico?.nome_consulta ?? '');
  // While creating, the nome de consulta follows the nome de mostra until
  // staff type something different into it.
  const [consultaEditada, setConsultaEditada] = useState(modoEdicao);
  const [categoria, setCategoria] = useState(servico?.categoria ?? '');
  const [duracaoMinutos, setDuracaoMinutos] = useState(String(servico?.duracao_minutos ?? 30));
  const [valor, setValor] = useState(servico?.valor ?? '');
  // fixo: clients see the valor; a_partir_de: "a partir de R$ X" (the comanda
  // can raise it); sob_consulta: "Sob consulta" (set in the comanda).
  const [tipoPreco, setTipoPreco] = useState<TipoPreco>(
    servico?.sob_consulta ? 'sob_consulta' : servico?.a_partir_de ? 'a_partir_de' : 'fixo'
  );
  const sobConsulta = tipoPreco === 'sob_consulta';
  const [tempoRetornoDias, setTempoRetornoDias] = useState(
    servico?.tempo_retorno_dias !== null && servico?.tempo_retorno_dias !== undefined ? String(servico.tempo_retorno_dias) : ''
  );
  const [ativo, setAtivo] = useState(servico?.ativo ?? true);

  const [profissionais, setProfissionais] = useState<ProfissionalResumo[] | null>(null);
  const [habilitados, setHabilitados] = useState<Set<number>>(new Set());

  const [produtosDisponiveis, setProdutosDisponiveis] = useState<Produto[] | null>(null);
  const [produtosUsados, setProdutosUsados] = useState<Map<number, string>>(new Map());

  const [salvando, setSalvando] = useState(false);
  const [confirmandoRemocao, setConfirmandoRemocao] = useState(false);
  const [removendo, setRemovendo] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  useEffect(() => {
    if (!ehPacote || servicosBase) return;
    api
      .get<Servico[]>('/servicos', { params: { incluirInativos: true } })
      .then((res) => setServicosBase(res.data.filter((s) => s.ativo || s.id === servico?.pacote_servico_id)));
  }, [ehPacote, servicosBase, servico?.pacote_servico_id]);

  useEffect(() => {
    if (!modoEdicao || servico.tipo === 'pacote') return;
    api.get<ProfissionalResumo[]>('/profissionais').then((res) => setProfissionais(res.data));
    api.get<{ id: number }[]>(`/servicos/${servico.id}/profissionais`).then((res) => {
      setHabilitados(new Set(res.data.map((p) => p.id)));
    });
    api.get<Produto[]>('/estoque').then((res) => setProdutosDisponiveis(res.data));
    api.get<ServicoProduto[]>(`/servicos/${servico.id}/produtos`).then((res) => {
      setProdutosUsados(new Map(res.data.map((p) => [p.id, p.quantidade_consumida])));
    });
  }, [modoEdicao, servico?.id]);

  const alternarProfissional = (id: number) => {
    setHabilitados((atual) => {
      const proximo = new Set(atual);
      if (proximo.has(id)) {
        proximo.delete(id);
      } else {
        proximo.add(id);
      }
      return proximo;
    });
  };

  const alternarProduto = (id: number) => {
    setProdutosUsados((atual) => {
      const proximo = new Map(atual);
      if (proximo.has(id)) {
        proximo.delete(id);
      } else {
        proximo.set(id, '1');
      }
      return proximo;
    });
  };

  const alterarQuantidadeProduto = (id: number, quantidade: string) => {
    setProdutosUsados((atual) => new Map(atual).set(id, quantidade));
  };

  const salvarPacote = async () => {
    if (!nomeMostra.trim() || !pacoteServicoId || !(Number(pacoteCargas) >= 1) || !(Number(valor) > 0)) {
      setErro('Nome, serviço incluído, quantidade de cargas e valor do pacote são obrigatórios.');
      return;
    }
    setSalvando(true);
    setErro(null);
    try {
      const payload = {
        tipo: 'pacote',
        nomeMostra: nomeMostra.trim(),
        nomeConsulta: (nomeConsulta || nomeMostra).trim(),
        categoria: categoria.trim() || null,
        valor: Number(valor),
        pacoteServicoId: Number(pacoteServicoId),
        pacoteCargas: Number(pacoteCargas),
        ...(modoEdicao ? { ativo } : {}),
      };
      if (modoEdicao) {
        await api.put(`/servicos/${servico.id}`, payload);
      } else {
        await api.post('/servicos', payload);
      }
      onSalvo();
      onClose();
    } catch (err: any) {
      setErro(err?.response?.data?.error ?? 'Não foi possível salvar o pacote.');
    } finally {
      setSalvando(false);
    }
  };

  const salvar = async (e: FormEvent) => {
    e.preventDefault();
    if (somenteLeitura) return;
    if (ehPacote) return salvarPacote();
    if (!nomeMostra.trim() || !nomeConsulta.trim() || !duracaoMinutos || (!valor && !sobConsulta)) {
      setErro('Nome de mostra, nome de consulta, duração e valor são obrigatórios.');
      return;
    }
    if (modoEdicao) {
      for (const [, quantidade] of produtosUsados) {
        if (!(Number(quantidade) > 0)) {
          setErro('Informe uma quantidade consumida maior que zero para cada produto marcado.');
          return;
        }
      }
    }

    setSalvando(true);
    setErro(null);
    try {
      const payload = {
        nomeMostra: nomeMostra.trim(),
        nomeConsulta: nomeConsulta.trim(),
        categoria: categoria.trim() || null,
        duracaoMinutos: Number(duracaoMinutos),
        valor: Number(valor || 0),
        sobConsulta,
        aPartirDe: tipoPreco === 'a_partir_de',
        tempoRetornoDias: tempoRetornoDias ? Number(tempoRetornoDias) : null,
        ...(modoEdicao ? { ativo } : {}),
      };
      if (modoEdicao) {
        await api.put(`/servicos/${servico.id}`, payload);
        await api.put(`/servicos/${servico.id}/profissionais`, { profissionalIds: [...habilitados] });
        await api.put(`/servicos/${servico.id}/produtos`, {
          produtos: [...produtosUsados].map(([produtoId, quantidadeConsumida]) => ({
            produtoId,
            quantidadeConsumida: Number(quantidadeConsumida),
          })),
        });
      } else {
        await api.post('/servicos', payload);
      }
      onSalvo();
      onClose();
    } catch (err: any) {
      setErro(err?.response?.data?.error ?? 'Não foi possível salvar o serviço.');
    } finally {
      setSalvando(false);
    }
  };

  const remover = async () => {
    if (!servico) return;
    setRemovendo(true);
    setErro(null);
    try {
      await api.delete(`/servicos/${servico.id}`);
      onSalvo();
      onClose();
    } catch (err: any) {
      setErro(err?.response?.data?.error ?? 'Não foi possível remover o serviço.');
      setRemovendo(false);
    }
  };

  return (
    <div className="fixed inset-0 z-30 !mt-0 flex items-center justify-center bg-black/30 p-4">
      <div className="modal-caixa rolagem w-full max-w-md overflow-y-auto rounded-lg bg-white p-6 shadow-xl">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold text-slate-800">
            {modoEdicao ? nomeMostra : ehPacote ? 'Novo pacote' : 'Novo serviço'}
          </h2>
          <button onClick={onClose} className="text-slate-400 hover:text-slate-700">
            ✕
          </button>
        </div>

        <form onSubmit={salvar} className="mt-4">
          {/* A disabled fieldset disables every field inside it at once. */}
          <fieldset disabled={somenteLeitura} className="space-y-3">
          {somenteLeitura && (
            <p className="rounded bg-slate-100 px-3 py-2 text-xs text-slate-600">
              Somente leitura: só o gestor altera serviços.
            </p>
          )}
          {!modoEdicao && (
            <fieldset>
              <legend className="mb-1 block text-xs font-medium text-slate-500">Tipo</legend>
              <div className="grid grid-cols-2 gap-2">
                {(
                  [
                    ['servico', 'Serviço', 'Um atendimento, agendado na Agenda.'],
                    ['pacote', 'Pacote', 'Um número de atendimentos de um serviço, vendido na comanda.'],
                  ] as const
                ).map(([valorTipo, rotulo, ajuda]) => (
                  <label
                    key={valorTipo}
                    className={`cursor-pointer rounded border p-2.5 text-sm ${
                      tipo === valorTipo ? 'border-slate-800 bg-slate-50' : 'border-slate-200 hover:border-slate-300'
                    }`}
                  >
                    <input
                      type="radio"
                      name="tipo"
                      value={valorTipo}
                      checked={tipo === valorTipo}
                      onChange={() => setTipo(valorTipo)}
                      className="sr-only"
                    />
                    <span className="font-medium text-slate-800">{rotulo}</span>
                    <span className="mt-0.5 block text-xs text-slate-500">{ajuda}</span>
                  </label>
                ))}
              </div>
            </fieldset>
          )}
          {modoEdicao && ehPacote && (
            <p className="rounded bg-violet-50 px-3 py-2 text-xs text-violet-800">
              Pacote: vendido como item da comanda. Cada atendimento concluído do serviço incluído usa uma carga, e o saldo
              fica no perfil da cliente.
            </p>
          )}
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-500">Nome de mostra</label>
            <input
              value={nomeMostra}
              onChange={(e) => {
                setNomeMostra(e.target.value);
                if (!consultaEditada) setNomeConsulta(e.target.value);
              }}
              className="w-full rounded border border-slate-300 px-3 py-2 text-sm focus:border-slate-500 focus:outline-none"
            />
            <p className="mt-1 text-xs text-slate-400">O nome que aparece em todo lugar: para a equipe e para as clientes.</p>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-500">Nome de consulta</label>
            <input
              value={nomeConsulta}
              onChange={(e) => {
                setNomeConsulta(e.target.value);
                setConsultaEditada(true);
              }}
              className="w-full rounded border border-slate-300 px-3 py-2 text-sm focus:border-slate-500 focus:outline-none"
            />
            <p className="mt-1 text-xs text-slate-400">Nome interno: não aparece nas telas, só define a ordem alfabética das listas de serviços (e também serve na busca).</p>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-500">Categoria</label>
            <input
              value={categoria}
              onChange={(e) => setCategoria(e.target.value)}
              className="w-full rounded border border-slate-300 px-3 py-2 text-sm focus:border-slate-500 focus:outline-none"
            />
          </div>
          {ehPacote ? (
            <>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-500">Serviço incluído</label>
                <select
                  value={pacoteServicoId}
                  onChange={(e) => setPacoteServicoId(e.target.value)}
                  className="w-full rounded border border-slate-300 bg-white px-3 py-2 text-sm focus:border-slate-500 focus:outline-none"
                >
                  <option value="">{servicosBase === null ? 'Carregando...' : 'Escolha o serviço'}</option>
                  {servicosBase?.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.nome_mostra}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex gap-3">
                <div className="flex-1">
                  <label className="mb-1 block text-xs font-medium text-slate-500">Cargas (atendimentos)</label>
                  <input
                    type="number"
                    min={1}
                    max={100}
                    value={pacoteCargas}
                    onChange={(e) => setPacoteCargas(e.target.value)}
                    className="w-full rounded border border-slate-300 px-3 py-2 text-sm focus:border-slate-500 focus:outline-none"
                  />
                </div>
                <div className="flex-1">
                  <label className="mb-1 block text-xs font-medium text-slate-500">Valor do pacote (R$)</label>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    value={valor}
                    onChange={(e) => setValor(e.target.value)}
                    className="w-full rounded border border-slate-300 px-3 py-2 text-sm focus:border-slate-500 focus:outline-none"
                  />
                </div>
              </div>
              {Number(valor) > 0 && Number(pacoteCargas) >= 1 && (
                <p className="text-xs text-slate-500">
                  {formatBRL(Number(valor) / Number(pacoteCargas))} por atendimento. A comissão de cada atendimento é
                  sobre esse valor; a venda do pacote não gera comissão.
                </p>
              )}
            </>
          ) : (
            <>
          <div className="flex gap-3">
            <div className="flex-1">
              <label className="mb-1 block text-xs font-medium text-slate-500">Duração (min)</label>
              <input
                type="number"
                min={1}
                value={duracaoMinutos}
                onChange={(e) => setDuracaoMinutos(e.target.value)}
                className="w-full rounded border border-slate-300 px-3 py-2 text-sm focus:border-slate-500 focus:outline-none"
              />
            </div>
            <div className="flex-1">
              <label className="mb-1 block text-xs font-medium text-slate-500">
                {sobConsulta ? 'Valor de referência (R$)' : tipoPreco === 'a_partir_de' ? 'Valor inicial (R$)' : 'Valor (R$)'}
              </label>
              <input
                type="number"
                min={0}
                step="0.01"
                value={valor}
                onChange={(e) => setValor(e.target.value)}
                placeholder={sobConsulta ? 'Opcional' : undefined}
                className="w-full rounded border border-slate-300 px-3 py-2 text-sm focus:border-slate-500 focus:outline-none"
              />
            </div>
          </div>
          <fieldset>
            <legend className="mb-1 block text-xs font-medium text-slate-500">Tipo de preço</legend>
            <div className="space-y-1.5">
              {TIPOS_PRECO.map((t) => (
                <label key={t.valor} className="flex items-start gap-2 text-sm text-slate-700">
                  <input
                    type="radio"
                    name="tipoPreco"
                    value={t.valor}
                    checked={tipoPreco === t.valor}
                    onChange={() => setTipoPreco(t.valor)}
                    className="mt-0.5 h-4 w-4 shrink-0 border-slate-300"
                  />
                  <span>
                    {t.rotulo}
                    <span className="block text-xs text-slate-500">{t.ajuda}</span>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-500">Retorno sugerido (dias)</label>
            <input
              type="number"
              min={0}
              value={tempoRetornoDias}
              onChange={(e) => setTempoRetornoDias(e.target.value)}
              placeholder="Opcional"
              className="w-full rounded border border-slate-300 px-3 py-2 text-sm focus:border-slate-500 focus:outline-none"
            />
          </div>
            </>
          )}

          {modoEdicao && (
            <label className="flex items-center gap-2 text-sm text-slate-600">
              <input
                type="checkbox"
                checked={ativo}
                onChange={(e) => setAtivo(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300"
              />
              {ehPacote
                ? 'Pacote ativo (desmarcar tira das opções da comanda; quem já comprou continua usando)'
                : 'Serviço ativo (desmarcar remove das opções de agendamento)'}
            </label>
          )}

          {modoEdicao && !ehPacote && (
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-500">Profissionais habilitados</label>
              {profissionais === null ? (
                <p className="text-xs text-slate-400">Carregando...</p>
              ) : profissionais.length === 0 ? (
                <p className="text-xs text-slate-400">Nenhum profissional ativo cadastrado.</p>
              ) : (
                <div className="space-y-1.5 rounded border border-slate-200 p-3">
                  {profissionais.map((p) => (
                    <label key={p.id} className="flex items-center gap-2 text-sm text-slate-600">
                      <input
                        type="checkbox"
                        checked={habilitados.has(p.id)}
                        onChange={() => alternarProfissional(p.id)}
                        className="h-4 w-4 rounded border-slate-300"
                      />
                      <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: p.cor }} />
                      {p.nome}
                    </label>
                  ))}
                </div>
              )}
            </div>
          )}

          {modoEdicao && !ehPacote && (
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-500">Produtos do estoque consumidos</label>
              {produtosDisponiveis === null ? (
                <p className="text-xs text-slate-400">Carregando...</p>
              ) : produtosDisponiveis.length === 0 ? (
                <p className="text-xs text-slate-400">Nenhum produto ativo cadastrado no estoque.</p>
              ) : (
                <div className="space-y-1.5 rounded border border-slate-200 p-3">
                  {produtosDisponiveis.map((p) => (
                    <div key={p.id} className="flex items-center gap-2 text-sm text-slate-600">
                      <label className="flex flex-1 items-center gap-2">
                        <input
                          type="checkbox"
                          checked={produtosUsados.has(p.id)}
                          onChange={() => alternarProduto(p.id)}
                          className="h-4 w-4 rounded border-slate-300"
                        />
                        {p.nome}
                      </label>
                      {produtosUsados.has(p.id) && (
                        <div className="flex items-center gap-1">
                          <input
                            type="number"
                            min={0}
                            step="0.01"
                            value={produtosUsados.get(p.id)}
                            onChange={(e) => alterarQuantidadeProduto(p.id, e.target.value)}
                            className="w-20 rounded border border-slate-300 px-2 py-1 text-xs focus:border-slate-500 focus:outline-none"
                          />
                          <span className="text-xs text-slate-400">{p.unidade}</span>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {erro && <p className="text-sm text-red-600">{erro}</p>}

          {!somenteLeitura && (
          <button
            type="submit"
            disabled={salvando}
            className="w-full rounded bg-slate-800 py-2.5 text-sm font-medium text-white hover:bg-slate-700 disabled:opacity-50"
          >
            {salvando ? 'Salvando...' : modoEdicao ? 'Salvar' : 'Cadastrar'}
          </button>
          )}

          {modoEdicao && !somenteLeitura &&
            (confirmandoRemocao ? (
              <div className="rounded border border-red-200 bg-red-50 p-3 text-sm">
                <p className="text-red-700">
                  Remover "{nomeMostra}"? Ele sai da lista de serviços e não pode mais ser agendado. Agendamentos e
                  comandas antigos continuam mostrando o serviço, e os relatórios não mudam.
                </p>
                <div className="mt-2 flex gap-2">
                  <button
                    type="button"
                    onClick={remover}
                    disabled={removendo}
                    className="rounded bg-red-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-red-700 disabled:opacity-50"
                  >
                    {removendo ? 'Removendo...' : 'Remover'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmandoRemocao(false)}
                    className="rounded px-3 py-1.5 text-sm text-slate-600 hover:bg-slate-100"
                  >
                    Cancelar
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmandoRemocao(true)}
                className="w-full rounded py-2 text-sm font-medium text-red-600 hover:bg-red-50"
              >
                Remover serviço
              </button>
            ))}
          </fieldset>
        </form>
      </div>
    </div>
  );
}
