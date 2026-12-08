import { Fragment, useCallback, useEffect, useState } from 'react';
import { api } from '../../services/api';
import { mensagemDeErro } from '../../utils/erro';
import { Card, Erro, Pagina, Tabela, btnCls, dataHoraBR, inicioMesISO, hojeISO, inputCls } from '../../components/erp/ui';

// Trilha somente-inserção das ações críticas: quem excluiu item da comanda,
// alterou preço, estornou pagamento, mexeu em comissão, entrou no sistema.

interface Log { id: number; usuarioNome: string | null; perfil: string | null; acao: string; entidade: string; entidadeId: string | null; detalhes: Record<string, unknown>; ip: string | null; criadoEm: string }

export default function Auditoria() {
  const [logs, setLogs] = useState<Log[]>([]);
  const [f, setF] = useState({ de: inicioMesISO(), ate: hojeISO(), acao: '', entidade: '' });
  const [aberto, setAberto] = useState<number | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const carregar = useCallback(() => {
    api.get('/auditoria', { params: { de: f.de, ate: f.ate, acao: f.acao || undefined, entidade: f.entidade || undefined } })
      .then((r) => setLogs(r.data)).catch((e) => setErro(mensagemDeErro(e, 'Falha.')));
  }, [f]);
  useEffect(carregar, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Pagina titulo="Auditoria" subtitulo="Registros imutáveis: nem o dono consegue editar ou apagar.">
      <Erro msg={erro} />
      <Card>
        <div className="flex flex-wrap gap-2 text-sm">
          <input type="date" value={f.de} onChange={(e) => setF({ ...f, de: e.target.value })} className={inputCls} aria-label="De" />
          <input type="date" value={f.ate} onChange={(e) => setF({ ...f, ate: e.target.value })} className={inputCls} aria-label="Até" />
          <input placeholder="Ação (ex.: alterou_preco_item)" value={f.acao} onChange={(e) => setF({ ...f, acao: e.target.value })} className={inputCls} aria-label="Ação" />
          <input placeholder="Entidade (ex.: comanda)" value={f.entidade} onChange={(e) => setF({ ...f, entidade: e.target.value })} className={inputCls} aria-label="Entidade" />
          <button className={btnCls} onClick={carregar}>Filtrar</button>
        </div>
      </Card>
      <Card>
        <Tabela colunas={['Quando', 'Quem', 'Ação', 'Onde', 'IP']} vazio={logs.length === 0}>
          {logs.map((l) => (
            <Fragment key={l.id}>
              <tr className="cursor-pointer hover:bg-slate-50" onClick={() => setAberto(aberto === l.id ? null : l.id)}>
                <td className="whitespace-nowrap px-2 py-1.5">{dataHoraBR(l.criadoEm)}</td>
                <td className="px-2 py-1.5">{l.usuarioNome ?? '—'} <span className="text-xs text-slate-400">{l.perfil}</span></td>
                <td className="px-2 py-1.5 font-medium">{l.acao.replace(/_/g, ' ')}</td>
                <td className="px-2 py-1.5 text-slate-500">{l.entidade}{l.entidadeId ? ` #${l.entidadeId}` : ''}</td>
                <td className="px-2 py-1.5 text-xs text-slate-400">{l.ip}</td>
              </tr>
              {aberto === l.id && (
                <tr><td colSpan={5} className="bg-slate-50 px-2 py-2"><pre className="whitespace-pre-wrap text-xs text-slate-600">{JSON.stringify(l.detalhes, null, 2)}</pre></td></tr>
              )}
            </Fragment>
          ))}
        </Tabela>
      </Card>
    </Pagina>
  );
}
