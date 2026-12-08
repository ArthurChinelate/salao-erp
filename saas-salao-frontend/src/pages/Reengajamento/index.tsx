import { useEffect, useState } from 'react';
import { api } from '../../services/api';
import { buscaCombina, formatTelefone, formatEsperaDesde } from '../../utils/format';
import CampoBusca from '../../components/CampoBusca';
import { ClienteVencido, Prioridade, VencidosResponse } from './types';

// Same palette as the Dashboard's Reengajamento card.
const COR_PRIORIDADE: Record<Prioridade, string> = {
  alta: '#d03b3b',
  media: '#fab219',
  baixa: '#898781',
};

const ROTULO_PRIORIDADE: Record<Prioridade, string> = { alta: 'Alta', media: 'Média', baixa: 'Baixa' };

export const MENSAGEM_PADRAO =
  'Oi {nome}! Sentimos sua falta aqui no {salao} 💜 Já faz um tempinho desde seu último {servico}. Que tal agendar um horário esta semana?';

export function montarMensagem(modelo: string, cliente: ClienteVencido, salaoNome: string) {
  const primeiroNome = cliente.clienteNome.split(' ')[0];
  return modelo
    .split('{nome}').join(primeiroNome)
    .split('{servico}').join(cliente.servicoNome)
    .split('{salao}').join(salaoNome);
}

function soDigitos(telefone: string) {
  return telefone.replace(/\D/g, '');
}

