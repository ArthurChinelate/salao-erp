import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../../services/api';
import { mensagemDeErro } from '../../utils/erro';
import { Card, Erro, Pagina, btnCls, btnSecCls, dataHoraBR, inputCls } from '../../components/erp/ui';
import AssinaturaCanvas from '../../components/erp/AssinaturaCanvas';

// Prontuário técnico da cliente: alergias em destaque, anamneses, fórmulas
// químicas, observações, termos assinados (com verificação de integridade)
// e fotos antes/depois. Profissional só abre de quem atende.

interface Registro { id: number; tipo: string; modelo: string | null; respostas: Record<string, unknown> | null; formula: { itens: { produto: string; quantidade: number; unidade: string }[]; oxidante: string | null; pausaMinutos: number | null; observacao: string | null } | null; texto: string | null; gravidade: string | null; autor: string | null; criadoEm: string; invalidado: boolean; motivoInvalidacao: string | null }
interface Pront { alergias: Registro[]; anamneses: Registro[]; formulas: Registro[]; observacoes: Registro[]; consentimentos: { id: number; termo: string; versao: number; nomeAssinante: string; hash: string; assinadoEm: string }[]; fotos: { id: number; momento: string; legenda: string | null; criadoEm: string }[] }
interface Modelo { id: number; nome: string; campos: { id: string; rotulo: string; tipo: string; obrigatorio?: boolean; opcoes?: string[] }[]; ativo: boolean }
type Painel = null | 'anamnese' | 'formula' | 'alergia' | 'observacao' | 'termo' | 'foto';

const reduzirImagem = (f: File, max = 1600): Promise<string> =>
  new Promise((ok, falha) => {
    const img = new Image();
    img.onload = () => {
      const k = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * k);
      c.height = Math.round(img.height * k);
      c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
      ok(c.toDataURL('image/jpeg', 0.82));
    };
    img.onerror = falha;
    img.src = URL.createObjectURL(f);
  });

function FotoAutenticada({ id, legenda }: { id: number; legenda: string }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let url: string | null = null;
    api.get(`/prontuario/fotos/${id}`, { responseType: 'blob' }).then((r) => { url = URL.createObjectURL(r.data); setSrc(url); }).catch(() => {});
    return () => { if (url) URL.revokeObjectURL(url); };
  }, [id]);
  return src ? <img src={src} alt={legenda} className="h-40 w-full rounded object-cover" /> : <div className="h-40 animate-pulse rounded bg-slate-100" />;
}

