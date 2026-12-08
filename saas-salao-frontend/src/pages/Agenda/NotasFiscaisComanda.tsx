import { useEffect, useState } from 'react';
import { api } from '../../services/api';
import { useAuth } from '../../contexts/AuthContext';
import { formatBRL } from '../../utils/format';
import { DadosCupomNfse, imprimirHtml, montarCupomNfse } from '../../utils/impressaoTermica';

// NFS-e de uma comanda fechada. A emissão entra numa fila: o servidor assina,
// manda para a Sefin Nacional e a nota aparece aqui como autorizada (ou com o
// motivo da recusa) em alguns segundos.

export interface NotaFiscal {
  id: number;
  status: 'pendente' | 'processando' | 'assinada' | 'autorizada' | 'rejeitada' | 'cancelada' | 'contingencia' | 'erro';
  ambiente: 'homologacao' | 'producao';
  numeroDps: number | null;
  numeroNfse: string | null;
  chave: string | null;
  codigoTributacaoNacional: string | null;
  valor: number | null;
  motivo: string | null;
}

const STATUS: Record<NotaFiscal['status'], { rotulo: string; classe: string }> = {
  pendente: { rotulo: 'Na fila', classe: 'bg-slate-100 text-slate-600' },
  processando: { rotulo: 'Enviando', classe: 'bg-slate-100 text-slate-600' },
  assinada: { rotulo: 'Assinada', classe: 'bg-slate-100 text-slate-600' },
  autorizada: { rotulo: 'Autorizada', classe: 'bg-emerald-100 text-emerald-700' },
  rejeitada: { rotulo: 'Recusada', classe: 'bg-red-100 text-red-700' },
  cancelada: { rotulo: 'Cancelada', classe: 'bg-slate-200 text-slate-600' },
  contingencia: { rotulo: 'Contingência', classe: 'bg-amber-100 text-amber-700' },
  erro: { rotulo: 'Erro no envio', classe: 'bg-amber-100 text-amber-700' },
};

const EM_ANDAMENTO = ['pendente', 'processando'];

const mensagemDeErro = (err: any, padrao: string) => err?.response?.data?.error ?? padrao;

