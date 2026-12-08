import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../services/api';
import { formatBRL, formatHora } from '../../utils/format';
import { mensagemDeErro } from '../../utils/erro';
import { Abas, Erro, btnCls, btnSecCls, dataBR, dataHoraBR, hojeISO, inicioMesISO, inputCls } from '../../components/erp/ui';

// Portal do profissional (mobile-first, instalável como PWA): agenda do dia
// com pausas e sala, lançamento dos produtos gastos, avisos com push e o
// extrato de comissões com a memória de cálculo de cada valor.

interface Atendimento { id: number; inicio: string; fim: string; status: string; pausaInicio: string | null; pausaFim: string | null; clienteId: number; cliente: string; atencaoEspecial: boolean; servico: string; recurso: string | null; comanda: { id: number; itemId: number | null; status: string } | null }
interface Notificacao { id: number; titulo: string; corpo: string; url: string | null; lida: boolean; criadoEm: string }
interface Extrato { comissoes: { id: number; descricao: string; cliente: string | null; criadoEm: string; status: string; valor: number; percentual: number; memoria: { baseBruta: number; descontoTaxa: number; descontoInsumos: number; baseCalculo: number } }[]; gorjetas: { id: number; valor: number; status: string; criadoEm: string }[]; totais: { comissoes: number; comissoesPendentes: number; gorjetas: number; gorjetasPendentes: number } }

const base64ParaUint8 = (b64: string) => {
  const p = '='.repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + p).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
};

export default function Portal() {
  const [aba, setAba] = useState<'agenda' | 'avisos' | 'extrato'>('agenda');
  const [erro, setErro] = useState<string | null>(null);
  const [naoLidas, setNaoLidas] = useState(0);
  return (
    <div className="mx-auto max-w-xl p-4">
      <h1 className="mb-3 text-xl font-semibold text-slate-800">Meu portal</h1>
      <AtivarPush onErro={setErro} />
      <Abas abas={[{ id: 'agenda', label: 'Hoje' }, { id: 'avisos', label: `Avisos${naoLidas ? ` (${naoLidas})` : ''}` }, { id: 'extrato', label: 'Extrato' }]} atual={aba} onChange={(a) => { setErro(null); setAba(a); }} />
      <Erro msg={erro} />
      {aba === 'agenda' && <Agenda onErro={setErro} />}
      <div className={aba === 'avisos' ? '' : 'hidden'}><Avisos onErro={setErro} onContagem={setNaoLidas} ativo={aba === 'avisos'} /></div>
      {aba === 'extrato' && <ExtratoView onErro={setErro} />}
    </div>
  );
}

function AtivarPush({ onErro }: { onErro: (m: string) => void }) {
  const suportado = typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  const [estado, setEstado] = useState<'desconhecido' | 'ativo' | 'negado' | 'off'>(() => (!suportado ? 'off' : Notification.permission === 'granted' ? 'ativo' : Notification.permission === 'denied' ? 'negado' : 'desconhecido'));
  if (!suportado || estado === 'ativo') return null;
  const ativar = async () => {
    try {
      const { data } = await api.get('/portal/push/chave');
      if (!data.chavePublica) { onErro('As notificações push ainda não foram configuradas no servidor (chaves VAPID).'); return; }
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') { setEstado('negado'); return; }
      const reg = (await navigator.serviceWorker.getRegistration()) ?? (await navigator.serviceWorker.register('/sw.js'));
      const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: base64ParaUint8(data.chavePublica) });
      await api.post('/portal/push/inscricoes', sub.toJSON());
      setEstado('ativo');
    } catch (e) { onErro(mensagemDeErro(e, 'Não foi possível ativar as notificações neste aparelho.')); }
  };
  return (
    <div className="mb-3 flex items-center justify-between gap-3 rounded-lg bg-slate-800 p-3 text-sm text-white">
      <span>{estado === 'negado' ? 'Notificações bloqueadas no navegador. Libere nas configurações do site.' : 'Receba aviso de novo agendamento, cancelamento e mudança na sua agenda.'}</span>
      {estado !== 'negado' && <button onClick={ativar} className="shrink-0 rounded bg-white px-3 py-1.5 text-xs font-medium text-slate-800">Ativar</button>}
    </div>
  );
}

