import { FormEvent, useEffect, useRef, useState } from 'react';
import { api } from '../../services/api';

interface Bolha {
  de: 'cliente' | 'bot';
  texto: string;
}

// "Testar o bot": chat with the real booking dialog as if from a client's
// phone, without the Meta connection. Bookings it makes are real.
export default function SimuladorBot() {
  const [telefone, setTelefone] = useState('11 90000-0000');
  const [nome, setNome] = useState('Cliente Teste');
  const [texto, setTexto] = useState('');
  const [bolhas, setBolhas] = useState<Bolha[]>([]);
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const chatRef = useRef<HTMLDivElement>(null);

  // Keep the newest message in view, like a chat app.
  useEffect(() => {
    chatRef.current?.scrollTo?.({ top: chatRef.current.scrollHeight });
  }, [bolhas]);

  const enviar = async (e: FormEvent) => {
    e.preventDefault();
    const mensagem = texto.trim();
    if (!mensagem) return;
    setEnviando(true);
    setErro(null);
    setBolhas((b) => [...b, { de: 'cliente', texto: mensagem }]);
    setTexto('');
    try {
      const res = await api.post<{ respostas: string[] }>('/whatsapp/simular', { telefone, nome, texto: mensagem });
      setBolhas((b) => [...b, ...res.data.respostas.map((r): Bolha => ({ de: 'bot', texto: r }))]);
    } catch (e: any) {
      setErro(e?.response?.data?.error ?? 'Não foi possível falar com o bot.');
    } finally {
      setEnviando(false);
    }
  };

  return (
    <div className="mt-6 border-t border-slate-100 pt-4">
      <p className="text-sm font-medium text-slate-700">Testar o bot</p>
      <p className="mt-1 text-xs text-slate-500">
        Converse como se fosse uma cliente. Funciona mesmo sem a conexão com a Meta. Os agendamentos feitos aqui
        entram de verdade na agenda.
      </p>

      <div className="mt-3 flex flex-wrap gap-3">
        <label className="text-xs font-medium text-slate-600">
          Telefone da cliente
          <input
            value={telefone}
            onChange={(e) => setTelefone(e.target.value)}
            className="mt-1 block w-44 rounded border border-slate-300 px-2 py-1 text-sm"
          />
        </label>
        <label className="text-xs font-medium text-slate-600">
          Nome no WhatsApp
          <input
            value={nome}
            onChange={(e) => setNome(e.target.value)}
            className="mt-1 block w-44 rounded border border-slate-300 px-2 py-1 text-sm"
          />
        </label>
      </div>

      <div
        ref={chatRef}
        className="rolagem mt-3 flex max-h-96 min-h-24 flex-col gap-2 overflow-y-auto rounded bg-[#efeae2] p-3"
        aria-live="polite"
      >
        {bolhas.length === 0 && <p className="text-center text-xs text-slate-500">Mande um "oi" para começar.</p>}
        {bolhas.map((b, i) => (
          <p
            key={i}
            className={`max-w-[85%] whitespace-pre-line rounded-lg px-3 py-2 text-sm shadow-sm ${
              b.de === 'cliente' ? 'self-end bg-[#d9fdd3] text-slate-800' : 'self-start bg-white text-slate-800'
            }`}
          >
            {b.texto}
          </p>
        ))}
      </div>

      <form onSubmit={enviar} className="mt-2 flex gap-2">
        <input
          value={texto}
          onChange={(e) => setTexto(e.target.value)}
          placeholder="Mensagem"
          aria-label="Mensagem para o bot"
          className="flex-1 rounded border border-slate-300 px-3 py-2 text-sm focus:border-slate-500 focus:outline-none"
        />
        <button
          type="submit"
          disabled={enviando || !texto.trim()}
          className="rounded bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-500 disabled:opacity-50"
        >
          Enviar
        </button>
      </form>
      {erro && <p className="mt-1 text-sm text-red-600">{erro}</p>}
    </div>
  );
}
