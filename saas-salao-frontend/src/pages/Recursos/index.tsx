import { useCallback, useEffect, useState } from 'react';
import { api } from '../../services/api';
import { mensagemDeErro } from '../../utils/erro';
import { Card, Erro, Pagina, Tabela, btnCls, inputCls } from '../../components/erp/ui';

// Recursos físicos (salas, lavatórios, cadeiras, macas) e a operação de cada
// serviço: que tipo de recurso ele ocupa e o tempo de pausa (ex.: química
// agindo) em que o profissional fica livre para outro atendimento.

const TIPOS = [
  { v: 'sala', l: 'Sala' },
  { v: 'lavatorio', l: 'Lavatório' },
  { v: 'cadeira', l: 'Cadeira' },
  { v: 'maca', l: 'Maca' },
  { v: 'outro', l: 'Outro' },
];

interface Recurso { id: number; nome: string; tipo: string; ativo: boolean }
interface Servico { id: number; nome_mostra: string; duracao_minutos: number; recurso_tipo: string | null; pausa_inicio_minutos: number | null; pausa_duracao_minutos: number | null; tipo: string }

export default function Recursos() {
  const [recursos, setRecursos] = useState<Recurso[]>([]);
  const [servicos, setServicos] = useState<Servico[]>([]);
  const [novo, setNovo] = useState({ nome: '', tipo: 'sala' });
  const [erro, setErro] = useState<string | null>(null);
  const [salvando, setSalvando] = useState<number | null>(null);

  const carregar = useCallback(() => {
    api.get('/recursos').then((r) => setRecursos(r.data)).catch((e) => setErro(mensagemDeErro(e, 'Falha.')));
    api.get('/servicos').then((r) => setServicos(r.data.filter((s: Servico) => s.tipo === 'servico'))).catch(() => {});
  }, []);
  useEffect(carregar, [carregar]);

  const criar = async () => {
    try { await api.post('/recursos', novo); setNovo({ ...novo, nome: '' }); carregar(); } catch (e) { setErro(mensagemDeErro(e, 'Falha ao criar.')); }
  };
  const alternar = async (r: Recurso) => {
    try { await api.put(`/recursos/${r.id}`, { ativo: !r.ativo }); carregar(); } catch (e) { setErro(mensagemDeErro(e, 'Falha.')); }
  };
  const salvarServico = async (s: Servico) => {
    setSalvando(s.id);
    try {
      await api.put(`/servicos/${s.id}/operacao`, {
        recursoTipo: s.recurso_tipo || null,
        pausaInicioMinutos: s.pausa_inicio_minutos ?? null,
        pausaDuracaoMinutos: s.pausa_duracao_minutos ?? null,
      });
      setErro(null);
    } catch (e) { setErro(mensagemDeErro(e, 'Falha ao salvar o serviço.')); } finally { setSalvando(null); }
  };
  const mudar = (id: number, c: Partial<Servico>) => setServicos((l) => l.map((s) => (s.id === id ? { ...s, ...c } : s)));
  const numOuNull = (v: string) => (v === '' ? null : Number(v));

  return (
    <Pagina titulo="Recursos e salas" subtitulo="A agenda só encaixa um serviço quando há um recurso livre do tipo que ele usa, e libera o profissional durante a pausa.">
      <Erro msg={erro} />
      <Card titulo="Recursos físicos">
        <div className="mb-3 flex flex-wrap gap-2">
          <input placeholder="Nome (ex.: Lavatório 1)" value={novo.nome} onChange={(e) => setNovo({ ...novo, nome: e.target.value })} className={`${inputCls} flex-1`} aria-label="Nome do recurso" />
          <select value={novo.tipo} onChange={(e) => setNovo({ ...novo, tipo: e.target.value })} className={inputCls} aria-label="Tipo">
            {TIPOS.map((t) => <option key={t.v} value={t.v}>{t.l}</option>)}
          </select>
          <button className={btnCls} disabled={!novo.nome.trim()} onClick={criar}>Adicionar</button>
        </div>
        <Tabela colunas={['Recurso', 'Tipo', 'Situação', '']} vazio={recursos.length === 0}>
          {recursos.map((r) => (
            <tr key={r.id} className={r.ativo ? '' : 'opacity-50'}>
              <td className="px-2 py-1.5">{r.nome}</td>
              <td className="px-2 py-1.5">{TIPOS.find((t) => t.v === r.tipo)?.l ?? r.tipo}</td>
              <td className="px-2 py-1.5">{r.ativo ? 'ativo' : 'inativo'}</td>
              <td className="px-2 py-1.5 text-right"><button className="text-xs text-slate-600 hover:underline" onClick={() => alternar(r)}>{r.ativo ? 'desativar' : 'ativar'}</button></td>
            </tr>
          ))}
        </Tabela>
      </Card>
      <Card titulo="Operação dos serviços">
        <Tabela colunas={['Serviço', 'Duração', 'Usa recurso', 'Pausa começa (min)', 'Pausa dura (min)', '']} vazio={servicos.length === 0}>
          {servicos.map((s) => (
            <tr key={s.id}>
              <td className="px-2 py-1.5">{s.nome_mostra}</td>
              <td className="px-2 py-1.5">{s.duracao_minutos} min</td>
              <td className="px-2 py-1.5">
                <select value={s.recurso_tipo ?? ''} onChange={(e) => mudar(s.id, { recurso_tipo: e.target.value || null })} className={inputCls} aria-label={`Recurso de ${s.nome_mostra}`}>
                  <option value="">Nenhum</option>
                  {TIPOS.map((t) => <option key={t.v} value={t.v}>{t.l}</option>)}
                </select>
              </td>
              <td className="px-2 py-1.5"><input type="number" min={0} value={s.pausa_inicio_minutos ?? ''} onChange={(e) => mudar(s.id, { pausa_inicio_minutos: numOuNull(e.target.value) })} className={`${inputCls} w-20`} aria-label="Início da pausa" /></td>
              <td className="px-2 py-1.5"><input type="number" min={0} value={s.pausa_duracao_minutos ?? ''} onChange={(e) => mudar(s.id, { pausa_duracao_minutos: numOuNull(e.target.value) })} className={`${inputCls} w-20`} aria-label="Duração da pausa" /></td>
              <td className="px-2 py-1.5 text-right"><button className="text-xs text-emerald-700 hover:underline" onClick={() => salvarServico(s)}>{salvando === s.id ? 'Salvando...' : 'Salvar'}</button></td>
            </tr>
          ))}
        </Tabela>
        <p className="mt-2 text-xs text-slate-500">Ex.: coloração de 120 min com pausa começando aos 30 min e durando 40 min deixa o profissional livre para outra cliente nesses 40 min.</p>
      </Card>
    </Pagina>
  );
}
