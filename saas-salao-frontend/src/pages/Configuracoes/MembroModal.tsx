import { FormEvent, useState } from 'react';
import { api } from '../../services/api';
import { Membro, Papel } from './types';
import { formatBRL } from '../../utils/format';

interface Props {
  membro: Membro | null; // null = create mode
  onClose: () => void;
  onSalvo: () => void;
}

interface AgendamentoPendente {
  id: number;
  inicio: string;
  cliente: string;
}

const formatarQuando = (iso: string) =>
  new Date(iso).toLocaleString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

// ERP: perfis granulares. Cada um cai num papel-base (o que decide as telas).
type PerfilErp = 'dono' | 'gerente' | 'recepcionista' | 'profissional' | 'contador';
const PERFIS: { v: PerfilErp; label: string; papel: Papel | 'contador' }[] = [
  { v: 'dono', label: 'Dono (tudo, inclusive comissões e unidades)', papel: 'gestor' },
  { v: 'gerente', label: 'Gerente (sem alterar comissões nem unidades)', papel: 'gestor' },
  { v: 'recepcionista', label: 'Recepcionista', papel: 'recepcao' },
  { v: 'profissional', label: 'Profissional parceiro', papel: 'profissional' },
  { v: 'contador', label: 'Contador (só leitura de faturamento e fiscal)', papel: 'contador' },
];
const perfilInicial = (m: { papel: string; perfil?: string | null } | null): PerfilErp =>
  (m?.perfil as PerfilErp) ?? (m?.papel === 'gestor' ? 'gerente' : m?.papel === 'profissional' ? 'profissional' : m?.papel === 'contador' ? 'contador' : 'recepcionista');