function Agenda({ onErro }: { onErro: (m: string) => void }) {
  const [data, setData] = useState(hojeISO());
  const [lista, setLista] = useState<Atendimento[]>([]);
  const [produtos, setProdutos] = useState<{ id: number; nome: string; unidade: string; tipo: string }[]>([]);
  const [lancando, setLancando] = useState<{ itemId: number; linhas: { produtoId: string; quantidade: string }[] } | null>(null);
  const carregar = useCallback(() => { api.get('/portal/agenda', { params: { data } }).then((r) => setLista(r.data)).catch((e) => onErro(mensagemDeErro(e, 'Falha ao carregar a agenda.'))); }, [data, onErro]);
  useEffect(() => { carregar(); api.get('/estoque').then((r) => setProdutos(r.data.filter((p: { tipo: string }) => p.tipo !== 'revenda'))).catch(() => {}); }, [carregar]);
  const salvarProdutos = async () => {
    if (!lancando) return;
    try {
      await api.put(`/portal/itens/${lancando.itemId}/produtos`, { produtos: lancando.linhas.filter((l) => l.produtoId && l.quantidade).map((l) => ({ produtoId: Number(l.produtoId), quantidade: Number(l.quantidade.replace(',', '.')) })) });
      setLancando(null);
    } catch (e) { onErro(mensagemDeErro(e, 'Falha ao lançar produtos.')); }
  };
  return (
    <>
      <input type="date" value={data} onChange={(e) => setData(e.target.value)} className={`${inputCls} mb-3 w-full`} aria-label="Dia" />
      <ul className="space-y-2">
        {lista.map((a) => (
          <li key={a.id} className={`rounded-lg bg-white p-3 shadow-sm ${a.status === 'concluido' ? 'opacity-70' : ''}`}>
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="text-base font-semibold text-slate-800">{formatHora(a.inicio)}–{formatHora(a.fim)} · {a.cliente}</p>
                <p className="text-sm text-slate-600">{a.servico}{a.recurso ? ` · ${a.recurso}` : ''}</p>
                {a.pausaInicio && a.pausaFim && <p className="text-xs text-emerald-700">Livre durante a pausa: {formatHora(a.pausaInicio)}–{formatHora(a.pausaFim)}</p>}
                {a.atencaoEspecial && <p className="mt-1 inline-block rounded bg-red-50 px-1.5 text-xs text-red-700">atenção: veja o prontuário</p>}
              </div>
              <span className="text-xs text-slate-400">{a.status}</span>
            </div>
            <div className="mt-2 flex gap-2">
              <Link to={`/clientes/${a.clienteId}/prontuario`} className={`${btnSecCls} text-xs`}>Prontuário</Link>
              {a.comanda?.status === 'aberta' && a.comanda.itemId && (
                <button className={`${btnSecCls} text-xs`} onClick={() => setLancando({ itemId: a.comanda!.itemId!, linhas: [{ produtoId: '', quantidade: '' }] })}>Produtos usados</button>
              )}
            </div>
            {lancando && lancando.itemId === a.comanda?.itemId && (
              <div className="mt-3 space-y-2 border-t border-slate-100 pt-3">
                {lancando.linhas.map((l, i) => (
                  <div key={i} className="flex gap-2">
                    <select value={l.produtoId} onChange={(e) => setLancando({ ...lancando, linhas: lancando.linhas.map((x, j) => (j === i ? { ...x, produtoId: e.target.value } : x)) })} className={`${inputCls} flex-1`} aria-label="Produto">
                      <option value="">Produto...</option>{produtos.map((p) => <option key={p.id} value={p.id}>{p.nome} ({p.unidade})</option>)}
                    </select>
                    <input inputMode="decimal" value={l.quantidade} onChange={(e) => setLancando({ ...lancando, linhas: lancando.linhas.map((x, j) => (j === i ? { ...x, quantidade: e.target.value } : x)) })} placeholder="Qtd" className={`${inputCls} w-20`} aria-label="Quantidade" />
                  </div>
                ))}
                <div className="flex justify-between">
                  <button className="text-sm text-slate-600" onClick={() => setLancando({ ...lancando, linhas: [...lancando.linhas, { produtoId: '', quantidade: '' }] })}>+ produto</button>
                  <button className={btnCls} onClick={salvarProdutos}>Salvar</button>
                </div>
              </div>
            )}
          </li>
        ))}
        {lista.length === 0 && <p className="py-8 text-center text-sm text-slate-400">Nenhum atendimento neste dia.</p>}
      </ul>
    </>
  );
}