export default function Prontuario() {
  const { id } = useParams();
  const [p, setP] = useState<Pront | null>(null);
  const [cliente, setCliente] = useState<string>('');
  const [modelos, setModelos] = useState<Modelo[]>([]);
  const [termos, setTermos] = useState<{ id: number; titulo: string; texto: string; ativo: boolean }[]>([]);
  const [painel, setPainel] = useState<Painel>(null);
  const [erro, setErro] = useState<string | null>(null);

  const carregar = useCallback(() => {
    api.get(`/prontuario/clientes/${id}`).then((r) => setP(r.data)).catch((e) => setErro(mensagemDeErro(e, 'Não foi possível abrir o prontuário.')));
  }, [id]);
  useEffect(() => {
    carregar();
    api.get(`/clientes/${id}`).then((r) => setCliente(r.data.nome ?? r.data.cliente?.nome ?? '')).catch(() => {});
    api.get('/prontuario/modelos-anamnese').then((r) => setModelos(r.data.filter((m: Modelo) => m.ativo))).catch(() => {});
    api.get('/prontuario/termos').then((r) => setTermos(r.data.filter((t: { ativo: boolean }) => t.ativo))).catch(() => {});
  }, [carregar, id]);

  const registrar = async (body: Record<string, unknown>) => {
    try { await api.post(`/prontuario/clientes/${id}/registros`, body); setPainel(null); setErro(null); carregar(); } catch (e) { setErro(mensagemDeErro(e, 'Falha ao registrar.')); }
  };
  const invalidar = async (r: Registro) => {
    const motivo = window.prompt('Por que invalidar este registro? (fica no histórico)');
    if (!motivo) return;
    try { await api.post(`/prontuario/registros/${r.id}/invalidar`, { motivo }); carregar(); } catch (e) { setErro(mensagemDeErro(e, 'Falha.')); }
  };
  const verTermo = async (cid: number) => {
    const r = await api.get(`/prontuario/consentimentos/${cid}`);
    const w = window.open('', '_blank');
    if (!w) return;
    w.document.title = r.data.termo;
    const el = (tag: string, txt?: string) => { const e = w.document.createElement(tag); if (txt) e.textContent = txt; w.document.body.appendChild(e); return e; };
    el('h2', `${r.data.termo} (v${r.data.versao})`);
    el('p', r.data.texto);
    const img = el('img') as HTMLImageElement; img.src = r.data.assinaturaPng; img.style.maxWidth = '400px';
    el('p', `Assinado por ${r.data.nomeAssinante} em ${new Date(r.data.assinadoEm).toLocaleString('pt-BR')} · IP ${r.data.ip ?? '—'}`);
    el('p', `SHA-256: ${r.data.hash} · integridade ${r.data.integridadeOk ? 'OK' : 'VIOLADA'}`);
  };

  if (!p) return <Pagina titulo="Prontuário"><Erro msg={erro} /></Pagina>;

  const Lista = ({ itens, render }: { itens: Registro[]; render: (r: Registro) => React.ReactNode }) => (
    <ul className="divide-y divide-slate-100 text-sm">
      {itens.map((r) => (
        <li key={r.id} className={`py-2 ${r.invalidado ? 'opacity-50 line-through' : ''}`}>
          {render(r)}
          <div className="mt-0.5 flex justify-between text-xs text-slate-400">
            <span>{dataHoraBR(r.criadoEm)} · {r.autor ?? '—'}{r.invalidado ? ` · invalidado: ${r.motivoInvalidacao}` : ''}</span>
            {!r.invalidado && <button className="hover:underline" onClick={() => invalidar(r)}>invalidar</button>}
          </div>
        </li>
      ))}
      {itens.length === 0 && <li className="py-2 text-slate-400">Nenhum registro.</li>}
    </ul>
  );

  return (
    <Pagina titulo={`Prontuário${cliente ? ` · ${cliente}` : ''}`} acoes={<Link to="/crm" className="text-sm text-slate-500 hover:underline">voltar</Link>}>
      <Erro msg={erro} />
      {p.alergias.length > 0 && (
        <div className="mb-4 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">
          <strong>Alergias:</strong> {p.alergias.map((a) => `${a.texto} (${a.gravidade})`).join(' · ')}
        </div>
      )}
      <div className="mb-4 flex flex-wrap gap-2">
        {([['anamnese', 'Anamnese'], ['formula', 'Fórmula química'], ['alergia', 'Alergia'], ['observacao', 'Observação'], ['termo', 'Assinar termo'], ['foto', 'Foto antes/depois']] as [Painel, string][]).map(([k, l]) => (
          <button key={k} className={painel === k ? btnCls : btnSecCls} onClick={() => setPainel(painel === k ? null : k)}>+ {l}</button>
        ))}
      </div>
      {painel === 'anamnese' && <NovaAnamnese modelos={modelos} onSalvar={registrar} />}
      {painel === 'formula' && <NovaFormula onSalvar={registrar} />}
      {(painel === 'alergia' || painel === 'observacao') && <NovoTexto tipo={painel} onSalvar={registrar} />}
      {painel === 'termo' && <NovoTermo termos={termos} clienteId={Number(id)} onFeito={() => { setPainel(null); carregar(); }} onErro={setErro} />}
      {painel === 'foto' && <NovaFoto clienteId={Number(id)} onFeito={() => { setPainel(null); carregar(); }} onErro={setErro} />}

      <div className="grid gap-4 lg:grid-cols-2">
        <Card titulo="Fórmulas químicas">
          <Lista itens={p.formulas} render={(r) => (
            <div>
              {r.formula?.itens.map((i) => `${i.produto} ${i.quantidade}${i.unidade}`).join(' + ')}
              {r.formula?.oxidante ? ` · oxidante ${r.formula.oxidante}` : ''}{r.formula?.pausaMinutos ? ` · pausa ${r.formula.pausaMinutos} min` : ''}
              {r.formula?.observacao && <p className="text-xs text-slate-500">{r.formula.observacao}</p>}
            </div>
          )} />
        </Card>
        <Card titulo="Anamneses">
          <Lista itens={p.anamneses} render={(r) => (
            <div><span className="font-medium">{r.modelo}</span>
              <ul className="text-xs text-slate-600">{Object.entries(r.respostas ?? {}).map(([k, v]) => <li key={k}>{k.replace(/_/g, ' ')}: {typeof v === 'boolean' ? (v ? 'sim' : 'não') : String(v)}</li>)}</ul>
            </div>
          )} />
        </Card>
        <Card titulo="Observações">
          <Lista itens={p.observacoes} render={(r) => <p>{r.texto}</p>} />
        </Card>
        <Card titulo="Termos assinados">
          <ul className="divide-y divide-slate-100 text-sm">
            {p.consentimentos.map((c) => (
              <li key={c.id} className="flex items-center justify-between py-2">
                <span>{c.termo} v{c.versao} · {c.nomeAssinante}<span className="block text-xs text-slate-400">{dataHoraBR(c.assinadoEm)} · {c.hash.slice(0, 16)}…</span></span>
                <button className="text-xs text-slate-600 hover:underline" onClick={() => verTermo(c.id)}>ver</button>
              </li>
            ))}
            {p.consentimentos.length === 0 && <li className="py-2 text-slate-400">Nenhum termo assinado.</li>}
          </ul>
        </Card>
      </div>
      <Card titulo="Fotos antes/depois">
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          {p.fotos.map((f) => (
            <figure key={f.id}>
              <FotoAutenticada id={f.id} legenda={f.legenda ?? f.momento} />
              <figcaption className="mt-1 text-xs text-slate-500">{f.momento} · {dataHoraBR(f.criadoEm)}{f.legenda ? ` · ${f.legenda}` : ''}</figcaption>
            </figure>
          ))}
        </div>
        {p.fotos.length === 0 && <p className="text-sm text-slate-400">Nenhuma foto.</p>}
      </Card>
    </Pagina>
  );
}

