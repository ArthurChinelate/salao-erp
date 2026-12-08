import { useCallback, useEffect, useState } from 'react';
import { api } from '../../services/api';
import { useAuth } from '../../contexts/AuthContext';
import { formatBRL } from '../../utils/format';
import { mensagemDeErro } from '../../utils/erro';
import { Card, Erro, Pagina, Tabela, btnCls, btnSecCls, dataBR, inputCls } from '../../components/erp/ui';

// Clube de assinatura: plano com N sessões por mês, mensalidade recorrente
// e bloqueio automático do uso quando a cliente fica inadimplente além da
// carência. A cobrança é registrada aqui (sem gateway); a baixa reativa.

interface Plano { id: number; nome: string; servicoNome: string; sessoesPorCiclo: number; valorMensal: number; diasCarencia: number; ativo: boolean; assinantes: number }
interface Assinatura { id: number; clienteNome: string; planoNome: string; status: string; formaCobranca: string; diaVencimento: number; proximaCobranca: string; sessoesPorCiclo: number; sessoesUsadasNoMes: number; emAberto: number }
interface Cobranca { id: number; competencia: string; vencimento: string; valor: number; status: string; pagaEm: string | null; forma: string | null }

const COR: Record<string, string> = { ativa: 'text-emerald-700', inadimplente: 'text-amber-700', bloqueada: 'text-red-600', cancelada: 'text-slate-400' };

