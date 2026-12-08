import { useEffect, useRef, useState } from 'react';
import { api } from '../../services/api';
import { formatEsperaDesde } from '../../utils/format';
import SimuladorBot from './SimuladorBot';

interface InstanciaWhatsapp {
  telefone: string | null;
  conectado: boolean;
  atualizadoEm: string | null;
  botAtivo: boolean;
  phoneNumberId: string | null;
  tokenConfigurado: boolean;
}

const WEBHOOK_URL = `${import.meta.env.VITE_API_URL ?? 'http://localhost:3333/api'}/webhooks/whatsapp`;

// req. §5 "Resolução Rápida". The gestor records the instance's number and
// connection state (the Dashboard's "Saúde do bot" card reads it) and
// connects the salão's number to the booking bot via the WhatsApp Business
// Cloud API. Reached via that card's "Configurar" (#whatsapp).
export default function WhatsappSection() {
  const [instancia, setInstancia] = useState<InstanciaWhatsapp | null>(null);
  // The token is write-only: blank = keep whatever is saved.
  const [novoToken, setNovoToken] = useState('');
  const [salvando, setSalvando] = useState(false);
  const [mensagem, setMensagem] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    api.get<InstanciaWhatsapp>('/whatsapp').then((res) => setInstancia(res.data));
  }, []);

  useEffect(() => {
    if (instancia && window.location.hash === '#whatsapp') {
      ref.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
    }
  }, [instancia !== null]);

  const salvar = async (extra: { accessToken?: string } = {}) => {
    if (!instancia) return;
    setSalvando(true);
    setMensagem(null);
    try {
      const res = await api.put<InstanciaWhatsapp>('/whatsapp', {
        telefone: instancia.telefone,
        conectado: instancia.conectado,
        botAtivo: instancia.botAtivo,
        phoneNumberId: instancia.phoneNumberId,
        ...(novoToken.trim() ? { accessToken: novoToken.trim() } : {}),
        ...extra,
      });
      setInstancia(res.data);
      setNovoToken('');
      setMensagem('Configuração do WhatsApp salva.');
    } catch (e: any) {
      setMensagem(e?.response?.data?.error ?? 'Não foi possível salvar. Tente novamente.');
    } finally {
      setSalvando(false);
    }
  };

  const inputClass =
    'mt-1 w-full max-w-sm rounded border border-slate-300 px-3 py-2 text-sm focus:border-slate-500 focus:outline-none';

  return (
    <div id="whatsapp" ref={ref} className="max-w-2xl scroll-mt-8 rounded-lg bg-white p-5 shadow-sm">
      <p className="text-sm font-medium text-slate-700">WhatsApp do bot</p>
      <p className="mt-1 text-xs text-slate-500">
        O bot responde as clientes no WhatsApp do salão e agenda os serviços sozinho, respeitando o horário de
        funcionamento e o de cada profissional. Quando não consegue resolver, ele passa a conversa para Atendimentos.
      </p>

      {instancia === null ? (
        <p className="mt-4 text-sm text-slate-400">Carregando...</p>
      ) : (
        <>
          <label className="mt-4 flex items-center gap-2 text-sm font-medium text-slate-700">
            <input
              type="checkbox"
              checked={instancia.botAtivo}
              onChange={(e) => setInstancia({ ...instancia, botAtivo: e.target.checked })}
            />
            Bot responde automaticamente
          </label>
          <p className="ml-6 text-xs text-slate-500">
            Desligado, toda mensagem nova vai direto para a fila de Atendimentos, sem resposta automática.
          </p>

          <label className="mt-4 block text-sm font-medium text-slate-600">
            Número vinculado
            <input
              type="tel"
              value={instancia.telefone ?? ''}
              onChange={(e) => setInstancia({ ...instancia, telefone: e.target.value })}
              placeholder="+55 11 91234-5678"
              className={inputClass}
            />
          </label>

          <fieldset className="mt-4">
            <legend className="text-sm font-medium text-slate-600">Status</legend>
            <div className="mt-1 flex gap-4 text-sm text-slate-700">
              <label className="flex items-center gap-2">
                <input
                  type="radio"
                  name="status-whatsapp"
                  checked={instancia.conectado}
                  onChange={() => setInstancia({ ...instancia, conectado: true })}
                />
                Conectado
              </label>
              <label className="flex items-center gap-2">
                <input
                  type="radio"
                  name="status-whatsapp"
                  checked={!instancia.conectado}
                  onChange={() => setInstancia({ ...instancia, conectado: false })}
                />
                Desconectado
              </label>
            </div>
            <p className="mt-1 text-xs text-slate-500">
              Informado manualmente; aparece no card "Saúde do bot" do painel.
            </p>
          </fieldset>

          <details className="mt-4 rounded border border-slate-200 p-3">
            <summary className="cursor-pointer text-sm font-medium text-slate-600">
              Conexão com a Meta (WhatsApp Business Cloud API)
            </summary>
            <p className="mt-2 text-xs text-slate-500">
              No painel de desenvolvedores da Meta, cadastre a URL de webhook abaixo e assine o campo "messages".
              Depois copie o Phone number ID e o token de acesso do número do salão.
            </p>
            <p className="mt-2 break-all rounded bg-slate-50 px-2 py-1 font-mono text-xs text-slate-600">{WEBHOOK_URL}</p>
            <label className="mt-3 block text-sm font-medium text-slate-600">
              Phone number ID
              <input
                value={instancia.phoneNumberId ?? ''}
                onChange={(e) => setInstancia({ ...instancia, phoneNumberId: e.target.value })}
                placeholder="123456789012345"
                className={inputClass}
              />
            </label>
            <label className="mt-3 block text-sm font-medium text-slate-600">
              Token de acesso
              <input
                type="password"
                value={novoToken}
                onChange={(e) => setNovoToken(e.target.value)}
                placeholder={instancia.tokenConfigurado ? 'Token salvo (deixe em branco para manter)' : 'Cole o token aqui'}
                autoComplete="off"
                className={inputClass}
              />
            </label>
            {instancia.tokenConfigurado && (
              <button
                onClick={() => salvar({ accessToken: '' })}
                disabled={salvando}
                className="mt-2 text-xs text-red-600 hover:underline disabled:opacity-50"
              >
                Remover token salvo
              </button>
            )}
          </details>

          {instancia.atualizadoEm && (
            <p className="mt-3 text-xs text-slate-400">Última atualização {formatEsperaDesde(instancia.atualizadoEm)}</p>
          )}

          <div className="mt-4 flex items-center gap-3">
            <button
              onClick={() => salvar()}
              disabled={salvando}
              className="rounded bg-slate-800 px-4 py-2 text-sm font-medium text-white hover:bg-slate-700 disabled:opacity-50"
            >
              {salvando ? 'Salvando...' : 'Salvar'}
            </button>
            {mensagem && <span className="text-sm text-slate-500">{mensagem}</span>}
          </div>

          <SimuladorBot />
        </>
      )}
    </div>
  );
}