// req. §5 "Reengajamento (CRM Ativo)" — tela de disparo. Não há integração
// com WhatsApp: "Enviar" abre o wa.me com a mensagem pronta e registra no
// sistema que o contato foi feito (mesmo padrão consultivo do PIX).
export default function Reengajamento() {
  const [dados, setDados] = useState<VencidosResponse | null>(null);
  const [salaoNome, setSalaoNome] = useState('salão');
  const [filtro, setFiltro] = useState<Prioridade | null>(null);
  const [ocultarContatados, setOcultarContatados] = useState(false);
  const [busca, setBusca] = useState('');
  const [modelo, setModelo] = useState(MENSAGEM_PADRAO);
  const [enviandoId, setEnviandoId] = useState<number | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [recarregar, setRecarregar] = useState(0);

  useEffect(() => {
    api.get<VencidosResponse>('/crm/vencidos').then((res) => setDados(res.data));
  }, [recarregar]);

  useEffect(() => {
    api
      .get<{ nome: string }>('/salao')
      .then((res) => setSalaoNome(res.data.nome))
      .catch(() => {});
  }, []);

  const inicioMes = new Date();
  inicioMes.setDate(1);
  inicioMes.setHours(0, 0, 0, 0);
  const contatadoEsteMes = (c: ClienteVencido) => c.ultimoContato !== null && new Date(c.ultimoContato) >= inicioMes;

  const clientes = dados?.clientes ?? [];
  const contagem = (p: Prioridade) => clientes.filter((c) => c.prioridade === p).length;
  // Busca por nome, serviço ou telefone (com ou sem máscara).
  const buscaDigitos = soDigitos(busca);
  const combinaBusca = (c: ClienteVencido) =>
    buscaCombina(busca, c.clienteNome, c.servicoNome) ||
    (buscaDigitos.length >= 3 && soDigitos(c.clienteTelefone).includes(buscaDigitos));
  const visiveis = clientes.filter(
    (c) =>
      (filtro === null || c.prioridade === filtro) && !(ocultarContatados && contatadoEsteMes(c)) && combinaBusca(c)
  );

  const chips: { label: string; valor: Prioridade | null; contagem: number }[] = [
    { label: 'Todos', valor: null, contagem: clientes.length },
    { label: 'Alta', valor: 'alta', contagem: contagem('alta') },
    { label: 'Média', valor: 'media', contagem: contagem('media') },
    { label: 'Baixa', valor: 'baixa', contagem: contagem('baixa') },
  ];

  const enviar = async (c: ClienteVencido) => {
    // Opened synchronously inside the click so popup blockers allow it.
    const texto = encodeURIComponent(montarMensagem(modelo, c, salaoNome));
    window.open(`https://wa.me/55${soDigitos(c.clienteTelefone)}?text=${texto}`, '_blank');

    setEnviandoId(c.clienteId);
    setErro(null);
    try {
      await api.post(`/crm/vencidos/${c.clienteId}/contato`);
      setRecarregar((n) => n + 1);
    } catch {
      setErro(`Não foi possível registrar o contato com ${c.clienteNome}. Tente novamente.`);
    } finally {
      setEnviandoId(null);
    }
  };

  return (
    <div className="p-4 sm:p-8">
      <h1 className="text-xl font-semibold text-slate-800">Reengajamento</h1>
      <p className="mt-1 text-sm text-slate-500">
        Clientes que passaram do prazo de retorno do último serviço. O envio abre o WhatsApp com a mensagem pronta —
        nada é enviado automaticamente.
      </p>

      <div className="mt-4 rounded-lg bg-white p-4 shadow-sm">
        <label htmlFor="modelo-mensagem" className="text-sm font-medium text-slate-600">
          Mensagem
        </label>
        <textarea
          id="modelo-mensagem"
          value={modelo}
          onChange={(e) => setModelo(e.target.value)}
          rows={3}
          className="mt-2 w-full rounded border border-slate-300 px-3 py-2 text-sm focus:border-slate-500 focus:outline-none"
        />
        <p className="mt-1 text-xs text-slate-400">
          Use {'{nome}'}, {'{servico}'} e {'{salao}'} — são substituídos para cada cliente.
        </p>
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-3">
        <div className="flex flex-wrap gap-1.5">
          {chips.map((chip) => (
            <button
              key={chip.label}
              onClick={() => setFiltro(chip.valor)}
              className={`rounded-full px-3 py-1.5 text-xs font-medium ${
                filtro === chip.valor ? 'bg-slate-800 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              {chip.label} ({chip.contagem})
            </button>
          ))}
        </div>
        <label className="flex items-center gap-2 text-sm text-slate-600">
          <input
            type="checkbox"
            checked={ocultarContatados}
            onChange={(e) => setOcultarContatados(e.target.checked)}
          />
          Ocultar já contatados este mês
        </label>
        <CampoBusca valor={busca} onChange={setBusca} placeholder="Buscar cliente, telefone ou serviço" className="w-full sm:w-72" />
        {dados && (
          <span className="ml-auto text-xs text-slate-400">
            {dados.mensagensEnviadasMes} mensagem(ns) enviada(s) este mês
          </span>
        )}
      </div>

      {erro && <p className="mt-3 rounded bg-red-50 px-3 py-2 text-sm text-red-700">{erro}</p>}

      <div className="mt-4 overflow-hidden rounded-lg bg-white shadow-sm">
        {dados === null ? (
          <p className="p-4 text-sm text-slate-400">Carregando...</p>
        ) : visiveis.length === 0 ? (
          <p className="p-4 text-sm text-slate-500">Nenhum cliente vencido{filtro || ocultarContatados || busca.trim() ? ' neste filtro' : ''}.</p>
        ) : (
          <ul className="divide-y divide-slate-100">
            {visiveis.map((c) => (
              <li key={c.clienteId} className="flex flex-wrap items-center gap-3 px-4 py-3">
                <span
                  className="h-2.5 w-2.5 shrink-0 rounded-full"
                  style={{ backgroundColor: COR_PRIORIDADE[c.prioridade] }}
                  title={`Prioridade ${ROTULO_PRIORIDADE[c.prioridade]}`}
                />
                <div className="min-w-0 flex-1">
                  <p className="font-medium text-slate-800">{c.clienteNome}</p>
                  <p className="text-xs text-slate-400">
                    {formatTelefone(c.clienteTelefone)} · {c.servicoNome} há {c.diasDesdeUltimaVisita} dias
                  </p>
                </div>
                <span className={`text-xs ${contatadoEsteMes(c) ? 'text-emerald-600' : 'text-slate-400'}`}>
                  {c.ultimoContato ? `Contatado ${formatEsperaDesde(c.ultimoContato)}` : 'Nunca contatado'}
                </span>
                <button
                  onClick={() => enviar(c)}
                  disabled={enviandoId === c.clienteId}
                  className="rounded bg-emerald-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
                >
                  {contatadoEsteMes(c) ? 'Enviar de novo' : 'Enviar WhatsApp'}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
