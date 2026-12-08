import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../services/api';
import { useAuth } from '../../contexts/AuthContext';
import { mensagemDeErro } from '../../utils/erro';
import { Abas, Card, Erro, Kpi, Pagina, Tabela, btnCls, btnSecCls, dataHoraBR, inputCls } from '../../components/erp/ui';

type Aba = 'regua' | 'nps' | 'prontuario' | 'anamnese' | 'termos';

interface Config { lembreteAtivo: boolean; lembreteHoras: number; npsAtivo: boolean; npsHorasApos: number; retornoAtivo: boolean; retornoAntecedenciaDias: number; whatsappConfigurado: boolean }
interface Envio { id: number; tipo: string; status: string; cliente: string; telefone: string; texto: string; agendarPara: string; enviadoEm: string | null; resposta: string | null; erro: string | null; waMe: string }
interface Campo { id: string; rotulo: string; tipo: 'texto' | 'sim_nao' | 'numero' | 'escolha'; obrigatorio?: boolean; opcoes?: string[] }

export default function Crm() {
  const [aba, setAba] = useState<Aba>('regua');
  const [erro, setErro] = useState<string | null>(null);
  return (
    <Pagina titulo="CRM e relacionamento" subtitulo="Régua de WhatsApp, satisfação (NPS), prontuário e documentos de consentimento.">
      <Abas
        abas={[
          { id: 'regua', label: 'Régua de mensagens' },
          { id: 'nps', label: 'NPS' },
          { id: 'prontuario', label: 'Prontuários' },
          { id: 'anamnese', label: 'Modelos de anamnese' },
          { id: 'termos', label: 'Termos de consentimento' },
        ]}
        atual={aba}
        onChange={(a) => { setErro(null); setAba(a); }}
      />
      <Erro msg={erro} />
      {aba === 'regua' && <Regua onErro={setErro} />}
      {aba === 'nps' && <Nps onErro={setErro} />}
      {aba === 'prontuario' && <BuscaProntuario />}
      {aba === 'anamnese' && <Modelos onErro={setErro} />}
      {aba === 'termos' && <Termos onErro={setErro} />}
    </Pagina>
  );
}

