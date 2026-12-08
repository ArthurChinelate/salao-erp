import { useEffect, useMemo, useState } from 'react';
import { api } from '../../services/api';

// Dados fiscais que pertencem a cada serviço e a cada profissional:
// - o código de tributação nacional (cTribNac) do serviço, que decide em qual
//   NFS-e ele entra (uma nota por código);
// - o CNPJ do profissional-parceiro (Lei do Salão Parceiro): com ele, a
//   comissão do profissional sai da base do ISS do salão como cota-parte.

interface ServicoFiscal {
  id: number;
  nome: string;
  categoria: string | null;
  codigoTributacaoNacional: string;
  codigoNbs: string | null;
}

interface ParceiroFiscal {
  id: number;
  nome: string;
  parceiroCnpj: string | null;
  parceiroRazaoSocial: string | null;
}

const inputClass =
  'block w-full rounded border border-slate-300 px-2 py-1 text-sm focus:border-slate-500 focus:outline-none';

const formatarCtrib = (v: string) => v.replace(/\D/g, '').replace(/^(\d{2})(\d{2})(\d{2})$/, '$1.$2.$3');
const formatarCnpj = (v: string) =>
  v.replace(/\D/g, '').replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5');

const erroDe = (err: any) => err?.response?.data?.error ?? 'Não foi possível salvar.';

function LinhaServico({ s }: { s: ServicoFiscal }) {
  const [codigo, setCodigo] = useState(formatarCtrib(s.codigoTributacaoNacional));
  const [nbs, setNbs] = useState(s.codigoNbs ?? '');
  const [msg, setMsg] = useState<string | null>(null);
  const mudou = codigo.replace(/\D/g, '') !== s.codigoTributacaoNacional || nbs.replace(/\D/g, '') !== (s.codigoNbs ?? '');

  const salvar = async () => {
    setMsg(null);
    try {
      await api.put(`/fiscal/servicos/${s.id}`, { codigoTributacaoNacional: codigo, codigoNbs: nbs || null });
      s.codigoTributacaoNacional = codigo.replace(/\D/g, '');
      s.codigoNbs = nbs.replace(/\D/g, '') || null;
      setMsg('Salvo.');
    } catch (err) {
      setMsg(erroDe(err));
    }
  };

  return (
    <li className="grid items-center gap-2 py-2 sm:grid-cols-[1fr_8rem_8rem_auto]">
      <span className="text-sm text-slate-700">{s.nome}</span>
      <input aria-label={`Código de tributação de ${s.nome}`} value={codigo} onChange={(e) => setCodigo(e.target.value)} inputMode="numeric" className={inputClass} />
      <input aria-label={`NBS de ${s.nome}`} value={nbs} onChange={(e) => setNbs(e.target.value)} inputMode="numeric" placeholder="NBS (opcional)" className={inputClass} />
      <span className="flex items-center gap-2">
        <button
          type="button"
          onClick={salvar}
          disabled={!mudou}
          className="rounded border border-slate-300 px-3 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
        >
          Salvar
        </button>
        {msg && <span className="text-xs text-slate-500">{msg}</span>}
      </span>
    </li>
  );
}

function LinhaParceiro({ p }: { p: ParceiroFiscal }) {
  const [cnpj, setCnpj] = useState(p.parceiroCnpj ? formatarCnpj(p.parceiroCnpj) : '');
  const [razao, setRazao] = useState(p.parceiroRazaoSocial ?? '');
  const [msg, setMsg] = useState<string | null>(null);

  const salvar = async () => {
    setMsg(null);
    try {
      await api.put(`/fiscal/parceiros/${p.id}`, { cnpj: cnpj || null, razaoSocial: razao || null });
      setMsg('Salvo.');
    } catch (err) {
      setMsg(erroDe(err));
    }
  };

  return (
    <li className="grid items-center gap-2 py-2 sm:grid-cols-[1fr_11rem_1fr_auto]">
      <span className="text-sm text-slate-700">{p.nome}</span>
      <input aria-label={`CNPJ de ${p.nome}`} value={cnpj} onChange={(e) => setCnpj(e.target.value)} inputMode="numeric" placeholder="CNPJ (MEI)" className={inputClass} />
      <input aria-label={`Razão social de ${p.nome}`} value={razao} onChange={(e) => setRazao(e.target.value)} placeholder="Razão social" className={inputClass} />
      <span className="flex items-center gap-2">
        <button
          type="button"
          onClick={salvar}
          className="rounded border border-slate-300 px-3 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
        >
          Salvar
        </button>
        {msg && <span className="text-xs text-slate-500">{msg}</span>}
      </span>
    </li>
  );
}

interface Grupo {
  categoria: string | null;
  servicos: ServicoFiscal[];
}