function Avisos({ onErro, onContagem, ativo }: { onErro: (m: string) => void; onContagem: (n: number) => void; ativo: boolean }) {
  const [lista, setLista] = useState<Notificacao[]>([]);
  useEffect(() => {
    api.get('/portal/notificacoes').then((r) => { setLista(r.data); onContagem(r.data.filter((n: Notificacao) => !n.lida).length); }).catch((e) => onErro(mensagemDeErro(e, 'Falha.')));
  }, [onErro, onContagem]);
  useEffect(() => {
    if (ativo && lista.some((n) => !n.lida)) api.put('/portal/notificacoes/lidas').then(() => onContagem(0)).catch(() => {});
  }, [ativo, lista, onContagem]);
  return (
    <ul className="space-y-2">
      {lista.map((n) => (
        <li key={n.id} className={`rounded-lg p-3 shadow-sm ${n.lida ? 'bg-white' : 'bg-sky-50'}`}>
          <p className="font-medium text-slate-800">{n.titulo}</p>
          <p className="text-sm text-slate-600">{n.corpo}</p>
          <p className="mt-1 text-xs text-slate-400">{dataHoraBR(n.criadoEm)}</p>
        </li>
      ))}
      {lista.length === 0 && <p className="py-8 text-center text-sm text-slate-400">Sem avisos.</p>}
    </ul>
  );
}

function ExtratoView({ onErro }: { onErro: (m: string) => void }) {
  const [de, setDe] = useState(inicioMesISO());
  const [ate, setAte] = useState(hojeISO());
  const [e, setE] = useState<Extrato | null>(null);
  const [aberto, setAberto] = useState<number | null>(null);
  useEffect(() => { api.get('/portal/extrato', { params: { de, ate } }).then((r) => setE(r.data)).catch((x) => onErro(mensagemDeErro(x, 'Falha.'))); }, [de, ate, onErro]);
  return (
    <>
      <div className="mb-3 flex gap-2">
        <input type="date" value={de} onChange={(x) => setDe(x.target.value)} className={`${inputCls} flex-1`} aria-label="De" />
        <input type="date" value={ate} onChange={(x) => setAte(x.target.value)} className={`${inputCls} flex-1`} aria-label="Até" />
      </div>
      {e && (
        <>
          <div className="mb-3 grid grid-cols-2 gap-2">
            <div className="rounded-lg bg-white p-3 shadow-sm"><p className="text-xs text-slate-500">Comissões</p><p className="text-lg font-semibold">{formatBRL(e.totais.comissoes)}</p><p className="text-xs text-amber-700">a receber {formatBRL(e.totais.comissoesPendentes)}</p></div>
            <div className="rounded-lg bg-white p-3 shadow-sm"><p className="text-xs text-slate-500">Gorjetas</p><p className="text-lg font-semibold">{formatBRL(e.totais.gorjetas)}</p><p className="text-xs text-amber-700">a receber {formatBRL(e.totais.gorjetasPendentes)}</p></div>
          </div>
          <ul className="space-y-2">
            {e.comissoes.map((c) => (
              <li key={c.id} className="rounded-lg bg-white p-3 shadow-sm" onClick={() => setAberto(aberto === c.id ? null : c.id)}>
                <div className="flex justify-between"><span className="text-sm">{c.descricao}{c.cliente ? ` · ${c.cliente}` : ''}</span><span className="font-semibold">{formatBRL(c.valor)}</span></div>
                <p className="text-xs text-slate-400">{dataBR(c.criadoEm)} · {c.status} · toque para ver o cálculo</p>
                {aberto === c.id && (
                  <table className="mt-2 w-full text-xs text-slate-600">
                    <tbody>
                      <tr><td>Valor do serviço</td><td className="text-right">{formatBRL(c.memoria.baseBruta)}</td></tr>
                      {c.memoria.descontoTaxa > 0 && <tr><td>(−) Taxa do cartão</td><td className="text-right">{formatBRL(c.memoria.descontoTaxa)}</td></tr>}
                      {c.memoria.descontoInsumos > 0 && <tr><td>(−) Insumos</td><td className="text-right">{formatBRL(c.memoria.descontoInsumos)}</td></tr>}
                      <tr className="font-medium"><td>Base de cálculo</td><td className="text-right">{formatBRL(c.memoria.baseCalculo)}</td></tr>
                      <tr className="font-medium"><td>× {c.percentual}%</td><td className="text-right">{formatBRL(c.valor)}</td></tr>
                    </tbody>
                  </table>
                )}
              </li>
            ))}
            {e.comissoes.length === 0 && <p className="py-6 text-center text-sm text-slate-400">Sem comissões no período.</p>}
          </ul>
        </>
      )}
    </>
  );
}