export default function NotasFiscaisComanda({ comandaId }: { comandaId: number }) {
  const papel = useAuth().usuario?.papel;
  const souGestor = papel === 'gestor';
  const [notas, setNotas] = useState<NotaFiscal[] | null>(null);
  const [ambienteAtual, setAmbienteAtual] = useState<NotaFiscal['ambiente']>('homologacao');
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [cancelando, setCancelando] = useState<number | null>(null);
  const [motivo, setMotivo] = useState<'1' | '2' | '9'>('1');
  const [justificativa, setJustificativa] = useState('');

  const carregar = () =>
    api
      .get<{ notas: NotaFiscal[]; ambienteAtual?: NotaFiscal['ambiente'] }>('/fiscal/notas', { params: { comandaId } })
      .then((res) => {
        setNotas(res.data?.notas ?? []);
        setAmbienteAtual(res.data?.ambienteAtual ?? 'homologacao');
      })
      .catch(() => setNotas([]));

  const podeVer = papel === 'gestor' || papel === 'recepcao';
  useEffect(() => {
    if (podeVer) carregar();
  }, [comandaId, podeVer]);

  // Enquanto houver nota na fila, confere a cada 4 s.
  const andando = (notas ?? []).some((n) => EM_ANDAMENTO.includes(n.status));
  useEffect(() => {
    if (!andando) return;
    const t = setInterval(carregar, 4000);
    return () => clearInterval(t);
  }, [andando, comandaId]);

  if (!podeVer) return null;
  if (notas === null) return null;

  // Só bloqueia nova emissão a nota viva do ambiente atual: a de teste não
  // impede a nota real da mesma comanda.
  const doAmbiente = notas.filter((n) => n.ambiente === ambienteAtual);
  const viva = doAmbiente.some((n) => !['rejeitada', 'erro', 'cancelada'].includes(n.status));

  const acao = async (fn: () => Promise<unknown>, padrao: string) => {
    setOcupado(true);
    setErro(null);
    try {
      await fn();
      await carregar();
      return true;
    } catch (err) {
      setErro(mensagemDeErro(err, padrao));
      return false;
    } finally {
      setOcupado(false);
    }
  };

  const emitir = () => acao(() => api.post(`/fiscal/comandas/${comandaId}/nfse`), 'Não foi possível emitir a nota.');

  const baixar = async (n: NotaFiscal, formato: 'xml' | 'pdf') => {
    try {
      const res = await api.get(`/fiscal/notas/${n.id}/${formato}`, { responseType: 'blob' });
      const url = URL.createObjectURL(res.data as Blob);
      const a = document.createElement('a');
      a.href = url;
      a.download =
        formato === 'pdf'
          ? `DANFSe-${n.numeroNfse ?? n.id}.pdf`
          : n.chave
            ? `NFSe-${n.chave}.xml`
            : `nota-${n.id}.xml`;
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      setErro(formato === 'pdf' ? 'Não foi possível gerar o PDF.' : 'Não foi possível baixar o XML.');
    }
  };

  const imprimir = async (n: NotaFiscal) => {
    try {
      const res = await api.get<DadosCupomNfse>(`/fiscal/notas/${n.id}/impressao`);
      imprimirHtml(montarCupomNfse(res.data));
    } catch (err) {
      setErro(mensagemDeErro(err, 'Não foi possível preparar a impressão.'));
    }
  };

  const cancelar = async (n: NotaFiscal) => {
    const ok = await acao(
      () => api.post(`/fiscal/notas/${n.id}/cancelar`, { motivo, justificativa }),
      'Não foi possível cancelar a nota.'
    );
    if (ok) {
      setCancelando(null);
      setJustificativa('');
    }
  };

  return (
    <div className="mt-4 border-t border-slate-100 pt-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs font-medium text-slate-500">Nota fiscal de serviço</p>
        {!viva && (
          <button
            type="button"
            onClick={emitir}
            disabled={ocupado}
            className="rounded bg-slate-800 px-3 py-1 text-xs font-medium text-white hover:bg-slate-700 disabled:opacity-50"
          >
            {ocupado ? 'Emitindo...' : doAmbiente.length ? 'Emitir de novo' : 'Emitir NFS-e'}
          </button>
        )}
      </div>

      {notas.length === 0 && <p className="mt-1 text-xs text-slate-400">Nenhuma nota emitida para esta comanda.</p>}

      <ul className="mt-2 space-y-2">
        {notas.map((n) => (
          <li key={n.id} className="rounded border border-slate-200 p-2 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-slate-700">
                {n.numeroNfse ? `NFS-e nº ${n.numeroNfse}` : `DPS nº ${n.numeroDps}`}
                {n.valor !== null && ` · ${formatBRL(n.valor)}`}
                {n.ambiente === 'homologacao' && <span className="ml-1 text-slate-400">(teste)</span>}
              </span>
              <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${STATUS[n.status].classe}`}>
                {STATUS[n.status].rotulo}
              </span>
            </div>
            {n.motivo && (
              <p className={`mt-1 ${n.status === 'autorizada' ? 'text-slate-400' : 'text-red-600'}`}>{n.motivo}</p>
            )}
            <div className="mt-1.5 flex flex-wrap gap-3">
              {(n.status === 'autorizada' || (n.status === 'cancelada' && n.chave)) && (
                <button type="button" onClick={() => baixar(n, 'pdf')} className="font-medium text-slate-600 hover:underline">
                  Baixar PDF
                </button>
              )}
              {(n.status === 'autorizada' || (n.status === 'cancelada' && n.chave)) && (
                <button type="button" onClick={() => imprimir(n)} className="font-medium text-slate-600 hover:underline">
                  Imprimir (80 mm)
                </button>
              )}
              {n.status !== 'pendente' && (
                <button type="button" onClick={() => baixar(n, 'xml')} className="font-medium text-slate-600 hover:underline">
                  Baixar XML
                </button>
              )}
              {souGestor && n.status === 'erro' && (
                <button
                  type="button"
                  onClick={() => acao(() => api.post(`/fiscal/notas/${n.id}/reenviar`), 'Não foi possível reenviar.')}
                  disabled={ocupado}
                  className="font-medium text-slate-600 hover:underline"
                >
                  Tentar de novo
                </button>
              )}
              {souGestor && n.status === 'autorizada' && cancelando !== n.id && (
                <button type="button" onClick={() => setCancelando(n.id)} className="font-medium text-red-600 hover:underline">
                  Cancelar nota
                </button>
              )}
            </div>
            {cancelando === n.id && (
              <div className="mt-2 space-y-2 rounded bg-slate-50 p-2">
                <select
                  value={motivo}
                  onChange={(e) => setMotivo(e.target.value as '1' | '2' | '9')}
                  aria-label="Motivo do cancelamento"
                  className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                >
                  <option value="1">Erro na emissão</option>
                  <option value="2">Serviço não prestado</option>
                  <option value="9">Outros</option>
                </select>
                <textarea
                  value={justificativa}
                  onChange={(e) => setJustificativa(e.target.value)}
                  placeholder="Justificativa (mínimo de 15 caracteres)"
                  rows={2}
                  className="w-full rounded border border-slate-300 px-2 py-1 text-xs"
                />
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => cancelar(n)}
                    disabled={ocupado || justificativa.trim().length < 15}
                    className="rounded bg-red-600 px-3 py-1 text-xs font-medium text-white hover:bg-red-700 disabled:opacity-50"
                  >
                    {ocupado ? 'Cancelando...' : 'Confirmar cancelamento'}
                  </button>
                  <button type="button" onClick={() => setCancelando(null)} className="text-xs text-slate-500 hover:underline">
                    Voltar
                  </button>
                </div>
              </div>
            )}
          </li>
        ))}
      </ul>
      {erro && <p className="mt-2 text-xs text-red-600">{erro}</p>}
    </div>
  );
}