function NovaAnamnese({ modelos, onSalvar }: { modelos: Modelo[]; onSalvar: (b: Record<string, unknown>) => void }) {
  const [modeloId, setModeloId] = useState<number | ''>(modelos[0]?.id ?? '');
  const [resp, setResp] = useState<Record<string, unknown>>({});
  const m = modelos.find((x) => x.id === modeloId);
  if (modelos.length === 0) return <Card><p className="text-sm text-slate-500">Nenhum modelo de anamnese ainda. O gestor cria em CRM → Modelos de anamnese.</p></Card>;
  return (
    <Card titulo="Nova anamnese" acoes={<button className={btnCls} onClick={() => onSalvar({ tipo: 'anamnese', modeloId, respostas: resp })}>Salvar</button>}>
      <select value={modeloId} onChange={(e) => { setModeloId(Number(e.target.value)); setResp({}); }} className={`${inputCls} mb-3`} aria-label="Modelo">{modelos.map((x) => <option key={x.id} value={x.id}>{x.nome}</option>)}</select>
      <div className="grid gap-3 md:grid-cols-2">
        {m?.campos.map((c) => (
          <label key={c.id} className="flex flex-col gap-1 text-sm">{c.rotulo}{c.obrigatorio ? ' *' : ''}
            {c.tipo === 'sim_nao' ? (
              <div className="flex gap-3 text-sm">
                <label><input type="radio" name={c.id} checked={resp[c.id] === true} onChange={() => setResp({ ...resp, [c.id]: true })} /> Sim</label>
                <label><input type="radio" name={c.id} checked={resp[c.id] === false} onChange={() => setResp({ ...resp, [c.id]: false })} /> Não</label>
              </div>
            ) : c.tipo === 'escolha' ? (
              <select value={String(resp[c.id] ?? '')} onChange={(e) => setResp({ ...resp, [c.id]: e.target.value })} className={inputCls}><option value="">—</option>{c.opcoes?.map((o) => <option key={o}>{o}</option>)}</select>
            ) : (
              <input type={c.tipo === 'numero' ? 'number' : 'text'} value={String(resp[c.id] ?? '')} onChange={(e) => setResp({ ...resp, [c.id]: e.target.value })} className={inputCls} />
            )}
          </label>
        ))}
      </div>
    </Card>
  );
}