// Código mais comum do grupo, para pré-preencher a troca em bloco.
const maisComum = (lista: (string | null)[]) => {
  const conta = new Map<string, number>();
  for (const v of lista) conta.set(v ?? '', (conta.get(v ?? '') ?? 0) + 1);
  return [...conta.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '';
};

function GrupoCategoria({ g, aoSalvar }: { g: Grupo; aoSalvar: () => Promise<void> }) {
  const nome = g.categoria ?? 'Sem categoria';
  const codigos = new Set(g.servicos.map((s) => s.codigoTributacaoNacional));
  const [aberto, setAberto] = useState(false);
  const [codigo, setCodigo] = useState(formatarCtrib(maisComum(g.servicos.map((s) => s.codigoTributacaoNacional))));
  const [nbs, setNbs] = useState(maisComum(g.servicos.map((s) => s.codigoNbs)));
  const [msg, setMsg] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);

  const aplicar = async () => {
    setMsg(null);
    setSalvando(true);
    try {
      const r = await api.put<{ atualizados: number }>('/fiscal/servicos/categoria', {
        categoria: g.categoria,
        codigoTributacaoNacional: codigo,
        codigoNbs: nbs || null,
      });
      await aoSalvar();
      setMsg(`Aplicado a ${r.data.atualizados} serviço${r.data.atualizados === 1 ? '' : 's'}.`);
    } catch (err) {
      setMsg(erroDe(err));
    } finally {
      setSalvando(false);
    }
  };

  return (
    <li className="rounded border border-slate-200">
      <div className="grid items-center gap-2 bg-slate-50 px-2 py-2 sm:grid-cols-[1fr_8rem_8rem_auto]">
        <button
          type="button"
          onClick={() => setAberto((a) => !a)}
          aria-expanded={aberto}
          className="flex items-center gap-2 text-left text-sm font-medium text-slate-700"
        >
          <span className="text-xs text-slate-400">{aberto ? '▾' : '▸'}</span>
          {nome}
          <span className="text-xs font-normal text-slate-400">
            {g.servicos.length} serviço{g.servicos.length === 1 ? '' : 's'}
            {codigos.size > 1 && ' · códigos diferentes'}
          </span>
        </button>
        <input
          aria-label={`Código de tributação da categoria ${nome}`}
          value={codigo}
          onChange={(e) => setCodigo(e.target.value)}
          inputMode="numeric"
          className={inputClass}
        />
        <input
          aria-label={`NBS da categoria ${nome}`}
          value={nbs}
          onChange={(e) => setNbs(e.target.value)}
          inputMode="numeric"
          placeholder="NBS (opcional)"
          className={inputClass}
        />
        <span className="flex items-center gap-2">
          <button
            type="button"
            onClick={aplicar}
            disabled={salvando}
            className="rounded bg-slate-800 px-3 py-1 text-xs font-medium text-white hover:bg-slate-700 disabled:opacity-50"
          >
            Aplicar a todos
          </button>
          {msg && <span className="text-xs text-slate-500">{msg}</span>}
        </span>
      </div>
      {aberto && (
        <ul className="divide-y divide-slate-100 px-2">
          {g.servicos.map((s) => (
            <LinhaServico key={`${s.id}-${s.codigoTributacaoNacional}-${s.codigoNbs ?? ''}`} s={s} />
          ))}
        </ul>
      )}
    </li>
  );
}

export default function FiscalServicosParceiros() {
  const [servicos, setServicos] = useState<ServicoFiscal[] | null>(null);
  const [parceiros, setParceiros] = useState<ParceiroFiscal[] | null>(null);

  const carregarServicos = () =>
    api
      .get<{ servicos: ServicoFiscal[] }>('/fiscal/servicos')
      .then((r) => setServicos(r.data.servicos))
      .catch(() => setServicos([]));

  const grupos = useMemo(() => {
    const m = new Map<string | null, ServicoFiscal[]>();
    for (const s of servicos ?? []) {
      const c = s.categoria?.trim() ? s.categoria : null;
      m.set(c, [...(m.get(c) ?? []), s]);
    }
    return [...m.entries()]
      .map(([categoria, lista]) => ({ categoria, servicos: lista }))
      .sort((a, b) => (a.categoria === null ? 1 : b.categoria === null ? -1 : a.categoria.localeCompare(b.categoria, 'pt-BR')));
  }, [servicos]);

  useEffect(() => {
    carregarServicos();
    api
      .get<{ profissionais: ParceiroFiscal[] }>('/fiscal/parceiros')
      .then((r) => setParceiros(r.data.profissionais))
      .catch(() => setParceiros([]));
  }, []);

  return (
    <>
      <div className="mt-6 border-t border-slate-100 pt-5">
        <p className="text-sm font-medium text-slate-700">Profissionais-parceiros</p>
        <p className="mt-1 text-xs text-slate-500">
          Com o CNPJ do parceiro, a nota traz o repasse a ele na descrição do serviço (REPASSE AOS PROFISSIONAIS PARCEIROS). No
          Simples Nacional a Sefin não aceita deduzir a cota-parte da base do ISS; fora do Simples, ela também sai da base.
        </p>
        {parceiros === null ? (
          <p className="mt-2 text-xs text-slate-400">Carregando...</p>
        ) : (
          <ul className="mt-2 divide-y divide-slate-100">
            {parceiros.map((p) => (
              <LinhaParceiro key={p.id} p={p} />
            ))}
          </ul>
        )}
      </div>

      <div className="mt-6 border-t border-slate-100 pt-5">
        <p className="text-sm font-medium text-slate-700">Código de tributação dos serviços</p>
        <p className="mt-1 text-xs text-slate-500">
          06.01.01 cobre cabeleireiro, manicure e pedicure. Confirme com o contador os serviços de estética e outros. Cada código
          vira uma nota separada na comanda. Use "Aplicar a todos" para trocar o código de uma categoria inteira, ou abra a
          categoria para mudar um serviço só.
        </p>
        {servicos === null ? (
          <p className="mt-2 text-xs text-slate-400">Carregando...</p>
        ) : (
          <ul className="mt-2 space-y-2">
            {grupos.map((g) => (
              <GrupoCategoria key={g.categoria ?? ''} g={g} aoSalvar={carregarServicos} />
            ))}
          </ul>
        )}
      </div>
    </>
  );
}
