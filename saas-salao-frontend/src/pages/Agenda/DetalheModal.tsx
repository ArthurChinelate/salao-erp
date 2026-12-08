import { useEffect, useState } from 'react';
import { api } from '../../services/api';
import { useAuth } from '../../contexts/AuthContext';
import { buscaCombina, formatBRL, formatHora, formatDataLonga, formatProximidade } from '../../utils/format';
import BuscaServico from '../../components/BuscaServico';
import { Agendamento, ROTULO_ORIGEM, Servico } from './types';
import SeletorDataHora from './SeletorDataHora';
import ComandaPanel from './ComandaPanel';

interface Props {
  agendamentoId: number;
  onClose: () => void;
  onAtualizado: () => void;
  onListaAtualizada: () => void;
}

type Modo = 'visualizar' | 'editar' | 'reagendar' | 'comanda';

const STATUS_LABEL: Record<string, string> = {
  confirmado: 'Confirmado',
  concluido: 'Concluído',
  cancelado: 'Cancelado',
  nao_compareceu: 'Não compareceu',
};
const STATUS_COR: Record<string, string> = {
  confirmado: '#2a78d6',
  concluido: '#0ca30c',
  cancelado: '#d03b3b',
  nao_compareceu: '#fab219',
};

function soDigitos(telefone: string) {
  return telefone.replace(/\D/g, '');
}