function NovaFormula({ onSalvar }: { onSalvar: (b: Record<string, unknown>) => void }) {
  const [itens, setItens] = useState([{ produto: '', quantidade: '', unidade: 'g' }]);
  const [oxidante, setOxidante] = useState('');
  const [pausa, setPausa] = useState('');
  const [obs, setObs] = useState('');
  return (
    <Card titulo="Nova fórmula" acoes={<button className={btnCls} onClick={() => onSalvar({ tipo: 'formula', formula: { itens: itens.filter((i) => i.produto).map((i) => ({ ...i, quantidade: Number(i.quantidade.replace(',', '.')) })), oxidante: oxidante || null, pausaMinutos: pausa ? Number(pausa) : null, observacao: obs || null } })}>Salvar</button>}>
      {itens.map((i, k) => (
        <div key={k} className="mb-2 flex gap-2">
          <input placeholder="Produto/cor (ex.: 7.1 Igora)" value={i.produto} onChange={(e) => setItens(itens.map((x, j) => (j === k ? { ...x, produto: e.target.value } : x)))} className={`${inputCls} flex-1`} aria-label="Produto" />
          <input placeholder="Qtd" value={i.quantidade} onChange={(e) => setItens(itens.map((x, j) => (j === k ? { ...x, quantidade: e.target.value } : x)))} className={`${inputCls} w-20`} aria-label="Quantidade" />
          <select value={i.unidade} onChange={(e) => setItens(itens.map((x, j) => (j === k ? { ...x, unidade: e.target.value } : x)))} className={inputCls} aria-label="Unidade"><option>g</option><option>ml</option><option>un</option></select>
        </div>
      ))}
      <button className="mb-3 text-sm text-slate-600 hover:underline" onClick={() => setItens([...itens, { produto: '', quantidade: '', unidade: 'g' }])}>+ componente</button>
      <div className="flex flex-wrap gap-2">
        <input placeholder="Oxidante (ex.: 20 vol 1:1,5)" value={oxidante} onChange={(e) => setOxidante(e.target.value)} className={inputCls} aria-label="Oxidante" />
        <input placeholder="Pausa (min)" value={pausa} onChange={(e) => setPausa(e.target.value)} className={`${inputCls} w-28`} aria-label="Pausa" />
        <input placeholder="Observação" value={obs} onChange={(e) => setObs(e.target.value)} className={`${inputCls} flex-1`} aria-label="Observação" />
      </div>
    </Card>
  );
}