function Regua({ onErro }: { onErro: (m: string) => void }) {
  const { usuario } = useAuth();
  const [cfg, setCfg] = useState<Config | null>(null);
  const [envios, setEnvios] = useState<Envio[]>([]);
  const [filtro, setFiltro] = useState('');
  const carregar = useCallback(() => {
    api.get('/crm/regua/config').then((r) => setCfg(r.data)).catch((e) => onErro(mensagemDeErro(e, 'Falha.')));
    api.get('/crm/regua/envios', { params: { status: filtro || undefined } }).then((r) => setEnvios(r.data)).catch(() => {});
  }, [filtro, onErro]);
  useEffect(carregar, [carregar]);
  if (!cfg) return null;
  const salvar = async () => {
    try { const r = await api.put('/crm/regua/config', cfg); setCfg(r.data); } catch (e) { onErro(mensagemDeErro(e, 'Falha ao salvar.')); }
  };
  const processar = async () => {
    try { const r = await api.post('/crm/regua/processar'); window.alert(`${r.data.criados} nova(s) mensagem(ns), ${r.data.enviados} enviada(s).`); carregar(); } catch (e) { onErro(mensagemDeErro(e, 'Falha.')); }
  };
  const enviadoManual = async (id: number) => { await api.post(`/crm/regua/envios/${id}/enviado`); carregar(); };
  const gestor = usuario?.papel === 'gestor';
  return (
    <>
      <Card titulo="Configuração" acoes={<div className="flex gap-2"><button className={btnSecCls} onClick={processar}>Rodar agora</button>{gestor && <button className={btnCls} onClick={salvar}>Salvar</button>}</div>}>
        {!cfg.whatsappConfigurado && (
          <p className="mb-3 rounded bg-amber-50 px-3 py-2 text-sm text-amber-800">
            O WhatsApp oficial desta unidade não está configurado (Configurações → WhatsApp). As mensagens ficam prontas aqui como “sem canal” para a recepção enviar pelo próprio WhatsApp em um clique.
          </p>
        )}
        <div className="grid gap-3 text-sm md:grid-cols-3">
          <label className="flex items-center gap-2"><input type="checkbox" disabled={!gestor} checked={cfg.lembreteAtivo} onChange={(e) => setCfg({ ...cfg, lembreteAtivo: e.target.checked })} />Lembrete
            <input type="number" disabled={!gestor} value={cfg.lembreteHoras} onChange={(e) => setCfg({ ...cfg, lembreteHoras: Number(e.target.value) })} className={`${inputCls} w-16`} aria-label="Horas antes" />h antes, com confirmação em um clique</label>
          <label className="flex items-center gap-2"><input type="checkbox" disabled={!gestor} checked={cfg.npsAtivo} onChange={(e) => setCfg({ ...cfg, npsAtivo: e.target.checked })} />Pesquisa NPS
            <input type="number" disabled={!gestor} value={cfg.npsHorasApos} onChange={(e) => setCfg({ ...cfg, npsHorasApos: Number(e.target.value) })} className={`${inputCls} w-16`} aria-label="Horas depois" />h depois</label>
          <label className="flex items-center gap-2"><input type="checkbox" disabled={!gestor} checked={cfg.retornoAtivo} onChange={(e) => setCfg({ ...cfg, retornoAtivo: e.target.checked })} />Alerta de retorno
            <input type="number" disabled={!gestor} value={cfg.retornoAntecedenciaDias} onChange={(e) => setCfg({ ...cfg, retornoAntecedenciaDias: Number(e.target.value) })} className={`${inputCls} w-16`} aria-label="Dias de antecedência" />dias antes do ciclo</label>
        </div>
      </Card>
      <Card titulo="Mensagens" acoes={
        <select value={filtro} onChange={(e) => setFiltro(e.target.value)} className={inputCls} aria-label="Situação">
          <option value="">Todas</option><option value="pendente">Pendentes</option><option value="sem_canal">Sem canal (enviar à mão)</option><option value="enviado">Enviadas</option><option value="falhou">Com falha</option>
        </select>
      }>
        <Tabela colunas={['Quando', 'Tipo', 'Cliente', 'Mensagem', 'Situação', '']} vazio={envios.length === 0}>
          {envios.map((e) => (
            <tr key={e.id}>
              <td className="whitespace-nowrap px-2 py-1.5">{dataHoraBR(e.agendarPara)}</td>
              <td className="px-2 py-1.5">{e.tipo}</td>
              <td className="px-2 py-1.5">{e.cliente}</td>
              <td className="max-w-md px-2 py-1.5 text-xs text-slate-500">{e.texto}</td>
              <td className="px-2 py-1.5">{e.status}{e.resposta ? <span className="ml-1 text-emerald-700">· {e.resposta}</span> : null}</td>
              <td className="whitespace-nowrap px-2 py-1.5 text-right">
                {(e.status === 'sem_canal' || e.status === 'falhou') && (
                  <>
                    <a href={e.waMe} target="_blank" rel="noreferrer" className="mr-2 text-xs text-emerald-700 hover:underline">abrir WhatsApp</a>
                    <button className="text-xs text-slate-600 hover:underline" onClick={() => enviadoManual(e.id)}>marcar enviado</button>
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

function Nps({ onErro }: { onErro: (m: string) => void }) {
  const [d, setD] = useState<{ respostas: number; nps: number | null; promotores: number; neutros: number; detratores: number; porProfissional: { profissionalId: number; profissional: string; respostas: number; nps: number | null }[]; comentarios: { cliente: string; nota: number; comentario: string; em: string; profissional: string | null }[] } | null>(null);
  useEffect(() => { api.get('/crm/regua/nps').then((r) => setD(r.data)).catch((e) => onErro(mensagemDeErro(e, 'Falha.'))); }, [onErro]);
  if (!d) return null;
  return (
    <>
      <div className="mb-4 grid gap-3 sm:grid-cols-4">
        <Kpi rotulo="NPS (90 dias)" valor={d.nps === null ? '—' : String(d.nps)} tom={d.nps !== null && d.nps >= 50 ? 'bom' : d.nps !== null && d.nps < 0 ? 'ruim' : undefined} />
        <Kpi rotulo="Promotores (9–10)" valor={String(d.promotores)} tom="bom" />
        <Kpi rotulo="Neutros (7–8)" valor={String(d.neutros)} />
        <Kpi rotulo="Detratores (0–6)" valor={String(d.detratores)} tom="ruim" />
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        <Card titulo="Por profissional">
          <Tabela colunas={['Profissional', 'Respostas', 'NPS']} vazio={d.porProfissional.length === 0}>
            {d.porProfissional.map((p) => <tr key={p.profissionalId}><td className="px-2 py-1.5">{p.profissional}</td><td className="px-2 py-1.5">{p.respostas}</td><td className="px-2 py-1.5 font-medium">{p.nps ?? '—'}</td></tr>)}
          </Tabela>
        </Card>
        <Card titulo="Comentários">
          <ul className="space-y-2 text-sm">
            {d.comentarios.map((c, i) => <li key={i} className="border-b border-slate-100 pb-2"><span className="font-medium">{c.nota}</span> · {c.cliente}{c.profissional ? ` (com ${c.profissional})` : ''}<p className="text-slate-600">{c.comentario}</p></li>)}
            {d.comentarios.length === 0 && <p className="text-slate-400">Sem comentários ainda.</p>}
          </ul>
        </Card>
      </div>
    </>
  );
}

function BuscaProntuario() {
  const [clientes, setClientes] = useState<{ id: number; nome: string; telefone: string; atencao_especial: boolean }[]>([]);
  const [busca, setBusca] = useState('');
  useEffect(() => { api.get('/clientes').then((r) => setClientes(r.data)).catch(() => {}); }, []);
  const lista = clientes.filter((c) => !busca || c.nome.toLowerCase().includes(busca.toLowerCase()) || c.telefone.includes(busca)).slice(0, 50);
  return (
    <Card titulo="Abrir prontuário">
      <input placeholder="Buscar cliente por nome ou telefone" value={busca} onChange={(e) => setBusca(e.target.value)} className={`${inputCls} mb-3 w-full`} aria-label="Buscar cliente" />
      <ul className="divide-y divide-slate-100 text-sm">
        {lista.map((c) => (
          <li key={c.id} className="flex items-center justify-between py-2">
            <span>{c.nome}{c.atencao_especial && <span className="ml-2 rounded bg-red-50 px-1.5 text-xs text-red-700">atenção</span>}</span>
            <Link to={`/clientes/${c.id}/prontuario`} className="text-xs text-slate-600 hover:underline">abrir prontuário</Link>
          </li>
        ))}
      </ul>
    </Card>
  );
}

function Modelos({ onErro }: { onErro: (m: string) => void }) {
  const { usuario } = useAuth();
  const [modelos, setModelos] = useState<{ id: number; nome: string; campos: Campo[]; ativo: boolean }[]>([]);
  const [edit, setEdit] = useState<{ id?: number; nome: string; campos: Campo[] } | null>(null);
  const carregar = useCallback(() => { api.get('/prontuario/modelos-anamnese').then((r) => setModelos(r.data)).catch((e) => onErro(mensagemDeErro(e, 'Falha.'))); }, [onErro]);
  useEffect(carregar, [carregar]);
  const salvar = async () => {
    if (!edit) return;
    const campos = edit.campos.map((c, i) => ({ ...c, id: c.id || `campo_${i + 1}`, opcoes: c.tipo === 'escolha' ? (c.opcoes ?? []).filter(Boolean) : undefined }));
    try {
      if (edit.id) await api.put(`/prontuario/modelos-anamnese/${edit.id}`, { nome: edit.nome, campos });
      else await api.post('/prontuario/modelos-anamnese', { nome: edit.nome, campos });
      setEdit(null);
      carregar();
    } catch (e) { onErro(mensagemDeErro(e, 'Falha ao salvar.')); }
  };
  const mudar = (i: number, c: Partial<Campo>) => edit && setEdit({ ...edit, campos: edit.campos.map((x, j) => (j === i ? { ...x, ...c } : x)) });
  return (
    <>
      {edit ? (
        <Card titulo={edit.id ? 'Editar modelo' : 'Novo modelo'} acoes={<div className="flex gap-2"><button className={btnSecCls} onClick={() => setEdit(null)}>Cancelar</button><button className={btnCls} onClick={salvar}>Salvar</button></div>}>
          <input value={edit.nome} onChange={(e) => setEdit({ ...edit, nome: e.target.value })} placeholder="Nome do modelo" className={`${inputCls} mb-3 w-full`} aria-label="Nome do modelo" />
          {edit.campos.map((c, i) => (
            <div key={i} className="mb-2 flex flex-wrap items-center gap-2 text-sm">
              <input value={c.rotulo} onChange={(e) => mudar(i, { rotulo: e.target.value, id: c.id || e.target.value.toLowerCase().normalize('NFD').replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 40) })} placeholder="Pergunta" className={`${inputCls} flex-1`} aria-label="Pergunta" />
              <select value={c.tipo} onChange={(e) => mudar(i, { tipo: e.target.value as Campo['tipo'] })} className={inputCls} aria-label="Tipo de resposta">
                <option value="sim_nao">Sim/Não</option><option value="texto">Texto</option><option value="numero">Número</option><option value="escolha">Escolha</option>
              </select>
              {c.tipo === 'escolha' && <input value={(c.opcoes ?? []).join(';')} onChange={(e) => mudar(i, { opcoes: e.target.value.split(';') })} placeholder="opção 1;opção 2" className={`${inputCls} w-48`} aria-label="Opções" />}
              <label className="flex items-center gap-1 text-xs"><input type="checkbox" checked={!!c.obrigatorio} onChange={(e) => mudar(i, { obrigatorio: e.target.checked })} />obrigatória</label>
              <button className="text-xs text-red-600" onClick={() => setEdit({ ...edit, campos: edit.campos.filter((_, j) => j !== i) })}>remover</button>
            </div>
          ))}
          <button className="text-sm text-slate-600 hover:underline" onClick={() => setEdit({ ...edit, campos: [...edit.campos, { id: '', rotulo: '', tipo: 'sim_nao' }] })}>+ pergunta</button>
        </Card>
      ) : usuario?.papel === 'gestor' && (
        <button className={`${btnCls} mb-4`} onClick={() => setEdit({ nome: '', campos: [{ id: 'gestante', rotulo: 'Está gestante ou amamentando?', tipo: 'sim_nao', obrigatorio: true }, { id: 'alergias', rotulo: 'Tem alguma alergia conhecida?', tipo: 'texto' }] })}>Novo modelo</button>
      )}
      <Card titulo="Modelos">
        <Tabela colunas={['Modelo', 'Perguntas', '']} vazio={modelos.length === 0}>
          {modelos.map((m) => <tr key={m.id}><td className="px-2 py-1.5">{m.nome}</td><td className="px-2 py-1.5 text-xs text-slate-500">{m.campos.map((c) => c.rotulo).join(' · ')}</td><td className="px-2 py-1.5 text-right">{usuario?.papel === 'gestor' && <button className="text-xs text-slate-600 hover:underline" onClick={() => setEdit({ id: m.id, nome: m.nome, campos: m.campos })}>editar</button>}</td></tr>)}
        </Tabela>
      </Card>
    </>
  );
}

function Termos({ onErro }: { onErro: (m: string) => void }) {
  const { usuario } = useAuth();
  const [termos, setTermos] = useState<{ id: number; titulo: string; texto: string; versao: number; ativo: boolean }[]>([]);
  const [edit, setEdit] = useState<{ id?: number; titulo: string; texto: string } | null>(null);
  const carregar = useCallback(() => { api.get('/prontuario/termos').then((r) => setTermos(r.data)).catch((e) => onErro(mensagemDeErro(e, 'Falha.'))); }, [onErro]);
  useEffect(carregar, [carregar]);
  const salvar = async () => {
    if (!edit) return;
    try {
      if (edit.id) await api.put(`/prontuario/termos/${edit.id}`, edit); else await api.post('/prontuario/termos', edit);
      setEdit(null);
      carregar();
    } catch (e) { onErro(mensagemDeErro(e, 'Falha ao salvar.')); }
  };
  return (
    <>
      {edit ? (
        <Card titulo={edit.id ? 'Editar termo (gera nova versão)' : 'Novo termo'} acoes={<div className="flex gap-2"><button className={btnSecCls} onClick={() => setEdit(null)}>Cancelar</button><button className={btnCls} onClick={salvar}>Salvar</button></div>}>
          <input value={edit.titulo} onChange={(e) => setEdit({ ...edit, titulo: e.target.value })} placeholder="Título" className={`${inputCls} mb-2 w-full`} aria-label="Título" />
          <textarea value={edit.texto} onChange={(e) => setEdit({ ...edit, texto: e.target.value })} rows={10} className={`${inputCls} w-full`} aria-label="Texto do termo" />
        </Card>
      ) : usuario?.papel === 'gestor' && (
        <button className={`${btnCls} mb-4`} onClick={() => setEdit({ titulo: 'Termo de consentimento para procedimento químico', texto: 'Declaro que fui informada sobre o procedimento, seus riscos (irritação, alergia, quebra dos fios), a necessidade de teste de mecha e de toque, e os cuidados pós-procedimento. Informei corretamente meu histórico de químicas e alergias e autorizo a realização do serviço.' })}>Novo termo</button>
      )}
      <Card titulo="Termos">
        <Tabela colunas={['Termo', 'Versão', '']} vazio={termos.length === 0}>
          {termos.map((t) => <tr key={t.id}><td className="px-2 py-1.5">{t.titulo}</td><td className="px-2 py-1.5">v{t.versao}</td><td className="px-2 py-1.5 text-right">{usuario?.papel === 'gestor' && <button className="text-xs text-slate-600 hover:underline" onClick={() => setEdit({ id: t.id, titulo: t.titulo, texto: t.texto })}>editar</button>}</td></tr>)}
        </Tabela>
      </Card>
    </>
  );
}
