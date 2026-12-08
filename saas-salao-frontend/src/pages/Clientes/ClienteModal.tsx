import { FormEvent, useEffect, useState } from 'react';
import { api } from '../../services/api';
import { formatBRL, formatDataCurta, formatHora } from '../../utils/format';
import { Cliente, AgendamentoResumo, PacoteCliente } from './types';
import ContaOnline from './ContaOnline';

interface Props {
  clienteId: number | null;
  onClose: () => void;
  onSalvo: () => void;
}

const STATUS_LABEL: Record<string, string> = {
  confirmado: 'Confirmado',
  concluido: 'Concluído',
  cancelado: 'Cancelado',
  nao_compareceu: 'Não compareceu',
};

export default function ClienteModal({ clienteId, onClose, onSalvo }: Props) {
  const modoEdicao = clienteId !== null;

  const [carregando, setCarregando] = useState(modoEdicao);
  const [nome, setNome] = useState('');
  const [telefone, setTelefone] = useState('');
  const [email, setEmail] = useState('');
  // E-mail as saved, for the Conta online section (not the one being typed).
  const [emailSalvo, setEmailSalvo] = useState<string | null>(null);

  const [observacoes, setObservacoes] = useState('');
  const [atencaoEspecial, setAtencaoEspecial] = useState(false);

  const [agendamentos, setAgendamentos] = useState<AgendamentoResumo[] | null>(null);
  const [pacotes, setPacotes] = useState<PacoteCliente[] | null>(null);
  const [pacoteAberto, setPacoteAberto] = useState<number | null>(null);
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  useEffect(() => {
    if (!modoEdicao) return;
    api.get<Cliente>(`/clientes/${clienteId}`).then((res) => {
      setNome(res.data.nome);
      setTelefone(res.data.telefone);
      setEmail(res.data.email ?? '');
      setEmailSalvo(res.data.email);
      setObservacoes(res.data.observacoes ?? '');
      setAtencaoEspecial(res.data.atencao_especial);
      setCarregando(false);
    });
    api.get<AgendamentoResumo[]>('/agendamentos', { params: { clienteId } }).then((res) => setAgendamentos(res.data));
    api.get<PacoteCliente[]>(`/clientes/${clienteId}/pacotes`).then((res) => setPacotes(res.data));
  }, [clienteId, modoEdicao]);

  const salvar = async (e: FormEvent) => {
    e.preventDefault();
    if (!nome.trim() || !telefone.trim()) {
      setErro('Nome e telefone são obrigatórios.');
      return;
    }
    setSalvando(true);
    setErro(null);
    try {
      const payload = {
        nome: nome.trim(),
        telefone: telefone.trim(),
        email: email.trim() || null,
        observacoes: observacoes.trim() || null,
        ...(modoEdicao ? { atencaoEspecial } : {}),
      };
      if (modoEdicao) {
        await api.put(`/clientes/${clienteId}`, payload);
      } else {
        await api.post('/clientes', payload);
      }
      onSalvo();
    } catch (err: any) {
      setErro(err?.response?.data?.error ?? 'Não foi possível salvar o cliente.');
    } finally {
      setSalvando(false);
    }
  };

  const agora = Date.now();
  const proximos = agendamentos?.filter((a) => new Date(a.inicio).getTime() >= agora) ?? [];
  const historico = agendamentos?.filter((a) => new Date(a.inicio).getTime() < agora) ?? [];

  return (
    <div className="fixed inset-0 z-30 !mt-0 flex items-center justify-center bg-black/30 p-4">
      <div className="modal-caixa rolagem w-full max-w-lg overflow-y-auto rounded-lg bg-white p-6 shadow-xl">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold text-slate-800">{modoEdicao ? nome || 'Cliente' : 'Novo cliente'}</h2>
          <button onClick={onClose} className="text-slate-400 hover:text-slate-700">
            ✕
          </button>
        </div>

        {carregando ? (
          <p className="mt-4 text-sm text-slate-400">Carregando...</p>
        ) : (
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
              <label className="mb-1 block text-xs font-medium text-slate-500">Telefone</label>
              <input
                value={telefone}
                onChange={(e) => setTelefone(e.target.value)}
                placeholder="11999999999"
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
              <label className="mb-1 block text-xs font-medium text-slate-500">Observações</label>
              <textarea
                value={observacoes}
                onChange={(e) => setObservacoes(e.target.value)}
                rows={3}
                className="w-full rounded border border-slate-300 px-3 py-2 text-sm focus:border-slate-500 focus:outline-none"
              />
            </div>

            {modoEdicao && (
              <label className="flex items-center gap-2 text-sm text-slate-600">
                <input
                  type="checkbox"
                  checked={atencaoEspecial}
                  onChange={(e) => setAtencaoEspecial(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300"
                />
                Atenção especial (atrasos frequentes, exigências)
              </label>
            )}

            {erro && <p className="text-sm text-red-600">{erro}</p>}

            {!modoEdicao && (
              <p className="text-xs text-slate-400">
                Para o cliente agendar pela página do salão, abra o cadastro depois de salvar e crie a conta online.
              </p>
            )}

            <button
              type="submit"
              disabled={salvando}
              className="w-full rounded bg-slate-800 py-2.5 text-sm font-medium text-white hover:bg-slate-700 disabled:opacity-50"
            >
              {salvando ? 'Salvando...' : modoEdicao ? 'Salvar' : 'Cadastrar'}
            </button>
          </form>
        )}

        {modoEdicao && !carregando && pacotes !== null && pacotes.length > 0 && (
          <div className="mt-6 border-t border-slate-100 pt-4">
            <p className="mb-2 text-xs font-medium text-slate-500">Pacotes</p>
            <ul className="space-y-2">
              {pacotes.map((p) => {
                const esgotado = p.cargasRestantes === 0;
                return (
                  <li key={p.id} className={`rounded border p-3 ${esgotado ? 'border-slate-200' : 'border-violet-200 bg-violet-50/50'}`}>
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-slate-800">{p.pacoteNome}</p>
                        <p className="text-xs text-slate-500">
                          {p.servico.nome} · comprado em {formatDataCurta(new Date(p.compradoEm))}
                        </p>
                      </div>
                      <div className="shrink-0 text-right">
                        <p className={`text-lg font-semibold leading-none ${esgotado ? 'text-slate-400' : 'text-violet-700'}`}>
                          {p.cargasRestantes}
                          <span className="text-xs font-normal text-slate-400"> / {p.cargasTotal}</span>
                        </p>
                        <p className="mt-0.5 text-[10px] uppercase text-slate-400">
                          {esgotado ? 'Esgotado' : p.cargasRestantes === 1 ? 'carga restante' : 'cargas restantes'}
                        </p>
                      </div>
                    </div>
                    <div className="mt-2 flex gap-1" aria-hidden>
                      {Array.from({ length: p.cargasTotal }, (_, i) => (
                        <span
                          key={i}
                          className={`h-1.5 flex-1 rounded-full ${i < p.cargasUsadas ? 'bg-slate-300' : 'bg-violet-500'}`}
                        />
                      ))}
                    </div>
                    {p.usos.length > 0 && (
                      <>
                        <button
                          type="button"
                          onClick={() => setPacoteAberto(pacoteAberto === p.id ? null : p.id)}
                          className="mt-2 text-xs font-medium text-slate-500 hover:text-slate-800"
                        >
                          {pacoteAberto === p.id ? 'Ocultar usos' : `Ver usos (${p.usos.length})`}
                        </button>
                        {pacoteAberto === p.id && (
                          <ol className="mt-1 space-y-0.5 text-xs text-slate-600">
                            {p.usos.map((u, i) => (
                              <li key={u.comandaId + '-' + i}>
                                {i + 1}ª carga: {formatDataCurta(new Date(u.data))} {formatHora(u.data)} com {u.profissional}
                              </li>
                            ))}
                          </ol>
                        )}
                      </>
                    )}
                  </li>
                );
              })}
            </ul>
            <p className="mt-2 text-[11px] text-slate-400">
              Cada atendimento concluído do serviço usa uma carga. Pacotes são vendidos na comanda.
            </p>
          </div>
        )}

        {modoEdicao && !carregando && (
          <div className="mt-6 border-t border-slate-100 pt-4">
            <p className="mb-2 text-xs font-medium text-slate-500">Conta online</p>
            <ContaOnline clienteId={clienteId} emailCliente={emailSalvo} onAlterado={onSalvo} />
          </div>
        )}

        {modoEdicao && !carregando && (
          <div className="mt-6 border-t border-slate-100 pt-4">
            <p className="text-xs font-medium text-slate-500">Próximos agendamentos</p>
            {agendamentos === null ? (
              <p className="mt-1 text-xs text-slate-400">Carregando...</p>
            ) : proximos.length === 0 ? (
              <p className="mt-1 text-xs text-slate-400">Nenhum agendamento futuro.</p>
            ) : (
              <ul className="mt-1.5 space-y-1.5">
                {proximos.map((a) => (
                  <li key={a.id} className="text-xs text-slate-600">
                    <span className="font-medium">
                      {formatDataCurta(new Date(a.inicio))} {formatHora(a.inicio)}
                    </span>{' '}
                    — {a.servico.nome} com {a.profissional.nome} · {formatBRL(Number(a.valor))}{' '}
                    <span className="uppercase text-slate-400">{STATUS_LABEL[a.status] ?? a.status}</span>
                  </li>
                ))}
              </ul>
            )}

            {historico.length > 0 && (
              <>
                <p className="mt-4 text-xs font-medium text-slate-500">Histórico</p>
                <ul className="mt-1.5 space-y-1.5">
                  {[...historico].reverse().map((a) => (
                    <li key={a.id} className="text-xs text-slate-600">
                      <span className="font-medium">
                        {formatDataCurta(new Date(a.inicio))} {formatHora(a.inicio)}
                      </span>{' '}
                      — {a.servico.nome} com {a.profissional.nome} · {formatBRL(Number(a.valor))}{' '}
                      <span className="uppercase text-slate-400">{STATUS_LABEL[a.status] ?? a.status}</span>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
