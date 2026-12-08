import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { api } from '../../services/api';
import { mensagemDeErro } from '../../utils/erro';

// Página aberta pelo link do WhatsApp (sem login): confirmar presença em um
// clique ou responder a pesquisa NPS de 0 a 10.

interface Info { tipo: 'lembrete' | 'nps' | 'retorno'; salao: string; slug: string | null; cliente: string; servico: string | null; inicio: string | null; confirmado: boolean; cancelado: boolean; notaNps: number | null }

export default function RespostaRegua() {
  const { token } = useParams();
  const [info, setInfo] = useState<Info | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [nota, setNota] = useState<number | null>(null);
  const [comentario, setComentario] = useState('');
  const [feito, setFeito] = useState<string | null>(null);

  useEffect(() => {
    api.get(`/public/r/${token}`).then((r) => setInfo(r.data)).catch((e) => setErro(mensagemDeErro(e, 'Link inválido ou expirado.')));
  }, [token]);

  const confirmar = async () => {
    try { await api.post(`/public/r/${token}/confirmar`); setFeito('Presença confirmada. Até logo!'); } catch (e) { setErro(mensagemDeErro(e, 'Não foi possível confirmar.')); }
  };
  const responder = async () => {
    if (nota === null) return;
    try { await api.post(`/public/r/${token}/nps`, { nota, comentario: comentario || undefined }); setFeito('Obrigado pela sua avaliação!'); } catch (e) { setErro(mensagemDeErro(e, 'Não foi possível registrar.')); }
  };

  const quando = info?.inicio ? new Date(info.inicio).toLocaleString('pt-BR', { weekday: 'long', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '';

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-100 p-4">
      <div className="w-full max-w-md rounded-xl bg-white p-6 text-center shadow">
        {erro && <p className="text-red-600">{erro}</p>}
        {!erro && !info && <p className="text-slate-400">Carregando...</p>}
        {info && <p className="mb-1 text-sm uppercase tracking-wide text-slate-400">{info.salao}</p>}
        {feito && <p className="mt-2 text-lg font-semibold text-emerald-700">{feito}</p>}
        {info && !feito && info.tipo === 'lembrete' && (
          <>
            <h1 className="text-xl font-semibold text-slate-800">Olá, {info.cliente}!</h1>
            <p className="mt-2 text-slate-600">{info.servico} · {quando}</p>
            {info.cancelado ? <p className="mt-4 text-red-600">Este horário foi cancelado.</p> : info.confirmado ? <p className="mt-4 font-medium text-emerald-700">Presença já confirmada.</p> : (
              <button onClick={confirmar} className="mt-5 w-full rounded-lg bg-emerald-600 py-3 text-lg font-semibold text-white hover:bg-emerald-500">Confirmar presença</button>
            )}
            {info.slug && <a href={`/s/${info.slug}`} className="mt-4 block text-sm text-slate-500 underline">Precisa remarcar? Fale com o salão</a>}
          </>
        )}
        {info && !feito && info.tipo === 'nps' && (
          info.notaNps !== null ? <p className="mt-2 text-emerald-700">Você já respondeu (nota {info.notaNps}). Obrigado!</p> : (
            <>
              <h1 className="text-lg font-semibold text-slate-800">{info.cliente}, de 0 a 10, quanto você nos indicaria a uma amiga?</h1>
              <div className="mt-4 grid grid-cols-11 gap-1">
                {Array.from({ length: 11 }, (_, n) => (
                  <button key={n} onClick={() => setNota(n)} aria-pressed={nota === n} className={`rounded py-2 text-sm font-semibold ${nota === n ? 'bg-slate-800 text-white' : n <= 6 ? 'bg-red-50 text-red-700' : n <= 8 ? 'bg-amber-50 text-amber-700' : 'bg-emerald-50 text-emerald-700'}`}>{n}</button>
                ))}
              </div>
              <textarea value={comentario} onChange={(e) => setComentario(e.target.value)} placeholder="Quer contar mais? (opcional)" rows={3} className="mt-4 w-full rounded border border-slate-300 p-2 text-sm" />
              <button onClick={responder} disabled={nota === null} className="mt-3 w-full rounded-lg bg-slate-800 py-3 font-semibold text-white disabled:opacity-40">Enviar</button>
            </>
          )
        )}
        {info && !feito && info.tipo === 'retorno' && info.slug && (
          <a href={`/s/${info.slug}`} className="mt-4 inline-block rounded-lg bg-slate-800 px-5 py-3 font-semibold text-white">Agendar meu horário</a>
        )}
      </div>
    </div>
  );
}
