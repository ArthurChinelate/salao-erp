import { useState } from 'react';
import { api } from '../../services/api';
import { formatBRL, formatHora, formatDataCurta, formatTelefone, formatTempoEspera } from '../../utils/format';
import { Conversa, ConversaDetalhe } from './types';

interface Props {
  conversa: Conversa;
  onAssumido: () => void;
  onResolvido: () => void;
  onDevolvido: () => void;
  // Opens the Agenda's "Novo agendamento" for this client, as a WhatsApp booking.
  onAgendar?: () => void;
}

const NATUREZA_INFO: Record<string, { label: string; emoji: string; cor: string }> = {
  reclamacao: { label: 'RECLAMAÇÃO', emoji: '🔴', cor: '#d03b3b' },
  impasse: { label: 'IMPASSE', emoji: '🔵', cor: '#2a78d6' },
  outros: { label: 'OUTROS', emoji: '⚪', cor: '#898781' },
};
const GRAVIDADE_INFO: Record<string, { label: string; emoji: string; cor: string }> = {
  critico: { label: 'CRÍTICO', emoji: '🔥', cor: '#d03b3b' },
  medio: { label: 'MÉDIO', emoji: '➖', cor: '#fab219' },
  baixo: { label: 'BAIXO', emoji: '➖', cor: '#898781' },
};

function iniciais(nome: string) {
  return nome.split(' ').filter(Boolean).slice(0, 2).map((p) => p[0].toUpperCase()).join('');
}

function soDigitos(telefone: string) {
  return telefone.replace(/\D/g, '');
}

export default function ConversaCard({ conversa, onAssumido, onResolvido, onDevolvido, onAgendar }: Props) {
  const [expandido, setExpandido] = useState(false);
  const [detalhe, setDetalhe] = useState<ConversaDetalhe | null>(null);
  const [carregandoDetalhe, setCarregandoDetalhe] = useState(false);
  const [processando, setProcessando] = useState(false);

  const natureza = conversa.natureza ? NATUREZA_INFO[conversa.natureza] : null;
  const gravidade = conversa.gravidade ? GRAVIDADE_INFO[conversa.gravidade] : null;

  const toggleExpandir = () => {
    const abrir = !expandido;
    setExpandido(abrir);
    if (abrir && !detalhe) {
      setCarregandoDetalhe(true);
      api
        .get<ConversaDetalhe>(`/conversas/${conversa.id}`)
        .then((res) => setDetalhe(res.data))
        .finally(() => setCarregandoDetalhe(false));
    }
  };

  const assumir = async () => {
    setProcessando(true);
    try {
      await api.put(`/conversas/${conversa.id}/assumir`);
      window.open(`https://wa.me/55${soDigitos(conversa.cliente.telefone)}`, '_blank');
      onAssumido();
    } finally {
      setProcessando(false);
    }
  };

  const resolver = async () => {
    setProcessando(true);
    try {
      await api.put(`/conversas/${conversa.id}/resolver`);
      onResolvido();
    } finally {
      setProcessando(false);
    }
  };

  const devolver = async () => {
    setProcessando(true);
    try {
      await api.put(`/conversas/${conversa.id}/devolver-bot`);
      onDevolvido();
    } finally {
      setProcessando(false);
    }
  };

  return (
    <div className="rounded-lg bg-white shadow-sm">
      <div className="flex flex-wrap items-center gap-3 p-4">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-slate-700 text-sm font-semibold text-white">
          {iniciais(conversa.cliente.nome)}
        </span>

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <p className="font-medium text-slate-800">{conversa.cliente.nome}</p>
            {natureza && (
              <span
                className="rounded-full px-2 py-0.5 text-[10px] font-semibold text-white"
                style={{ backgroundColor: natureza.cor }}
              >
                {natureza.emoji} {natureza.label}
              </span>
            )}
            {gravidade && (
              <span
                className="rounded-full px-2 py-0.5 text-[10px] font-semibold text-white"
                style={{ backgroundColor: gravidade.cor }}
              >
                {gravidade.emoji} {gravidade.label}
              </span>
            )}
          </div>
          <p className="text-xs text-slate-400">{formatTelefone(conversa.cliente.telefone)}</p>
          {conversa.motivo && (
            <p className="mt-1 font-mono text-xs text-slate-500">{conversa.motivo}</p>
          )}
          <p className="mt-0.5 text-xs text-slate-400">
            {conversa.totalAgendamentos} agendamento(s) · {conversa.totalMensagens} mensagem(ns)
          </p>
        </div>

        <div className="shrink-0 text-right">
          <p className="text-lg font-semibold text-slate-800">{formatTempoEspera(conversa.ultimaMensagemEm)}</p>
          <p className="text-[10px] font-medium uppercase text-slate-400">Em espera</p>
        </div>

        <button onClick={toggleExpandir} className="shrink-0 px-1 text-slate-400 hover:text-slate-700">
          {expandido ? '▲' : '▼'}
        </button>
      </div>

      <div className="flex gap-2 border-t border-slate-100 px-4 py-2.5">
        <button
          onClick={assumir}
          disabled={processando}
          className="rounded bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
        >
          WhatsApp
        </button>
        {onAgendar && (
          <button
            onClick={onAgendar}
            disabled={processando}
            className="rounded border border-emerald-600 px-3 py-1.5 text-xs font-medium text-emerald-700 hover:bg-emerald-50 disabled:opacity-50"
          >
            Agendar
          </button>
        )}
        <button
          onClick={resolver}
          disabled={processando}
          className="rounded bg-slate-800 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-700 disabled:opacity-50"
        >
          Resolver
        </button>
        <button
          onClick={devolver}
          disabled={processando}
          className="rounded border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 disabled:opacity-50"
        >
          Devolver ao bot
        </button>
      </div>

      {expandido && (
        <div className="border-t border-slate-100 p-4">
          {carregandoDetalhe ? (
            <p className="text-xs text-slate-400">Carregando...</p>
          ) : detalhe ? (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div>
                <p className="text-xs font-medium text-slate-500">Próximos agendamentos</p>
                {detalhe.proximosAgendamentos.length === 0 ? (
                  <p className="mt-1 text-xs text-slate-400">Nenhum agendamento futuro.</p>
                ) : (
                  <ul className="mt-1.5 space-y-1.5">
                    {detalhe.proximosAgendamentos.map((a) => (
                      <li key={a.id} className="text-xs text-slate-600">
                        <span className="font-medium">{formatDataCurta(new Date(a.inicio))} {formatHora(a.inicio)}</span>{' '}
                        — {a.servicoNome} com {a.profissionalNome} · {formatBRL(Number(a.valor))}{' '}
                        <span className="uppercase text-slate-400">{a.status}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div>
                <p className="text-xs font-medium text-slate-500">Últimas mensagens</p>
                <div className="mt-1.5 space-y-1.5">
                  {detalhe.mensagens.map((m, i) => (
                    <div
                      key={i}
                      className={`max-w-[85%] rounded px-2 py-1.5 text-xs ${
                        m.remetente === 'cliente' ? 'bg-slate-100 text-slate-700' : 'ml-auto bg-blue-50 text-blue-800'
                      }`}
                    >
                      {m.texto}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}
