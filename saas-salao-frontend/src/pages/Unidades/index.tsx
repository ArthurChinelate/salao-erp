import { useCallback, useEffect, useState } from 'react';
import { api } from '../../services/api';
import { useAuth } from '../../contexts/AuthContext';
import { mensagemDeErro } from '../../utils/erro';
import { Card, Erro, Pagina, Tabela, btnCls, inputCls } from '../../components/erp/ui';

// Multiunidade: cada filial é um tenant isolado por RLS dentro da mesma
// empresa. O dono cria filiais (copiando o catálogo) e dá acesso à equipe.

interface Unidade { id: number; nome: string; nomeUnidade: string | null; perfil: string; principal: boolean }

export default function Unidades() {
  const { usuario, trocarUnidade } = useAuth();
  const [lista, setLista] = useState<Unidade[]>([]);
  const [nome, setNome] = useState('');
  const [copiar, setCopiar] = useState(true);
  const [acesso, setAcesso] = useState({ unidadeId: '', usuarioId: '', perfil: 'gerente' });
  const [equipe, setEquipe] = useState<{ id: number; nome: string }[]>([]);
  const [erro, setErro] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);

  const carregar = useCallback(() => { api.get('/unidades').then((r) => setLista(r.data)).catch((e) => setErro(mensagemDeErro(e, 'Falha.'))); }, []);
  useEffect(() => { carregar(); api.get('/equipe').then((r) => setEquipe(r.data)).catch(() => {}); }, [carregar]);

  const criar = async () => {
    try { await api.post('/unidades', { nomeUnidade: nome, copiarServicos: copiar }); setNome(''); setOk('Unidade criada. Troque para ela no menu lateral.'); carregar(); } catch (e) { setErro(mensagemDeErro(e, 'Falha ao criar.')); }
  };
  const darAcesso = async () => {
    try {
      await api.put(`/unidades/${acesso.unidadeId}/acessos`, { usuarioId: Number(acesso.usuarioId), perfil: acesso.perfil === 'remover' ? null : acesso.perfil });
      setOk('Acesso atualizado.');
    } catch (e) { setErro(mensagemDeErro(e, 'Falha ao dar acesso.')); }
  };

  return (
    <Pagina titulo="Unidades" subtitulo="Filiais da mesma empresa, com dados isolados e troca rápida pelo menu.">
      <Erro msg={erro} />
      {ok && <p className="mb-3 rounded bg-emerald-50 px-3 py-2 text-sm text-emerald-700">{ok}</p>}
      <Card titulo="Suas unidades">
        <Tabela colunas={['Unidade', 'Seu perfil', '']}>
          {lista.map((u) => (
            <tr key={u.id}>
              <td className="px-2 py-1.5">{u.nome}{u.nomeUnidade ? ` · ${u.nomeUnidade}` : ''}{u.principal ? <span className="ml-2 text-xs text-slate-400">(principal)</span> : null}</td>
              <td className="px-2 py-1.5">{u.perfil}</td>
              <td className="px-2 py-1.5 text-right">
                {u.id === (usuario?.unidade?.id ?? usuario?.salaoId) ? <span className="text-xs text-emerald-700">atual</span> : <button className="text-xs text-slate-600 hover:underline" onClick={() => trocarUnidade(u.id)}>entrar</button>}
              </td>
            </tr>
          ))}
        </Tabela>
      </Card>
      <Card titulo="Nova filial">
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <input placeholder="Nome da unidade (ex.: Shopping Centro)" value={nome} onChange={(e) => setNome(e.target.value)} className={`${inputCls} flex-1`} aria-label="Nome da unidade" />
          <label className="flex items-center gap-1"><input type="checkbox" checked={copiar} onChange={(e) => setCopiar(e.target.checked)} />copiar catálogo de serviços</label>
          <button className={btnCls} disabled={!nome.trim()} onClick={criar}>Criar</button>
        </div>
      </Card>
      <Card titulo="Acesso da equipe a outra unidade">
        <div className="flex flex-wrap gap-2 text-sm">
          <select value={acesso.unidadeId} onChange={(e) => setAcesso({ ...acesso, unidadeId: e.target.value })} className={inputCls} aria-label="Unidade">
            <option value="">Unidade...</option>{lista.map((u) => <option key={u.id} value={u.id}>{u.nomeUnidade ?? u.nome}</option>)}
          </select>
          <select value={acesso.usuarioId} onChange={(e) => setAcesso({ ...acesso, usuarioId: e.target.value })} className={inputCls} aria-label="Pessoa">
            <option value="">Pessoa...</option>{equipe.map((m) => <option key={m.id} value={m.id}>{m.nome}</option>)}
          </select>
          <select value={acesso.perfil} onChange={(e) => setAcesso({ ...acesso, perfil: e.target.value })} className={inputCls} aria-label="Perfil">
            <option value="dono">Dono</option><option value="gerente">Gerente</option><option value="recepcionista">Recepcionista</option><option value="contador">Contador</option><option value="remover">Remover acesso</option>
          </select>
          <button className={btnCls} disabled={!acesso.unidadeId || !acesso.usuarioId} onClick={darAcesso}>Salvar</button>
        </div>
      </Card>
    </Pagina>
  );
}