export default function MembroModal({ membro, onClose, onSalvo }: Props) {
  const modoEdicao = membro !== null;

  const [nome, setNome] = useState(membro?.nome ?? '');
  const [email, setEmail] = useState(membro?.email ?? '');
  const [perfil, setPerfil] = useState<PerfilErp>(perfilInicial(membro));
  const papel = (PERFIS.find((x) => x.v === perfil)?.papel ?? 'recepcao') as Papel;
  const [ativo, setAtivo] = useState(membro?.ativo ?? true);
  const [cor, setCor] = useState(membro?.cor ?? '#64748B');
  const [comissaoPercentual, setComissaoPercentual] = useState(String(membro?.comissaoPercentual ?? 0));
  const [podeEditarDuracoes, setPodeEditarDuracoes] = useState(membro?.podeEditarDuracoes ?? false);
  const [podeAgendar, setPodeAgendar] = useState(membro?.podeAgendar ?? false);

  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [senhaGerada, setSenhaGerada] = useState<string | null>(null);
  const [redefinindo, setRedefinindo] = useState(false);
  const [senhaEscolhida, setSenhaEscolhida] = useState('');
  const [confirmandoRemocao, setConfirmandoRemocao] = useState(false);
  const [removendo, setRemovendo] = useState(false);
  const [pendentesRemocao, setPendentesRemocao] = useState<AgendamentoPendente[]>([]);
  const [removido, setRemovido] = useState<{ resultado: 'excluido' | 'arquivado'; comissoesPendentes: number } | null>(
    null
  );

  const salvar = async (e: FormEvent) => {
    e.preventDefault();
    if (!nome.trim() || !email.trim()) {
      setErro('Nome e e-mail são obrigatórios.');
      return;
    }
    setSalvando(true);
    setErro(null);
    try {
      const payload = {
        nome: nome.trim(),
        email: email.trim(),
        papel,
        perfil,
        ...(papel === 'profissional'
          ? { cor, comissaoPercentual: Number(comissaoPercentual) || 0, podeEditarDuracoes, podeAgendar }
          : {}),
        ...(modoEdicao ? { ativo } : {}),
      };
      if (modoEdicao) {
        await api.put(`/equipe/${membro.id}`, payload);
        onSalvo();
      } else {
        const res = await api.post('/equipe', payload);
        setSenhaGerada(res.data.senhaTemporaria);
      }
    } catch (err: any) {
      setErro(err?.response?.data?.error ?? 'Não foi possível salvar.');
    } finally {
      setSalvando(false);
    }
  };

  const redefinirSenha = async () => {
    if (!membro) return;
    setRedefinindo(true);
    setErro(null);
    try {
      const res = await api.put(
        `/equipe/${membro.id}/redefinir-senha`,
        senhaEscolhida ? { novaSenha: senhaEscolhida } : {}
      );
      setSenhaGerada(res.data.senhaTemporaria);
    } catch (err: any) {
      setErro(err?.response?.data?.error ?? 'Não foi possível redefinir a senha.');
    } finally {
      setRedefinindo(false);
    }
  };

  const remover = async () => {
    if (!membro) return;
    setRemovendo(true);
    setErro(null);
    setPendentesRemocao([]);
    try {
      const res = await api.delete(`/equipe/${membro.id}`);
      setRemovido(res.data);
      onSalvo();
    } catch (err: any) {
      setErro(err?.response?.data?.error ?? 'Não foi possível remover o profissional.');
      setPendentesRemocao(err?.response?.data?.agendamentosFuturos ?? []);
      setConfirmandoRemocao(false);
    } finally {
      setRemovendo(false);
    }
  };

  if (removido) {
    return (
      <div className="fixed inset-0 z-30 !mt-0 flex items-center justify-center bg-black/30 p-4">
        <div className="modal-caixa rolagem w-full max-w-md overflow-y-auto rounded-lg bg-white p-6 shadow-xl">
          <h2 className="text-lg font-semibold text-slate-800">{nome} foi removido(a)</h2>
          <p className="mt-2 text-sm text-slate-500">
            {removido.resultado === 'arquivado'
              ? 'A conta não entra mais no sistema e saiu da equipe e da agenda. Atendimentos, comandas e comissões antigos continuam mostrando o nome.'
              : 'Não havia nenhum atendimento no histórico, então a conta foi apagada.'}
          </p>
          {removido.comissoesPendentes > 0 && (
            <p className="mt-2 text-sm text-amber-700">
              Ficaram {formatBRL(removido.comissoesPendentes)} em comissões pendentes. Profissionais removidos não
              aparecem mais em Financeiro, então acerte esse valor por fora.
            </p>
          )}
          <button
            onClick={onClose}
            className="mt-4 w-full rounded bg-slate-800 py-2.5 text-sm font-medium text-white hover:bg-slate-700"
          >
            Concluído
          </button>
        </div>
      </div>
    );
  }

  if (senhaGerada) {
    return (
      <div className="fixed inset-0 z-30 !mt-0 flex items-center justify-center bg-black/30 p-4">
        <div className="modal-caixa rolagem w-full max-w-md overflow-y-auto rounded-lg bg-white p-6 shadow-xl">
          <h2 className="text-lg font-semibold text-slate-800">
            {modoEdicao ? 'Senha redefinida' : 'Conta criada'}
          </h2>
          <p className="mt-2 text-sm text-slate-500">
            Repasse esta senha para {nome} por um canal seguro (ela não é exibida novamente).
          </p>
          <p className="mt-3 rounded bg-slate-100 px-3 py-2 text-center font-mono text-lg tracking-wide text-slate-800">
            {senhaGerada}
          </p>
          <button
            onClick={() => {
              onSalvo();
              onClose();
            }}
            className="mt-4 w-full rounded bg-slate-800 py-2.5 text-sm font-medium text-white hover:bg-slate-700"
          >
            Concluído
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-30 !mt-0 flex items-center justify-center bg-black/30 p-4">
      <div className="modal-caixa rolagem w-full max-w-md overflow-y-auto rounded-lg bg-white p-6 shadow-xl">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold text-slate-800">{modoEdicao ? nome : 'Novo membro da equipe'}</h2>
          <button onClick={onClose} className="text-slate-400 hover:text-slate-700">
            ✕
          </button>
        </div>

        <form onSubmit={salvar} className="mt-4 space-y-3">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-500">Nome</label>
            <input
              value={nome}
              onChange={(e) => setNome(e.target.value)}
              className="w-full rounded border border-slate-300 px-3 py-2 text-sm focus:border-slate-500 focus:outline-none"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-500">E-mail</label>
            <input
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              type="email"
              className="w-full rounded border border-slate-300 px-3 py-2 text-sm focus:border-slate-500 focus:outline-none"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-500">Perfil de acesso</label>
            <select
              value={perfil}
              onChange={(e) => setPerfil(e.target.value as PerfilErp)}
              aria-label="Perfil de acesso"
              className="w-full rounded border border-slate-300 px-3 py-2 text-sm focus:border-slate-500 focus:outline-none"
            >
              {PERFIS.map((p) => (
                <option key={p.v} value={p.v}>
                  {p.label}
                </option>
              ))}
            </select>
          </div>

          {papel === 'profissional' && (
            <div className="flex gap-3">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-500">Cor na agenda</label>
                <input
                  type="color"
                  value={cor}
                  onChange={(e) => setCor(e.target.value)}
                  className="h-9 w-14 cursor-pointer rounded border border-slate-300"
                />
              </div>
              <div className="flex-1">
                <label className="mb-1 block text-xs font-medium text-slate-500">Comissão (%)</label>
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={comissaoPercentual}
                  onChange={(e) => setComissaoPercentual(e.target.value)}
                  className="w-full rounded border border-slate-300 px-3 py-2 text-sm focus:border-slate-500 focus:outline-none"
                />
              </div>
            </div>
          )}

          {papel === 'profissional' && (
            <label className="flex items-start gap-2 text-sm text-slate-600">
              <input
                type="checkbox"
                checked={podeEditarDuracoes}
                onChange={(e) => setPodeEditarDuracoes(e.target.checked)}
                className="mt-0.5 h-4 w-4 rounded border-slate-300"
              />
              <span>
                Pode ajustar o próprio tempo de cada serviço
                <span className="block text-xs text-slate-400">Em "Meus horários". A agenda passa a usar esses tempos.</span>
              </span>
            </label>
          )}

          {papel === 'profissional' && (
            <label className="flex items-start gap-2 text-sm text-slate-600">
              <input
                type="checkbox"
                checked={podeAgendar}
                onChange={(e) => setPodeAgendar(e.target.checked)}
                className="mt-0.5 h-4 w-4 rounded border-slate-300"
              />
              <span>
                Pode criar agendamentos na própria agenda
                <span className="block text-xs text-slate-400">
                  Só para si, em "+ Novo agendamento" na Agenda. O sinal continua com a recepção.
                </span>
              </span>
            </label>
          )}

          {modoEdicao && (
            <label className="flex items-center gap-2 text-sm text-slate-600">
              <input
                type="checkbox"
                checked={ativo}
                onChange={(e) => setAtivo(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300"
              />
              Conta ativa (desmarcar bloqueia o login)
            </label>
          )}

          {erro && <p className="text-sm text-red-600">{erro}</p>}
          {pendentesRemocao.length > 0 && (
            <ul className="space-y-0.5 rounded bg-red-50 p-2 text-xs text-red-700">
              {pendentesRemocao.slice(0, 5).map((a) => (
                <li key={a.id}>
                  {formatarQuando(a.inicio)} · {a.cliente}
                </li>
              ))}
              {pendentesRemocao.length > 5 && <li>e mais {pendentesRemocao.length - 5}…</li>}
            </ul>
          )}

          <button
            type="submit"
            disabled={salvando}
            className="w-full rounded bg-slate-800 py-2.5 text-sm font-medium text-white hover:bg-slate-700 disabled:opacity-50"
          >
            {salvando ? 'Salvando...' : modoEdicao ? 'Salvar' : 'Criar conta'}
          </button>
        </form>

        {modoEdicao && (
          <div className="mt-4 border-t border-slate-100 pt-4">
            <label htmlFor="senha-escolhida" className="mb-1 block text-xs font-medium text-slate-500">
              Nova senha (deixe em branco para gerar uma automaticamente)
            </label>
            <input
              id="senha-escolhida"
              type="text"
              autoComplete="off"
              value={senhaEscolhida}
              onChange={(e) => setSenhaEscolhida(e.target.value)}
              className="w-full rounded border border-slate-300 px-3 py-2 text-sm focus:border-slate-500 focus:outline-none"
            />
            <p className="mt-1 text-xs text-slate-400">
              Por segurança, as senhas ficam criptografadas: não é possível ver a senha atual, só definir uma nova.
            </p>
            <button
              onClick={redefinirSenha}
              disabled={redefinindo}
              className="mt-2 w-full rounded border border-slate-300 py-2 text-sm font-medium text-slate-600 hover:bg-slate-50 disabled:opacity-50"
            >
              {redefinindo ? 'Salvando...' : senhaEscolhida ? 'Definir esta senha' : 'Gerar nova senha'}
            </button>
          </div>
        )}

        {modoEdicao && membro.papel === 'profissional' && (
          <div className="mt-4 border-t border-slate-100 pt-4">
            {confirmandoRemocao ? (
              <div className="rounded border border-red-200 bg-red-50 p-3 text-sm">
                <p className="text-red-700">
                  Remover {membro.nome} da equipe? A conta deixa de entrar no sistema e some da agenda e dos
                  agendamentos e deixa de aparecer em Financeiro, inclusive as comissões pendentes (acerte-as antes).
                  Atendimentos e comandas antigos continuam com o nome. Isso não pode ser desfeito.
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
                Remover profissional
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
