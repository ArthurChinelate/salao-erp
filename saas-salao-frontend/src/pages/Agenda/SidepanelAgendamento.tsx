import { FormEvent, useEffect, useState } from 'react';
import { api } from '../../services/api';
import { buscaCombina, formatBRL } from '../../utils/format';
import BuscaServico from '../../components/BuscaServico';
import { Cliente, Servico, Profissional } from './types';
import SeletorDataHora from './SeletorDataHora';

type ClienteResumo = Pick<Cliente, 'id' | 'nome' | 'telefone'>;

// How the client asked for the booking. 'whatsapp' is a WhatsApp request the
// team enters by hand (the bot's own bookings are origem 'bot').
export type OrigemManual = 'recepcao' | 'whatsapp';

interface Props {
  onClose: () => void;
  onCriado: () => void;
  // Opened from a WhatsApp conversation in Atendimentos: the client and the
  // origem come pre-filled (both can still be changed).
  clienteInicial?: ClienteResumo | null;
  origemInicial?: OrigemManual;
  // A profissional booking in their own agenda (Equipe → "Pode criar
  // agendamentos na própria agenda"): the profissional is fixed to them,
  // only the serviços they perform are listed, and the sinal is left to
  // the recepção.
  meuProfissionalId?: number;
}

type FormaSinal = 'sem_sinal' | 'dinheiro' | 'cartao' | 'pix';

type ProfissionalDoServico = { id: number; nome: string; cor: string; duracao_minutos: number };

// Categoria filter value for serviços with no categoria.
const SEM_CATEGORIA = '__sem_categoria__';

const ORIGENS: { valor: OrigemManual; label: string }[] = [
  { valor: 'recepcao', label: 'Balcão / telefone' },
  { valor: 'whatsapp', label: 'WhatsApp' },
];