export default function DetalheModal({ agendamentoId, onClose, onAtualizado, onListaAtualizada }: Props) {
  const { usuario } = useAuth();
  const podeGerenciar = usuario?.papel === 'gestor' || usuario?.papel === 'recepcao';
  const souGestor = usuario?.papel === 'gestor';

  const [agendamento, setAgendamento] = useState<Agendamento | null>(null);
  const [modo, setModo] = useState<Modo>('visualizar');
  const [erro, setErro] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);

  // Editar
  const [servicos, setServicos] = useState<Servico[]>([]);
  const [buscaServico, setBuscaServico] = useState('');
  const [servicoIdEdit, setServicoIdEdit] = useState<number | null>(null);
  const [profissionaisDoServico, setProfissionaisDoServico] = useState<{ id: number; nome: string; cor: string }[]>([]);
  const [profissionalIdEdit, setProfissionalIdEdit] = useState<number | null>(null);

  // Reagendar
  const [novaDataHora, setNovaDataHora] = useState<Date | null>(null);
  const [novoProfissionalId, setNovoProfissionalId] = useState<number | null>(null);

  const carregar = () => {
    api.get<Agendamento>(`/agendamentos/${agendamentoId}`).then((res) => {
      setAgendamento(res.data);
      setServicoIdEdit(res.data.servico.id);
      setProfissionalIdEdit(res.data.profissional.id);
      setNovoProfissionalId(res.data.profissional.id);
    });
  };

  useEffect(carregar, [agendamentoId]);

  useEffect(() => {
    if (modo === 'editar' && servicos.length === 0) {
      api.get<Servico[]>('/servicos').then((res) => setServicos(res.data));
    }
  }, [modo]);

  useEffect(() => {
    if (!servicoIdEdit) return;
    api.get<{ id: number; nome: string; cor: string }[]>(`/servicos/${servicoIdEdit}/profissionais`).then((res) => {
      setProfissionaisDoServico(res.data);
      // Keep the stored selection in step with what the <select> shows: if the
      // current profissional doesn't perform the new serviço, a controlled
      // select would display the first option while state kept the old id.
      setProfissionalIdEdit((atual) =>
        res.data.some((p) => p.id === atual) ? atual : (res.data[0]?.id ?? null)
      );
    });
  }, [servicoIdEdit]);

  if (!agendamento) return null;

  const sinal = agendamento.pagamentos?.find((p) => p.tipo === 'sinal');
  const servicoSelecionado = servicos.find((s) => s.id === servicoIdEdit);

  const salvarEdicao = async () => {
    setSalvando(true);
    setErro(null);
    try {
      await api.put(`/agendamentos/${agendamentoId}`, { servicoId: servicoIdEdit, profissionalId: profissionalIdEdit });
      onAtualizado();
    } catch (e: any) {
      setErro(e?.response?.data?.error ?? 'Não foi possível salvar as alterações.');
    } finally {
      setSalvando(false);
    }
  };

  const salvarReagendamento = async () => {
    if (!novaDataHora) {
      setErro('Selecione o novo horário.');
      return;
    }
    setSalvando(true);
    setErro(null);
    try {
      await api.put(`/agendamentos/${agendamentoId}`, {
        inicio: novaDataHora.toISOString(),
        profissionalId: novoProfissionalId,
      });
      onAtualizado();
    } catch (e: any) {
      setErro(e?.response?.data?.error ?? 'Não foi possível reagendar.');
    } finally {
      setSalvando(false);
    }
  };

  const cancelar = async () => {
    if (!window.confirm('Cancelar este agendamento?')) return;
    setSalvando(true);
    try {
      await api.delete(`/agendamentos/${agendamentoId}`);
      onAtualizado();
    } catch {
      setErro('Não foi possível cancelar.');
      setSalvando(false);
    }
  };

  // Só a gestão, só concluídos (os outros se cancelam): apaga o atendimento
  // inteiro com a comanda fechada, o pagamento, as comissões e a baixa de
  // estoque dele, para nada ficar no Financeiro sem o atendimento.
  const excluir = async () => {
    if (
      !window.confirm(
        `Excluir de vez o atendimento de ${agendamento.cliente.nome}? Ele sai da agenda junto com a comanda fechada, os pagamentos registrados e as comissões dele, e os produtos usados voltam ao estoque. Isso não pode ser desfeito.`
      )
    )
      return;
    setSalvando(true);
    setErro(null);
    try {
      await api.post(`/agendamentos/${agendamentoId}/excluir`);
      onAtualizado();
    } catch (e: any) {
      setErro(e?.response?.data?.error ?? 'Não foi possível excluir o agendamento.');
      setSalvando(false);
    }
  };

  return (
    <div className="fixed inset-0 z-30 !mt-0 flex items-center justify-center bg-black/30 p-4">
      <div className="modal-caixa flex w-full max-w-md flex-col rounded-lg bg-white shadow-xl">
        {/* Cabeçalho fixo (status + fechar); o resto rola — a comanda com vários itens passa da altura da tela */}
        <div className="flex shrink-0 items-center justify-between px-6 pb-2 pt-6">
          <span
            className="rounded-full px-2.5 py-1 text-xs font-semibold text-white"
            style={{ backgroundColor: STATUS_COR[agendamento.status] }}
          >
            {STATUS_LABEL[agendamento.status]}
          </span>
          {agendamento.origem !== 'recepcao' && (
            <span className="ml-2 mr-auto rounded-full border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-600">
              {ROTULO_ORIGEM[agendamento.origem]}
            </span>
          )}
          <button onClick={onClose} className="text-slate-400 hover:text-slate-700">
            ✕
          </button>
        </div>

        <div className="rolagem min-h-0 overflow-y-auto overscroll-contain px-6 pb-6">
          {modo === 'visualizar' && (
            <>
              <h2 className="mt-3 text-lg font-semibold text-slate-800">{agendamento.cliente.nome}</h2>
              <div className="mt-1 flex items-center gap-3 text-sm">
                <a
                  href={`https://wa.me/55${soDigitos(agendamento.cliente.telefone)}`}
                  target="_blank"
                  rel="noreferrer"
                  className="text-green-600 hover:underline"
                >
                  WhatsApp
                </a>
                <a href={`tel:${agendamento.cliente.telefone}`} className="text-slate-500 hover:underline">
                  Ligar
                </a>
              </div>

              <div className="mt-4 space-y-1 text-sm text-slate-600">
                <p>
                  {agendamento.servico.nome} com <span className="font-medium">{agendamento.profissional.nome}</span>
                </p>
                <p>
                  {formatDataLonga(new Date(agendamento.inicio))} às {formatHora(agendamento.inicio)}
                </p>
                <p className="font-medium text-slate-800">{formatProximidade(agendamento.inicio)}</p>
              </div>

              <div className="mt-4 flex items-center gap-2 rounded bg-slate-50 px-3 py-2 text-sm">
                <span className="font-semibold text-slate-800">
                  {agendamento.servico.sobConsulta && !(Number(agendamento.valor) > 0)
                    ? 'Sob consulta'
                    : `${agendamento.servico.aPartirDe ? 'a partir de ' : ''}${formatBRL(Number(agendamento.valor))}`}
                </span>
                {sinal && (
                  <span className="rounded bg-emerald-100 px-2 py-0.5 text-xs font-medium text-emerald-700">
                    {formatBRL(Number(sinal.valor))} SINAL {sinal.status === 'confirmado' ? 'PAGO' : 'AGUARDANDO PIX'}
                  </span>
                )}
              </div>

              {erro && <p className="mt-3 text-sm text-red-600">{erro}</p>}

              {podeGerenciar && agendamento.status !== 'cancelado' && (
                <div className="mt-6 flex flex-wrap gap-2">
                  <button
                    onClick={() => setModo('comanda')}
                    className="rounded bg-emerald-700 px-3 py-1.5 text-sm font-medium text-white hover:bg-emerald-800"
                  >
                    Comanda
                  </button>
                  {agendamento.status === 'confirmado' && (
                    <>
                      <button
                        onClick={() => setModo('reagendar')}
                        className="rounded bg-slate-800 px-3 py-1.5 text-sm font-medium text-white hover:bg-slate-700"
                      >
                        Reagendar
                      </button>
                      <button
                        onClick={() => setModo('editar')}
                        className="rounded border border-slate-300 px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
                      >
                        Editar
                      </button>
                      <button
                        onClick={cancelar}
                        disabled={salvando}
                        className="rounded border border-red-200 px-3 py-1.5 text-sm font-medium text-red-600 hover:bg-red-50"
                      >
                        Cancelar
                      </button>
                    </>
                  )}
                  {souGestor && agendamento.status === 'concluido' && (
                    <button
                      onClick={excluir}
                      disabled={salvando}
                      className="rounded border border-red-200 px-3 py-1.5 text-sm font-medium text-red-600 hover:bg-red-50 disabled:opacity-50"
                    >
                      {salvando ? 'Excluindo...' : 'Excluir agendamento'}
                    </button>
                  )}
                </div>
              )}
            </>
          )}

          {modo === 'comanda' && (
            <div className="mt-4">
              <h2 className="text-lg font-semibold text-slate-800">{agendamento.cliente.nome}</h2>
              <ComandaPanel agendamentoId={agendamentoId} onFechada={onListaAtualizada} />
              <button onClick={() => { setModo('visualizar'); carregar(); }} className="mt-4 text-sm text-slate-500 hover:text-slate-700">
                Voltar
              </button>
            </div>
          )}

          {modo === 'editar' && (
            <div className="mt-4">
              <label className="mb-1 block text-xs font-medium text-slate-500">Serviço</label>
              <div className="mb-1.5">
                <BuscaServico valor={buscaServico} onChange={setBuscaServico} />
              </div>
              <select
                aria-label="Serviço"
                value={servicoIdEdit ?? ''}
                onChange={(e) => setServicoIdEdit(Number(e.target.value))}
                className="w-full rounded border border-slate-300 px-3 py-2 text-sm"
              >
                {/* The chosen one stays listed even when the search no longer matches it. */}
                {servicos
                  .filter((s) => s.id === servicoIdEdit || buscaCombina(buscaServico, s.nome, s.nome_consulta))
                  .map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.nome}
                    </option>
                  ))}
              </select>

              <label className="mb-1 mt-3 block text-xs font-medium text-slate-500">Profissional</label>
              <select
                value={profissionalIdEdit ?? ''}
                onChange={(e) => setProfissionalIdEdit(Number(e.target.value))}
                className="w-full rounded border border-slate-300 px-3 py-2 text-sm"
              >
                {profissionaisDoServico.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.nome}
                  </option>
                ))}
              </select>
              {profissionaisDoServico.length === 0 && (
                <p className="mt-1 text-xs text-amber-700">Nenhum profissional atende este serviço.</p>
              )}

              {servicoIdEdit !== agendamento.servico.id && servicoSelecionado && (
                <p className="mt-3 text-xs text-slate-500">
                  Novo valor: <span className="font-medium text-slate-700">{formatBRL(Number(servicoSelecionado.valor))}</span>{' '}
                  (antes {formatBRL(Number(agendamento.valor))})
                </p>
              )}

              {erro && <p className="mt-3 text-sm text-red-600">{erro}</p>}

              <div className="mt-5 flex gap-2">
                <button
                  onClick={salvarEdicao}
                  disabled={salvando || profissionalIdEdit === null}
                  className="rounded bg-slate-800 px-3 py-1.5 text-sm font-medium text-white hover:bg-slate-700 disabled:opacity-50"
                >
                  Salvar
                </button>
                <button onClick={() => setModo('visualizar')} className="text-sm text-slate-500 hover:text-slate-700">
                  Voltar
                </button>
              </div>
            </div>
          )}

          {modo === 'reagendar' && (
            <div className="mt-4">
              <div className="flex items-center gap-2 rounded bg-slate-50 px-3 py-2 text-xs">
                <span className="text-slate-500">
                  DE: <span className="font-medium text-slate-700">{formatDataLonga(new Date(agendamento.inicio))} {formatHora(agendamento.inicio)}</span>
                </span>
                {novaDataHora && (
                  <span className="text-slate-500">
                    → PARA: <span className="font-medium text-slate-700">{formatDataLonga(novaDataHora)} {formatHora(novaDataHora.toISOString())}</span>
                  </span>
                )}
              </div>

              <label className="mb-1 mt-3 block text-xs font-medium text-slate-500">Profissional</label>
              <select
                value={novoProfissionalId ?? agendamento.profissional.id}
                onChange={(e) => {
                  setNovoProfissionalId(Number(e.target.value));
                  // The time picked was free for the previous profissional, not this one.
                  setNovaDataHora(null);
                }}
                className="w-full rounded border border-slate-300 px-3 py-2 text-sm"
              >
                <option value={agendamento.profissional.id}>{agendamento.profissional.nome} (atual)</option>
                {profissionaisDoServico
                  .filter((p) => p.id !== agendamento.profissional.id)
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.nome}
                    </option>
                  ))}
              </select>

              <div className="mt-3 rounded border border-slate-200 p-3">
                <SeletorDataHora
                  servicoId={agendamento.servico.id}
                  profissionalId={novoProfissionalId ?? agendamento.profissional.id}
                  dataSelecionada={novaDataHora}
                  onSelecionar={setNovaDataHora}
                  agendamentoId={agendamento.id}
                />
              </div>

              {novaDataHora && (
                <div className="mt-3 rounded-lg bg-blue-50 p-3 text-xs text-slate-600">
                  <p className="mb-1 font-medium text-blue-700">Cliente será avisado via WhatsApp</p>
                  <p className="rounded bg-white p-2 shadow-sm">
                    Oi {agendamento.cliente.nome.split(' ')[0]}! Sua sessão de {agendamento.servico.nome} foi remarcada
                    para {formatDataLonga(novaDataHora)} às {formatHora(novaDataHora.toISOString())}. Até lá! 💇
                  </p>
                </div>
              )}

              {erro && <p className="mt-3 text-sm text-red-600">{erro}</p>}

              <div className="mt-5 flex gap-2">
                <button
                  onClick={salvarReagendamento}
                  disabled={salvando}
                  className="rounded bg-slate-800 px-3 py-1.5 text-sm font-medium text-white hover:bg-slate-700 disabled:opacity-50"
                >
                  Confirmar reagendamento
                </button>
                <button onClick={() => setModo('visualizar')} className="text-sm text-slate-500 hover:text-slate-700">
                  Voltar
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