export default function Assinaturas() {
  const { usuario } = useAuth();
  const gestor = usuario?.papel === 'gestor';
  const [planos, setPlanos] = useState<Plano[]>([]);
  const [assinaturas, setAssinaturas] = useState<Assinatura[]>([]);
  const [servicos, setServicos] = useState<{ id: number; nome_mostra: string; tipo: string }[]>([]);
  const [clientes, setClientes] = useState<{ id: number; nome: string }[]>([]);
  const [novoPlano, setNovoPlano] = useState({ nome: '', servicoId: '', sessoesPorCiclo: '4', valorMensal: '', diasCarencia: '5' });
  const [nova, setNova] = useState({ clienteId: '', planoId: '', formaCobranca: 'pix', diaVencimento: '10' });
  const [cobrancas, setCobrancas] = useState<{ assinatura: Assinatura; itens: Cobranca[] } | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  const carregar = useCallback(() => {
    api.get('/assinaturas/planos').then((r) => setPlanos(r.data)).catch((e) => setErro(mensagemDeErro(e, 'Falha.')));
    api.get('/assinaturas').then((r) => setAssinaturas(r.data)).catch(() => {});
  }, []);
  useEffect(() => {
    carregar();
    api.get('/servicos').then((r) => setServicos(r.data.filter((s: { tipo: string }) => s.tipo === 'servico'))).catch(() => {});
    api.get('/clientes').then((r) => setClientes(r.data)).catch(() => {});
  }, [carregar]);

  const criarPlano = async () => {
    try {
      await api.post('/assinaturas/planos', { nome: novoPlano.nome, servicoId: Number(novoPlano.servicoId), sessoesPorCiclo: Number(novoPlano.sessoesPorCiclo), valorMensal: Number(novoPlano.valorMensal.replace(',', '.')), diasCarencia: Number(novoPlano.diasCarencia) });
      setNovoPlano({ ...novoPlano, nome: '', valorMensal: '' });
      carregar();
    } catch (e) { setErro(mensagemDeErro(e, 'Falha ao criar plano.')); }
  };
  const assinar = async () => {
    try {
      await api.post('/assinaturas', { clienteId: Number(nova.clienteId), planoId: Number(nova.planoId), formaCobranca: nova.formaCobranca, diaVencimento: Number(nova.diaVencimento) });
      setNova({ ...nova, clienteId: '' });
      carregar();
    } catch (e) { setErro(mensagemDeErro(e, 'Falha ao assinar.')); }
  };
  const cancelar = async (a: Assinatura) => {
    if (!window.confirm(`Cancelar a assinatura de ${a.clienteNome}?`)) return;
    try { await api.delete(`/assinaturas/${a.id}`); carregar(); } catch (e) { setErro(mensagemDeErro(e, 'Falha ao cancelar.')); }
  };
  const verCobrancas = async (a: Assinatura) => {
    try { const r = await api.get(`/assinaturas/${a.id}/cobrancas`); setCobrancas({ assinatura: a, itens: r.data }); } catch (e) { setErro(mensagemDeErro(e, 'Falha.')); }
  };
  const pagar = async (c: Cobranca) => {
    try { await api.put(`/assinaturas/cobrancas/${c.id}/pagar`, { forma: cobrancas?.assinatura.formaCobranca ?? 'pix' }); carregar(); if (cobrancas) verCobrancas(cobrancas.assinatura); } catch (e) { setErro(mensagemDeErro(e, 'Falha na baixa.')); }
  };
  const processar = async () => {
    try { await api.post('/assinaturas/processar', {}); carregar(); } catch (e) { setErro(mensagemDeErro(e, 'Falha.')); }
  };

  return (
    <Pagina titulo="Assinaturas e clube" subtitulo="Planos mensais com sessões, cobrança recorrente e bloqueio automático por inadimplência." acoes={gestor && <button className={btnSecCls} onClick={processar}>Rodar cobranças agora</button>}>
      <Erro msg={erro} />
      {gestor && (
        <Card titulo="Novo plano">
          <div className="flex flex-wrap gap-2 text-sm">
            <input placeholder="Nome (ex.: Escova ilimitada)" value={novoPlano.nome} onChange={(e) => setNovoPlano({ ...novoPlano, nome: e.target.value })} className={`${inputCls} flex-1`} aria-label="Nome do plano" />
            <select value={novoPlano.servicoId} onChange={(e) => setNovoPlano({ ...novoPlano, servicoId: e.target.value })} className={inputCls} aria-label="Serviço"><option value="">Serviço...</option>{servicos.map((s) => <option key={s.id} value={s.id}>{s.nome_mostra}</option>)}</select>
            <label className="flex items-center gap-1">sessões/mês<input value={novoPlano.sessoesPorCiclo} onChange={(e) => setNovoPlano({ ...novoPlano, sessoesPorCiclo: e.target.value })} className={`${inputCls} w-16`} /></label>
            <label className="flex items-center gap-1">R$/mês<input value={novoPlano.valorMensal} onChange={(e) => setNovoPlano({ ...novoPlano, valorMensal: e.target.value })} className={`${inputCls} w-24`} /></label>
            <label className="flex items-center gap-1">carência (dias)<input value={novoPlano.diasCarencia} onChange={(e) => setNovoPlano({ ...novoPlano, diasCarencia: e.target.value })} className={`${inputCls} w-16`} /></label>
            <button className={btnCls} disabled={!novoPlano.nome || !novoPlano.servicoId || !novoPlano.valorMensal} onClick={criarPlano}>Criar plano</button>
          </div>
        </Card>
      )}
      <Card titulo="Planos">
        <Tabela colunas={['Plano', 'Serviço', 'Sessões/mês', 'Mensalidade', 'Carência', 'Assinantes']} vazio={planos.length === 0}>
          {planos.map((p) => <tr key={p.id} className={p.ativo ? '' : 'opacity-50'}><td className="px-2 py-1.5">{p.nome}</td><td className="px-2 py-1.5">{p.servicoNome}</td><td className="px-2 py-1.5">{p.sessoesPorCiclo}</td><td className="px-2 py-1.5">{formatBRL(p.valorMensal)}</td><td className="px-2 py-1.5">{p.diasCarencia} dias</td><td className="px-2 py-1.5">{p.assinantes}</td></tr>)}
        </Tabela>
      </Card>
      <Card titulo="Assinar plano para uma cliente">
        <div className="flex flex-wrap gap-2 text-sm">
          <select value={nova.clienteId} onChange={(e) => setNova({ ...nova, clienteId: e.target.value })} className={`${inputCls} flex-1`} aria-label="Cliente"><option value="">Cliente...</option>{clientes.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}</select>
          <select value={nova.planoId} onChange={(e) => setNova({ ...nova, planoId: e.target.value })} className={inputCls} aria-label="Plano"><option value="">Plano...</option>{planos.filter((p) => p.ativo).map((p) => <option key={p.id} value={p.id}>{p.nome}</option>)}</select>
          <select value={nova.formaCobranca} onChange={(e) => setNova({ ...nova, formaCobranca: e.target.value })} className={inputCls} aria-label="Forma de cobrança"><option value="pix">PIX</option><option value="credito">Crédito recorrente</option><option value="boleto">Boleto</option><option value="dinheiro">Dinheiro</option></select>
          <label className="flex items-center gap-1">vence dia<input value={nova.diaVencimento} onChange={(e) => setNova({ ...nova, diaVencimento: e.target.value })} className={`${inputCls} w-14`} /></label>
          <button className={btnCls} disabled={!nova.clienteId || !nova.planoId} onClick={assinar}>Assinar</button>
        </div>
      </Card>
      <Card titulo="Assinantes">
        <Tabela colunas={['Cliente', 'Plano', 'Situação', 'Uso no mês', 'Em aberto', 'Próxima cobrança', '']} vazio={assinaturas.length === 0}>
          {assinaturas.map((a) => (
            <tr key={a.id}>
              <td className="px-2 py-1.5">{a.clienteNome}</td>
              <td className="px-2 py-1.5">{a.planoNome}</td>
              <td className={`px-2 py-1.5 font-medium ${COR[a.status] ?? ''}`}>{a.status}</td>
              <td className="px-2 py-1.5">{a.sessoesUsadasNoMes}/{a.sessoesPorCiclo}</td>
              <td className="px-2 py-1.5">{a.emAberto ? formatBRL(a.emAberto) : '—'}</td>
              <td className="px-2 py-1.5">{dataBR(a.proximaCobranca)}</td>
              <td className="whitespace-nowrap px-2 py-1.5 text-right">
                <button className="mr-2 text-xs text-slate-600 hover:underline" onClick={() => verCobrancas(a)}>cobranças</button>
                {a.status !== 'cancelada' && <button className="text-xs text-red-600 hover:underline" onClick={() => cancelar(a)}>cancelar</button>}
              </td>
            </tr>
          ))}
        </Tabela>
      </Card>
      {cobrancas && (
        <Card titulo={`Cobranças · ${cobrancas.assinatura.clienteNome}`} acoes={<button className="text-sm text-slate-500" onClick={() => setCobrancas(null)}>fechar</button>}>
          <Tabela colunas={['Competência', 'Vencimento', 'Valor', 'Situação', '']} vazio={cobrancas.itens.length === 0}>
            {cobrancas.itens.map((c) => (
              <tr key={c.id}>
                <td className="px-2 py-1.5">{dataBR(c.competencia).slice(3)}</td><td className="px-2 py-1.5">{dataBR(c.vencimento)}</td><td className="px-2 py-1.5">{formatBRL(c.valor)}</td>
                <td className="px-2 py-1.5">{c.status === 'paga' ? `paga em ${dataBR(c.pagaEm)}` : c.status}</td>
                <td className="px-2 py-1.5 text-right">{c.status === 'pendente' && <button className="text-xs text-emerald-700 hover:underline" onClick={() => pagar(c)}>dar baixa</button>}</td>
              </tr>
            ))}
          </Tabela>
        </Card>
      )}
    </Pagina>
  );
}