export default function SidepanelAgendamento({
  onClose,
  onCriado,
  clienteInicial = null,
  origemInicial = 'recepcao',
  meuProfissionalId,
}: Props) {
  const naPropriaAgenda = meuProfissionalId !== undefined;
  const [origem, setOrigem] = useState<OrigemManual>(origemInicial);
  const [buscaCliente, setBuscaCliente] = useState('');
  const [resultadosCliente, setResultadosCliente] = useState<Cliente[]>([]);
  const [clienteSelecionado, setClienteSelecionado] = useState<ClienteResumo | null>(clienteInicial);
  const [criandoCliente, setCriandoCliente] = useState(false);
  const [novoClienteTelefone, setNovoClienteTelefone] = useState('');
  const [erroNovoCliente, setErroNovoCliente] = useState<string | null>(null);
  const [clienteExistente, setClienteExistente] = useState<Cliente | null>(null);

  const [servicos, setServicos] = useState<Servico[]>([]);
  // In the order they'll be done (the order they were picked).
  const [servicoIds, setServicoIds] = useState<number[]>([]);
  const [filtroCategoria, setFiltroCategoria] = useState<string | null>(null);
  const [buscaServico, setBuscaServico] = useState('');

  // Who performs every chosen serviço, with their total time for all of them.
  const [profissionaisDoServico, setProfissionaisDoServico] = useState<ProfissionalDoServico[]>([]);
  const [totalProfissionais, setTotalProfissionais] = useState(0);
  const [profissionalId, setProfissionalId] = useState<number | null>(null);
  // Several serviços may each go to a different profissional ("Um por
  // serviço"), done one after the other or at the same time (simultaneo).
  const [listasPorServico, setListasPorServico] = useState<Record<number, ProfissionalDoServico[]>>({});
  const [umPorServicoEscolhido, setUmPorServico] = useState(false);
  const [profissionalPorServico, setProfissionalPorServico] = useState<Record<number, number | null>>({});
  const [simultaneo, setSimultaneo] = useState(false);

  const [dataHora, setDataHora] = useState<Date | null>(null);
  const [formaSinal, setFormaSinal] = useState<FormaSinal>('sem_sinal');
  const [valorSinal, setValorSinal] = useState('');

  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  const servicosSelecionados = servicoIds
    .map((id) => servicos.find((s) => s.id === id))
    .filter((s): s is Servico => s !== undefined);
  const categorias = [...new Set(servicos.map((s) => s.categoria).filter((c): c is string => !!c))].sort((a, b) =>
    a.localeCompare(b, 'pt-BR')
  );
  const temSemCategoria = servicos.some((s) => !s.categoria);
  const servicosFiltrados = servicos.filter(
    (s) =>
      (filtroCategoria === null ? true : filtroCategoria === SEM_CATEGORIA ? !s.categoria : s.categoria === filtroCategoria) &&
      buscaCombina(buscaServico, s.nome, s.nome_consulta)
  );
  const valorTotal = servicosSelecionados.reduce((total, s) => total + (s.sob_consulta ? 0 : Number(s.valor)), 0);
  const algumSobConsulta = servicosSelecionados.some((s) => s.sob_consulta);
  const algumAPartirDe = servicosSelecionados.some((s) => s.a_partir_de);
  const umPorServico = umPorServicoEscolhido && !naPropriaAgenda && servicoIds.length > 1;
  // Who does each chosen serviço, in order (null = not picked yet).
  const profissionaisEscolhidos = servicoIds.map((id) =>
    umPorServico ? profissionalPorServico[id] ?? null : profissionalId
  );
  const todosEscolhidos = servicoIds.length > 0 && profissionaisEscolhidos.every((p) => p !== null);
  const variosProfissionais = new Set(profissionaisEscolhidos).size > 1;
  const emParalelo = variosProfissionais && simultaneo;
  const duracaoDe = (servicoId: number, profId: number | null) =>
    listasPorServico[servicoId]?.find((p) => p.id === profId)?.duracao_minutos ??
    servicos.find((s) => s.id === servicoId)?.duracao_minutos ??
    0;
  // Em sequência: the sum. Ao mesmo tempo: the longest profissional's part.
  const duracaoTotal = umPorServico
    ? emParalelo
      ? Math.max(
          ...[...new Set(profissionaisEscolhidos)].map((prof) =>
            servicoIds.reduce((t, id, i) => t + (profissionaisEscolhidos[i] === prof ? duracaoDe(id, prof) : 0), 0)
          )
        )
      : servicoIds.reduce((t, id, i) => t + duracaoDe(id, profissionaisEscolhidos[i]), 0)
    : profissionaisDoServico.find((p) => p.id === profissionalId)?.duracao_minutos ??
      servicosSelecionados.reduce((total, s) => total + s.duracao_minutos, 0);

  const alternarServico = (id: number) =>
    setServicoIds((atual) => (atual.includes(id) ? atual.filter((s) => s !== id) : [...atual, id]));

  useEffect(() => {
    if (naPropriaAgenda) {
      Promise.all([
        api.get<Servico[]>('/servicos'),
        api.get<{ servicos: { servicoId: number }[] }>('/profissionais/me/duracoes'),
      ]).then(([todos, meus]) => {
        const ids = new Set(meus.data.servicos.map((s) => s.servicoId));
        setServicos(todos.data.filter((s) => ids.has(s.id)));
      });
      return;
    }
    api.get<Servico[]>('/servicos').then((res) => setServicos(res.data));
    api.get<Profissional[]>('/profissionais').then((res) => setTotalProfissionais(res.data.length));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (buscaCliente.trim().length < 2) {
      setResultadosCliente([]);
      return;
    }
    const id = setTimeout(() => {
      api.get<Cliente[]>('/clientes', { params: { busca: buscaCliente } }).then((res) => setResultadosCliente(res.data));
    }, 250);
    return () => clearTimeout(id);
  }, [buscaCliente]);

  // Only profissionais who perform every chosen serviço; their time is the
  // sum of their own time for each. Keeps the chosen one when they still fit.
  const chaveServicos = servicoIds.join(',');
  useEffect(() => {
    setDataHora(null);
    if (servicoIds.length === 0) {
      setProfissionaisDoServico([]);
      setProfissionalId(null);
      return;
    }
    let cancelado = false;
    Promise.all(servicoIds.map((id) => api.get<ProfissionalDoServico[]>(`/servicos/${id}/profissionais`))).then(
      (respostas) => {
        if (cancelado) return;
        const listas = Object.fromEntries(servicoIds.map((id, i) => [id, respostas[i].data]));
        setListasPorServico(listas);
        // Each serviço keeps its profissional while they still do it; else
        // the one picked for all, or the only one who does it.
        setProfissionalPorServico((atual) =>
          Object.fromEntries(
            servicoIds.map((id) => {
              const lista = listas[id];
              const manter = [atual[id], profissionalId].find((p) => p != null && lista.some((q) => q.id === p));
              return [id, manter ?? (lista.length === 1 ? lista[0].id : null)];
            })
          )
        );
        const [primeira, ...resto] = respostas.map((r) => r.data);
        const comuns = primeira
          .filter((p) => resto.every((lista) => lista.some((q) => q.id === p.id)))
          .map((p) => ({
            ...p,
            duracao_minutos:
              p.duracao_minutos +
              resto.reduce((total, lista) => total + (lista.find((q) => q.id === p.id)?.duracao_minutos ?? 0), 0),
          }));
        setProfissionaisDoServico(comuns);
        // Nobody does all of them: each serviço needs its own profissional.
        if (!naPropriaAgenda && servicoIds.length > 1 && comuns.length === 0) setUmPorServico(true);
        if (naPropriaAgenda) {
          setProfissionalId(comuns.some((p) => p.id === meuProfissionalId) ? meuProfissionalId : null);
        } else {
          setProfissionalId((atual) => (comuns.some((p) => p.id === atual) ? atual : null));
        }
      }
    );
    return () => {
      cancelado = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chaveServicos]);

  // A time free for one set of profissionais may not be for another.
  const chaveProfissionais = `${profissionaisEscolhidos.join(',')}|${emParalelo}`;
  useEffect(() => {
    setDataHora(null);
  }, [chaveProfissionais]);

  const criarClienteRapido = async () => {
    if (!buscaCliente.trim() || !novoClienteTelefone.trim()) return;
    setErroNovoCliente(null);
    setClienteExistente(null);
    try {
      const res = await api.post<Cliente>('/clientes', { nome: buscaCliente.trim(), telefone: novoClienteTelefone.trim() });
      setClienteSelecionado(res.data);
      setCriandoCliente(false);
    } catch (e: any) {
      setErroNovoCliente(e?.response?.data?.error ?? 'Não foi possível cadastrar o cliente.');
      // Telefone já cadastrado: most likely the same person under another
      // spelling — offer the existing record instead of a dead end.
      if (e?.response?.status === 409) {
        const telefone = novoClienteTelefone.trim();
        const busca = await api.get<Cliente[]>('/clientes', { params: { busca: telefone } }).catch(() => null);
        setClienteExistente(busca?.data.find((c) => c.telefone.replace(/\D/g, '') === telefone.replace(/\D/g, '')) ?? null);
      }
    }
  };

  const usarClienteExistente = () => {
    setClienteSelecionado(clienteExistente);
    setCriandoCliente(false);
    setErroNovoCliente(null);
    setClienteExistente(null);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setErro(null);

    if (!clienteSelecionado || !todosEscolhidos || !dataHora) {
      setErro(
        naPropriaAgenda && servicoIds.length > 0 && !profissionalId
          ? 'Você não atende todos estes serviços juntos.'
          : umPorServico && !todosEscolhidos
            ? 'Escolha um profissional para cada serviço.'
            : 'Preencha cliente, serviço, profissional e horário.'
      );
      return;
    }

    setEnviando(true);
    try {
      await api.post('/agendamentos', {
        clienteId: clienteSelecionado.id,
        servicoIds,
        ...(variosProfissionais
          ? { profissionalIds: profissionaisEscolhidos, simultaneo: emParalelo }
          : { profissionalId: profissionaisEscolhidos[0] }),
        inicio: dataHora.toISOString(),
        ...(naPropriaAgenda
          ? {}
          : { sinalForma: formaSinal, sinalValor: formaSinal === 'sem_sinal' ? 0 : Number(valorSinal || 0) }),
        origem,
      });
      onCriado();
    } catch (e: any) {
      setErro(e?.response?.data?.error ?? 'Não foi possível criar o agendamento.');
    } finally {
      setEnviando(false);
    }
  };

  return (
    <div className="fixed inset-0 z-30 !mt-0 flex justify-end bg-black/30">
      <form onSubmit={handleSubmit} className="rolagem flex h-full w-full max-w-md flex-col overflow-y-auto overscroll-contain bg-white p-6 shadow-xl">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold text-slate-800">Novo agendamento</h2>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-slate-700">
            ✕
          </button>
        </div>

        {/* Origem */}
        <div className="mt-5">
          <label className="mb-1 block text-xs font-medium text-slate-500">Como a cliente pediu o horário?</label>
          <div className="grid grid-cols-2 gap-1.5">
            {ORIGENS.map((o) => (
              <button
                type="button"
                key={o.valor}
                aria-pressed={origem === o.valor}
                onClick={() => setOrigem(o.valor)}
                className={`rounded border py-1.5 text-xs font-medium ${
                  origem === o.valor
                    ? o.valor === 'whatsapp'
                      ? 'border-emerald-600 bg-emerald-600 text-white'
                      : 'border-slate-800 bg-slate-800 text-white'
                    : 'border-slate-300 text-slate-600 hover:bg-slate-50'
                }`}
              >
                {o.label}
              </button>
            ))}
          </div>
        </div>

        {/* Cliente */}
        <div className="mt-4">
          <label className="mb-1 block text-xs font-medium text-slate-500">Cliente</label>
          {clienteSelecionado ? (
            <div className="flex items-center justify-between rounded border border-slate-300 px-3 py-2 text-sm">
              <span>
                {clienteSelecionado.nome} <span className="text-slate-400">· {clienteSelecionado.telefone}</span>
              </span>
              <button
                type="button"
                onClick={() => {
                  setClienteSelecionado(null);
                  setBuscaCliente('');
                }}
                className="text-xs text-slate-400 hover:text-slate-700"
              >
                trocar
              </button>
            </div>
          ) : (
            <div className="relative">
              <input
                value={buscaCliente}
                onChange={(e) => setBuscaCliente(e.target.value)}
                placeholder="Buscar por nome ou telefone"
                className="w-full rounded border border-slate-300 px-3 py-2 text-sm focus:border-slate-500 focus:outline-none"
              />
              {buscaCliente.trim().length >= 2 && !criandoCliente && (
                <div className="absolute z-10 mt-1 w-full rounded border border-slate-200 bg-white shadow-lg">
                  {resultadosCliente.map((c) => (
                    <button
                      type="button"
                      key={c.id}
                      onClick={() => setClienteSelecionado(c)}
                      className="block w-full px-3 py-2 text-left text-sm hover:bg-slate-50"
                    >
                      {c.nome} <span className="text-slate-400">· {c.telefone}</span>
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => setCriandoCliente(true)}
                    className="block w-full border-t px-3 py-2 text-left text-sm font-medium text-blue-600 hover:bg-slate-50"
                  >
                    + Cadastrar "{buscaCliente}" como novo cliente
                  </button>
                </div>
              )}
              {criandoCliente && (
                <div className="mt-2 rounded border border-slate-200 p-3">
                  <label className="mb-1 block text-xs font-medium text-slate-500">Telefone do novo cliente</label>
                  <input
                    value={novoClienteTelefone}
                    onChange={(e) => setNovoClienteTelefone(e.target.value)}
                    placeholder="11999999999"
                    className="w-full rounded border border-slate-300 px-3 py-2 text-sm focus:border-slate-500 focus:outline-none"
                  />
                  {erroNovoCliente && (
                    <div className="mt-2 text-xs text-red-600">
                      <p>{erroNovoCliente}</p>
                      {clienteExistente && (
                        <button
                          type="button"
                          onClick={usarClienteExistente}
                          className="mt-1 font-medium text-blue-600 hover:underline"
                        >
                          Usar {clienteExistente.nome}
                        </button>
                      )}
                    </div>
                  )}
                  <div className="mt-2 flex gap-2">
                    <button
                      type="button"
                      onClick={criarClienteRapido}
                      className="rounded bg-slate-800 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-700"
                    >
                      Cadastrar
                    </button>
                    <button
                      type="button"
                      onClick={() => setCriandoCliente(false)}
                      className="text-xs text-slate-500 hover:text-slate-700"
                    >
                      Cancelar
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Serviços */}
        <div className="mt-4">
          <label className="mb-1 block text-xs font-medium text-slate-500">
            Serviços <span className="font-normal text-slate-400">(marque um ou mais)</span>
          </label>
          <div className="mb-2">
            <BuscaServico valor={buscaServico} onChange={setBuscaServico} />
          </div>
          {(categorias.length > 0 || temSemCategoria) && (
            <div className="mb-2 flex flex-wrap gap-1.5" role="group" aria-label="Filtrar por categoria">
              {[
                { valor: null, label: 'Todas' },
                ...categorias.map((c) => ({ valor: c, label: c })),
                ...(temSemCategoria && categorias.length > 0 ? [{ valor: SEM_CATEGORIA, label: 'Sem categoria' }] : []),
              ].map((c) => (
                <button
                  type="button"
                  key={c.valor ?? 'todas'}
                  aria-pressed={filtroCategoria === c.valor}
                  onClick={() => setFiltroCategoria(c.valor)}
                  className={`rounded-full border px-2.5 py-0.5 text-xs font-medium ${
                    filtroCategoria === c.valor
                      ? 'border-slate-800 bg-slate-800 text-white'
                      : 'border-slate-300 text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  {c.label}
                </button>
              ))}
            </div>
          )}
          <div className="rolagem max-h-48 overflow-y-auto rounded border border-slate-300">
            {servicosFiltrados.length === 0 ? (
              <p className="px-3 py-2 text-xs text-slate-400">
                {buscaServico.trim() ? 'Nenhum serviço encontrado.' : 'Nenhum serviço nesta categoria.'}
              </p>
            ) : (
              servicosFiltrados.map((s) => (
                <label
                  key={s.id}
                  className="flex cursor-pointer items-center gap-2 border-b border-slate-100 px-3 py-1.5 text-sm last:border-b-0 hover:bg-slate-50"
                >
                  <input type="checkbox" checked={servicoIds.includes(s.id)} onChange={() => alternarServico(s.id)} />
                  <span className="flex-1">{s.nome}</span>
                  <span className="text-xs text-slate-400">
                    {s.duracao_minutos} min ·{' '}
                    {s.sob_consulta ? 'Sob consulta' : `${s.a_partir_de ? 'a partir de ' : ''}${formatBRL(Number(s.valor))}`}
                  </span>
                </label>
              ))
            )}
          </div>
          {servicosSelecionados.length > 0 && (
            <div className="mt-2 rounded bg-slate-50 px-3 py-2 text-xs text-slate-600">
              <ol className="space-y-1">
                {servicosSelecionados.map((s, i) => (
                  <li key={s.id} className="flex items-center gap-2">
                    <span className="text-slate-400">{i + 1}.</span>
                    <span className="flex-1">{s.nome}</span>
                    <span className="rounded bg-slate-200 px-1.5 py-0.5 font-medium uppercase text-slate-600">
                      {s.categoria ?? 'geral'}
                    </span>
                    <button
                      type="button"
                      onClick={() => alternarServico(s.id)}
                      aria-label={`Remover ${s.nome}`}
                      className="text-slate-400 hover:text-slate-700"
                    >
                      ✕
                    </button>
                  </li>
                ))}
              </ol>
              <p className="mt-1.5 border-t border-slate-200 pt-1.5 font-medium text-slate-700">
                {/* The chosen profissional's own time, once one is picked. */}
                Total: {duracaoTotal} min · {algumAPartirDe ? 'a partir de ' : ''}
                {formatBRL(valorTotal)}
                {algumSobConsulta && <span className="font-normal text-slate-500"> + sob consulta</span>}
              </p>
              {servicosSelecionados.length > 1 && (
                <p className="mt-0.5 text-slate-500">
                  {!variosProfissionais
                    ? 'Feitos em sequência, nesta ordem, pelo mesmo profissional.'
                    : emParalelo
                      ? 'Os profissionais começam juntos; cada um faz os seus serviços em sequência.'
                      : 'Feitos em sequência, nesta ordem, cada um com o seu profissional.'}
                </p>
              )}
            </div>
          )}
        </div>

        {/* Profissional */}
        {naPropriaAgenda ? (
          <div className="mt-4">
            <label className="mb-1 block text-xs font-medium text-slate-500">Profissional</label>
            <p className="rounded border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-700">
              Você <span className="text-slate-400">· na sua própria agenda</span>
            </p>
            {servicoIds.length > 1 && !profissionalId && profissionaisDoServico.length > 0 && (
              <p className="mt-1 text-xs text-red-600">Você não atende todos estes serviços juntos.</p>
            )}
          </div>
        ) : (
          <div className="mt-4">
            {servicoIds.length > 1 && (
              <div className="mb-3">
                <label className="mb-1 block text-xs font-medium text-slate-500">Quem faz os serviços?</label>
                <div className="grid grid-cols-2 gap-1.5" role="group" aria-label="Quem faz os serviços">
                  {[
                    { valor: false, label: 'Mesmo profissional' },
                    { valor: true, label: 'Um por serviço' },
                  ].map((o) => (
                    <button
                      type="button"
                      key={o.label}
                      aria-pressed={umPorServico === o.valor}
                      onClick={() => setUmPorServico(o.valor)}
                      className={`rounded border py-1.5 text-xs font-medium ${
                        umPorServico === o.valor
                          ? 'border-slate-800 bg-slate-800 text-white'
                          : 'border-slate-300 text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      {o.label}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {umPorServico ? (
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-500">
                  Profissional de cada serviço
                </label>
                <div className="space-y-2">
                  {servicosSelecionados.map((s, i) => {
                    const lista = listasPorServico[s.id] ?? [];
                    return (
                      <div key={s.id} className="flex items-center gap-2">
                        <span className="w-2/5 truncate text-sm text-slate-700" title={s.nome}>
                          <span className="text-slate-400">{i + 1}.</span> {s.nome}
                        </span>
                        <select
                          aria-label={`Profissional para ${s.nome}`}
                          value={profissionalPorServico[s.id] ?? ''}
                          onChange={(e) =>
                            setProfissionalPorServico((atual) => ({
                              ...atual,
                              [s.id]: e.target.value ? Number(e.target.value) : null,
                            }))
                          }
                          className="min-w-0 flex-1 rounded border border-slate-300 px-2 py-1.5 text-sm focus:border-slate-500 focus:outline-none"
                        >
                          <option value="">{lista.length === 0 ? 'Ninguém faz este serviço' : 'Selecione...'}</option>
                          {lista.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.nome}
                            </option>
                          ))}
                        </select>
                      </div>
                    );
                  })}
                </div>
                {variosProfissionais && (
                  <div className="mt-3">
                    <label className="mb-1 block text-xs font-medium text-slate-500">Como os serviços acontecem?</label>
                    <div className="grid grid-cols-2 gap-1.5" role="group" aria-label="Como os serviços acontecem">
                      {[
                        { valor: false, label: 'Um depois do outro' },
                        { valor: true, label: 'Ao mesmo tempo' },
                      ].map((o) => (
                        <button
                          type="button"
                          key={o.label}
                          aria-pressed={simultaneo === o.valor}
                          onClick={() => setSimultaneo(o.valor)}
                          className={`rounded border py-1.5 text-xs font-medium ${
                            simultaneo === o.valor
                              ? 'border-slate-800 bg-slate-800 text-white'
                              : 'border-slate-300 text-slate-600 hover:bg-slate-50'
                          }`}
                        >
                          {o.label}
                        </button>
                      ))}
                    </div>
                    <p className="mt-1 text-xs text-slate-400">
                      {simultaneo
                        ? 'Todos começam no horário escolhido, como cabelo e unhas juntos.'
                        : 'A cliente passa de um profissional para o próximo, na ordem dos serviços.'}
                    </p>
                  </div>
                )}
              </div>
            ) : (
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-500">
                  Profissional
                  {servicoIds.length > 0 && (
                    <span className="ml-1 font-normal text-slate-400">
                      (mostrando apenas quem atende {servicoIds.length > 1 ? 'todos estes serviços' : 'este serviço'} —{' '}
                      {profissionaisDoServico.length} de {totalProfissionais})
                    </span>
                  )}
                </label>
                <select
                  value={profissionalId ?? ''}
                  onChange={(e) => setProfissionalId(e.target.value ? Number(e.target.value) : null)}
                  disabled={servicoIds.length === 0}
                  className="w-full rounded border border-slate-300 px-3 py-2 text-sm focus:border-slate-500 focus:outline-none disabled:bg-slate-50"
                >
                  <option value="">{servicoIds.length > 0 ? 'Selecione...' : 'Selecione o serviço primeiro'}</option>
                  {profissionaisDoServico.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.nome}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>
        )}

        {/* Data e hora */}
        <div className="mt-4 rounded border border-slate-200 p-3">
          <SeletorDataHora
            servicoId={servicoIds}
            profissionalId={
              !todosEscolhidos ? null : variosProfissionais ? (profissionaisEscolhidos as number[]) : profissionaisEscolhidos[0]
            }
            simultaneo={emParalelo}
            dataSelecionada={dataHora}
            onSelecionar={setDataHora}
          />
        </div>

        {/* Sinal: a profissional leaves it to the recepção, who checks it. */}
        {!naPropriaAgenda && (
          <div className="mt-4">
            <label className="mb-1 block text-xs font-medium text-slate-500">Sinal / pagamento informado</label>
            <div className="grid grid-cols-4 gap-1.5">
              {(['sem_sinal', 'dinheiro', 'cartao', 'pix'] as FormaSinal[]).map((f) => (
                <button
                  type="button"
                  key={f}
                  onClick={() => setFormaSinal(f)}
                  className={`rounded border py-1.5 text-xs font-medium capitalize ${
                    formaSinal === f ? 'border-slate-800 bg-slate-800 text-white' : 'border-slate-300 text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  {f === 'sem_sinal' ? 'Sem sinal' : f}
                </button>
              ))}
            </div>
            {formaSinal !== 'sem_sinal' && (
              <input
                type="number"
                min="0"
                step="0.01"
                value={valorSinal}
                onChange={(e) => setValorSinal(e.target.value)}
                placeholder="Valor do sinal"
                className="mt-2 w-full rounded border border-slate-300 px-3 py-2 text-sm focus:border-slate-500 focus:outline-none"
              />
            )}
          </div>
        )}

        {erro && <p className="mt-4 text-sm text-red-600">{erro}</p>}

        <button
          type="submit"
          disabled={enviando}
          className="mt-6 w-full rounded bg-slate-800 py-2.5 text-sm font-medium text-white hover:bg-slate-700 disabled:opacity-50"
        >
          {enviando ? 'Salvando...' : 'Confirmar agendamento'}
        </button>
      </form>
    </div>
  );
}
