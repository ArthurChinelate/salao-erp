import { useEffect, useState } from 'react';
import { api } from '../../services/api';
import { useAuth } from '../../contexts/AuthContext';
import { buscaCombina, formatBRL, formatDataCurtaComAno, formatHora } from '../../utils/format';
import CampoBusca from '../../components/CampoBusca';
import { Intervalo, LINHAS_POR_VEZ, MostrarMais } from './Periodo';
import { FORMA_LABEL, FormaPagamento, RegistroPagamento, StatusPagamento } from './types';

// ISO → the "YYYY-MM-DDTHH:mm" a datetime-local input wants, in local time.
function paraDataHoraLocal(iso: string) {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

const TIPO_LABEL: Record<RegistroPagamento['tipo'], string> = { sinal: 'Sinal', fechamento: 'Fechamento' };

// Every pagamento staff recorded (sinais at booking, fechamentos at the
// comanda), the livro the recepção checks against the bank statement.
// Validar here is the same manual PIX check as the Dashboard's modal.
// Corrigir (forma, valor, status, data e hora) ou excluir um registro é só
// da gestão.
// intervalo comes from Financeiro's período selector (null while a
// personalizado período is invalid).
export default function AbaRegistros({ intervalo }: { intervalo: Intervalo | null }) {
  const { usuario } = useAuth();
  const souGestor = usuario?.papel === 'gestor';
  const [limite, setLimite] = useState(LINHAS_POR_VEZ);
  const [status, setStatus] = useState<StatusPagamento | ''>('');
  const [forma, setForma] = useState<FormaPagamento | ''>('');
  const [busca, setBusca] = useState('');
  const [registros, setRegistros] = useState<RegistroPagamento[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [validandoId, setValidandoId] = useState<number | null>(null);
  const [recarregar, setRecarregar] = useState(0);
  const [editando, setEditando] = useState<{
    id: number;
    forma: FormaPagamento;
    valor: string;
    status: StatusPagamento;
    registradoEm: string;
  } | null>(null);
  const [salvando, setSalvando] = useState(false);

  useEffect(() => {
    if (!intervalo) {
      setRegistros(null);
      return;
    }
    api
      .get<RegistroPagamento[]>('/pagamentos', {
        params: { ...intervalo, status: status || undefined, forma: forma || undefined },
      })
      .then((res) => setRegistros([...res.data].reverse()))
      .catch(() => setErro('Não foi possível carregar os registros de pagamento.'));
  }, [intervalo, status, forma, recarregar]);

  // Filtro novo volta a mostrar só as primeiras (mais recentes) linhas.
  useEffect(() => setLimite(LINHAS_POR_VEZ), [intervalo, status, forma, busca]);

  const validar = async (id: number) => {
    setValidandoId(id);
    setErro(null);
    try {
      await api.put(`/pagamentos/${id}/validar`);
      setRecarregar((n) => n + 1);
    } catch {
      setErro('Não foi possível validar este pagamento.');
    } finally {
      setValidandoId(null);
    }
  };

  const salvarEdicao = async () => {
    if (!editando) return;
    const valor = Number(editando.valor.replace(',', '.'));
    if (!Number.isFinite(valor) || valor < 0) {
      setErro('Informe um valor igual ou maior que zero.');
      return;
    }
    const registradoEm = new Date(editando.registradoEm);
    if (!editando.registradoEm || Number.isNaN(registradoEm.getTime())) {
      setErro('Informe a data e a hora do pagamento.');
      return;
    }
    setSalvando(true);
    setErro(null);
    try {
      await api.patch(`/pagamentos/${editando.id}`, {
        forma: editando.forma,
        valor,
        status: editando.status,
        registradoEm: registradoEm.toISOString(),
      });
      setEditando(null);
      setRecarregar((n) => n + 1);
    } catch (err: any) {
      setErro(err?.response?.data?.error ?? 'Não foi possível salvar o registro.');
    } finally {
      setSalvando(false);
    }
  };

  // Só o registro: num fechamento, a comanda continua fechada, sem pagamento
  // registrado (desfazer o fechamento inteiro é em Fechamentos).
  const excluir = async (r: RegistroPagamento) => {
    const aviso =
      r.tipo === 'sinal'
        ? `Excluir o sinal de ${r.cliente.nome} (${formatBRL(Number(r.valor))})? Isso não pode ser desfeito.`
        : `Excluir o registro do pagamento de ${r.cliente.nome} (${formatBRL(Number(r.valor))})? A comanda continua fechada, mas sem pagamento registrado; as comissões e a baixa de estoque não mudam. Para desfazer o fechamento inteiro, use Fechamentos. Isso não pode ser desfeito.`;
    if (!window.confirm(aviso)) return;
    setErro(null);
    try {
      await api.delete(`/pagamentos/${r.id}`);
      setRecarregar((n) => n + 1);
    } catch (err: any) {
      setErro(err?.response?.data?.error ?? 'Não foi possível excluir o registro.');
    }
  };

  // A busca filtra pelo nome do cliente, na lista já carregada; o total
  // acompanha o que está na tela, como os filtros de status e forma.
  const visiveis = (registros ?? []).filter((r) => buscaCombina(busca, r.cliente.nome));
  const total = visiveis.reduce((soma, r) => soma + Number(r.valor), 0);

  return (
    <>
      <div className="flex flex-wrap items-center gap-3">
        <select
          aria-label="Status"
          value={status}
          onChange={(e) => setStatus(e.target.value as StatusPagamento | '')}
          className="rounded border border-slate-300 bg-white px-2 py-1.5 text-xs"
        >
          <option value="">Todos os status</option>
          <option value="aguardando_validacao">Aguardando validação</option>
          <option value="confirmado">Confirmado</option>
        </select>
        <select
          aria-label="Forma"
          value={forma}
          onChange={(e) => setForma(e.target.value as FormaPagamento | '')}
          className="rounded border border-slate-300 bg-white px-2 py-1.5 text-xs"
        >
          <option value="">Todas as formas</option>
          <option value="dinheiro">Dinheiro</option>
          <option value="cartao">Cartão</option>
          <option value="pix">PIX</option>
        </select>
        <CampoBusca valor={busca} onChange={setBusca} placeholder="Buscar cliente" />
      </div>

      {erro && <p className="mt-3 text-sm text-red-600">{erro}</p>}

      <div className="mt-4 rounded-lg bg-white shadow-sm">
        <div className="flex items-center justify-between border-b border-slate-100 p-4">
          <div>
            <h2 className="text-sm font-semibold text-slate-800">Registros de pagamento</h2>
            <p className="text-xs text-slate-400">Pagamentos informados pela equipe. Confira PIX no extrato antes de validar.</p>
            {!souGestor && <p className="mt-1 text-xs text-slate-400">Só a gestão pode corrigir ou excluir um registro.</p>}
            {souGestor && (
              <p className="mt-1 text-xs text-slate-400">
                Excluir um registro apaga só o registro. Para desfazer um fechamento inteiro (comissões e estoque juntos), reabra ou exclua a comanda em Fechamentos.
              </p>
            )}
          </div>
          <p className="text-sm font-semibold text-slate-800">{formatBRL(total)}</p>
        </div>
        {!intervalo ? (
          <p className="p-4 text-sm text-slate-500">Escolha as datas do período.</p>
        ) : registros === null ? (
          <p className="p-4 text-sm text-slate-400">Carregando...</p>
        ) : registros.length === 0 ? (
          <p className="p-4 text-sm text-slate-500">Nenhum pagamento registrado no período.</p>
        ) : visiveis.length === 0 ? (
          <p className="p-4 text-sm text-slate-500">Nenhum pagamento de cliente com esse nome no período.</p>
        ) : (
          <>
          <ul className="divide-y divide-slate-100">
            {visiveis.slice(0, limite).map((r) =>
              editando?.id === r.id ? (
                <li key={r.id} className="flex flex-wrap items-center gap-3 bg-slate-50 p-4 text-sm">
                  <p className="font-medium text-slate-800">
                    {r.cliente.nome} <span className="font-normal text-slate-400">· {TIPO_LABEL[r.tipo]}</span>
                  </p>
                  <select
                    aria-label="Forma do registro"
                    value={editando.forma}
                    onChange={(e) => setEditando({ ...editando, forma: e.target.value as FormaPagamento })}
                    className="rounded border border-slate-300 bg-white px-2 py-1.5 text-xs"
                  >
                    <option value="dinheiro">Dinheiro</option>
                    <option value="cartao">Cartão</option>
                    <option value="pix">PIX</option>
                  </select>
                  <label className="flex items-center gap-1 text-xs text-slate-500">
                    R$
                    <input
                      aria-label="Valor do registro"
                      inputMode="decimal"
                      value={editando.valor}
                      onChange={(e) => setEditando({ ...editando, valor: e.target.value })}
                      className="w-24 rounded border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-800"
                    />
                  </label>
                  <select
                    aria-label="Status do registro"
                    value={editando.status}
                    onChange={(e) => setEditando({ ...editando, status: e.target.value as StatusPagamento })}
                    className="rounded border border-slate-300 bg-white px-2 py-1.5 text-xs"
                  >
                    <option value="confirmado">Confirmado</option>
                    <option value="aguardando_validacao">Aguardando validação</option>
                  </select>
                  <input
                    type="datetime-local"
                    aria-label="Data e hora do registro"
                    value={editando.registradoEm}
                    onChange={(e) => setEditando({ ...editando, registradoEm: e.target.value })}
                    className="rounded border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-800"
                  />
                  <div className="ml-auto flex items-center gap-2">
                    <button
                      onClick={() => setEditando(null)}
                      className="rounded border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-white"
                    >
                      Cancelar
                    </button>
                    <button
                      onClick={salvarEdicao}
                      disabled={salvando}
                      className="rounded bg-slate-800 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-700 disabled:opacity-50"
                    >
                      {salvando ? 'Salvando...' : 'Salvar'}
                    </button>
                  </div>
                </li>
              ) : (
                <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 p-4 text-sm">
                  <div>
                    <p className="font-medium text-slate-800">
                      {r.cliente.nome} <span className="font-normal text-slate-400">· {TIPO_LABEL[r.tipo]}</span>
                    </p>
                    <p className="text-xs text-slate-400">
                      {formatDataCurtaComAno(new Date(r.registradoEm))} às {formatHora(r.registradoEm)} · {FORMA_LABEL[r.forma]}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-3">
                    <span className="font-semibold text-slate-800">{formatBRL(Number(r.valor))}</span>
                    {r.status === 'aguardando_validacao' ? (
                      <button
                        onClick={() => validar(r.id)}
                        disabled={validandoId === r.id}
                        className="rounded bg-slate-800 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-700 disabled:opacity-50"
                      >
                        {validandoId === r.id ? 'Validando...' : 'Validar PIX'}
                      </button>
                    ) : (
                      <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-semibold uppercase text-emerald-700">
                        Confirmado
                      </span>
                    )}
                    {souGestor && (
                      <button
                        onClick={() =>
                          setEditando({
                            id: r.id,
                            forma: r.forma,
                            valor: String(Number(r.valor)),
                            status: r.status,
                            registradoEm: paraDataHoraLocal(r.registradoEm),
                          })
                        }
                        className="rounded border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                      >
                        Editar
                      </button>
                    )}
                    {souGestor && (
                      <button
                        onClick={() => excluir(r)}
                        className="rounded border border-red-200 px-3 py-1.5 text-xs font-medium text-red-600 hover:bg-red-50"
                      >
                        Excluir
                      </button>
                    )}
                  </div>
                </li>
              )
            )}
          </ul>
          <MostrarMais exibidas={limite} total={visiveis.length} onMais={() => setLimite((n) => n + LINHAS_POR_VEZ)} />
          </>
        )}
      </div>
    </>
  );
}