function NovoTexto({ tipo, onSalvar }: { tipo: 'alergia' | 'observacao'; onSalvar: (b: Record<string, unknown>) => void }) {
  const [texto, setTexto] = useState('');
  const [gravidade, setGravidade] = useState('moderada');
  return (
    <Card titulo={tipo === 'alergia' ? 'Nova alergia' : 'Nova observação'} acoes={<button className={btnCls} disabled={!texto.trim()} onClick={() => onSalvar({ tipo, texto, ...(tipo === 'alergia' ? { gravidade } : {}) })}>Salvar</button>}>
      <div className="flex gap-2">
        <input value={texto} onChange={(e) => setTexto(e.target.value)} placeholder={tipo === 'alergia' ? 'Ex.: PPD (parafenilenodiamina)' : 'Observação técnica'} className={`${inputCls} flex-1`} aria-label="Descrição" />
        {tipo === 'alergia' && <select value={gravidade} onChange={(e) => setGravidade(e.target.value)} className={inputCls} aria-label="Gravidade"><option value="leve">Leve</option><option value="moderada">Moderada</option><option value="grave">Grave</option></select>}
      </div>
    </Card>
  );
}

function NovoTermo({ termos, clienteId, onFeito, onErro }: { termos: { id: number; titulo: string; texto: string }[]; clienteId: number; onFeito: () => void; onErro: (m: string) => void }) {
  const [termoId, setTermoId] = useState<number | ''>(termos[0]?.id ?? '');
  const [nome, setNome] = useState('');
  const [png, setPng] = useState<string | null>(null);
  const t = termos.find((x) => x.id === termoId);
  if (termos.length === 0) return <Card><p className="text-sm text-slate-500">Nenhum termo cadastrado. O gestor cria em CRM → Termos de consentimento.</p></Card>;
  const assinar = async () => {
    try { await api.post(`/prontuario/clientes/${clienteId}/consentimentos`, { termoId, assinaturaPng: png, nomeAssinante: nome }); onFeito(); } catch (e) { onErro(mensagemDeErro(e, 'Falha ao registrar a assinatura.')); }
  };
  return (
    <Card titulo="Assinatura do termo" acoes={<button className={btnCls} disabled={!png || !nome.trim()} onClick={assinar}>Registrar assinatura</button>}>
      <select value={termoId} onChange={(e) => setTermoId(Number(e.target.value))} className={`${inputCls} mb-2`} aria-label="Termo">{termos.map((x) => <option key={x.id} value={x.id}>{x.titulo}</option>)}</select>
      <p className="mb-3 whitespace-pre-wrap rounded bg-slate-50 p-3 text-sm text-slate-700">{t?.texto}</p>
      <input value={nome} onChange={(e) => setNome(e.target.value)} placeholder="Nome completo de quem assina" className={`${inputCls} mb-2 w-full`} aria-label="Nome de quem assina" />
      <AssinaturaCanvas onChange={setPng} />
    </Card>
  );
}

function NovaFoto({ clienteId, onFeito, onErro }: { clienteId: number; onFeito: () => void; onErro: (m: string) => void }) {
  const [momento, setMomento] = useState('antes');
  const [legenda, setLegenda] = useState('');
  const enviar = async (f: File) => {
    try {
      const imagem = await reduzirImagem(f);
      await api.post(`/prontuario/clientes/${clienteId}/fotos`, { imagem, momento, legenda: legenda || null });
      onFeito();
    } catch (e) { onErro(mensagemDeErro(e, 'Falha ao enviar a foto.')); }
  };
  return (
    <Card titulo="Nova foto">
      <div className="flex flex-wrap items-center gap-2">
        <select value={momento} onChange={(e) => setMomento(e.target.value)} className={inputCls} aria-label="Momento"><option value="antes">Antes</option><option value="depois">Depois</option><option value="outro">Outro</option></select>
        <input value={legenda} onChange={(e) => setLegenda(e.target.value)} placeholder="Legenda (opcional)" className={`${inputCls} flex-1`} aria-label="Legenda" />
        <input type="file" accept="image/*" capture="environment" onChange={(e) => e.target.files?.[0] && enviar(e.target.files[0])} aria-label="Foto" className="text-sm" />
      </div>
    </Card>
  );
}
