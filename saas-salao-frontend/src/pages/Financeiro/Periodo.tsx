export type Periodo = 'hoje' | '7dias' | 'mes' | 'mesPassado' | '90dias' | 'personalizado' | 'todo';

export const PERIODOS: { id: Periodo; label: string }[] = [
  { id: 'hoje', label: 'Hoje' },
  { id: '7dias', label: 'Últimos 7 dias' },
  { id: 'mes', label: 'Este mês' },
  { id: 'mesPassado', label: 'Mês passado' },
  { id: '90dias', label: 'Últimos 90 dias' },
  { id: 'personalizado', label: 'Personalizado…' },
  { id: 'todo', label: 'Todo o período' },
];

export const ehPeriodo = (v: string | null): v is Periodo => PERIODOS.some((p) => p.id === v);

// Datas do período personalizado, como no <input type="date">: YYYY-MM-DD,
// as duas inclusivas.
export interface DatasPersonalizadas {
  de: string;
  ate: string;
}

// [de, ate) em ISO; vazio em "Todo o período" (sem limite nenhum).
export type Intervalo = { de?: string; ate?: string };

const ymdLocal = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

const dataLocal = (ymd: string) => {
  const [ano, mes, dia] = ymd.split('-').map(Number);
  return new Date(ano, mes - 1, dia);
};

const ehYmd = (v: string | null | undefined): v is string =>
  !!v && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(dataLocal(v).getTime());

// Problema com as datas escolhidas, ou null se dá para buscar. Sem limite de
// duração: o Financeiro não compara com o período anterior como Relatórios.
export function validarPersonalizado(datas: Partial<DatasPersonalizadas>): string | null {
  if (!ehYmd(datas.de) || !ehYmd(datas.ate)) return 'Escolha a data inicial e a final.';
  if (dataLocal(datas.ate) < dataLocal(datas.de)) return 'A data final precisa ser igual ou depois da inicial.';
  return null;
}

// [de, ate) em hora local, enviados como ISO aos filtros de/ate dos
// endpoints. "Este mês" e "Mês passado" vão até o fim do mês (a Receita
// conta agendamentos confirmados ainda por vir); "Todo o período" não manda
// limite nenhum.
export function intervaloDoPeriodo(periodo: Periodo, agora = new Date(), personalizado?: DatasPersonalizadas): Intervalo {
  if (periodo === 'todo') return {};
  if (periodo === 'personalizado' && personalizado) {
    const ate = dataLocal(personalizado.ate);
    ate.setDate(ate.getDate() + 1);
    return { de: dataLocal(personalizado.de).toISOString(), ate: ate.toISOString() };
  }
  const inicioHoje = new Date(agora.getFullYear(), agora.getMonth(), agora.getDate());
  let de = new Date(inicioHoje);
  let ate = new Date(inicioHoje);
  ate.setDate(ate.getDate() + 1);
  if (periodo === '7dias') de.setDate(de.getDate() - 6);
  if (periodo === '90dias' || periodo === 'personalizado') de.setDate(de.getDate() - 89);
  if (periodo === 'mes') {
    de = new Date(agora.getFullYear(), agora.getMonth(), 1);
    ate = new Date(agora.getFullYear(), agora.getMonth() + 1, 1);
  }
  if (periodo === 'mesPassado') {
    de = new Date(agora.getFullYear(), agora.getMonth() - 1, 1);
    ate = new Date(agora.getFullYear(), agora.getMonth(), 1);
  }
  return { de: de.toISOString(), ate: ate.toISOString() };
}

// Um intervalo como as datas inclusivas do seletor (para começar o
// "Personalizado…" pelas datas que estavam na tela).
export function datasDoIntervalo(intervalo: Intervalo, agora = new Date()): DatasPersonalizadas {
  if (!intervalo.de || !intervalo.ate) {
    const hoje = ymdLocal(agora);
    return { de: hoje, ate: hoje };
  }
  const ate = new Date(intervalo.ate);
  ate.setDate(ate.getDate() - 1);
  return { de: ymdLocal(new Date(intervalo.de)), ate: ymdLocal(ate) };
}

// Período escolhido -> "01/10/2026 a 31/10/2026" ou "Todo o histórico".
export function descreverIntervalo(intervalo: Intervalo): string {
  if (!intervalo.de || !intervalo.ate) return 'Todo o histórico registrado';
  const { de, ate } = datasDoIntervalo(intervalo);
  const br = (ymd: string) => ymd.split('-').reverse().join('/');
  return de === ate ? br(de) : `${br(de)} a ${br(ate)}`;
}

export function SeletorPeriodo({
  periodo,
  datas,
  intervalo,
  onChange,
}: {
  periodo: Periodo;
  datas: Partial<DatasPersonalizadas>;
  intervalo: Intervalo | null;
  onChange: (mudanca: { periodo?: Periodo; datas?: Partial<DatasPersonalizadas> }) => void;
}) {
  const personalizado = periodo === 'personalizado';
  const erro = personalizado ? validarPersonalizado(datas) : null;
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
      <label className="flex items-center gap-2">
        <span className="font-medium">Período</span>
        <select
          aria-label="Período"
          value={periodo}
          onChange={(e) => onChange({ periodo: e.target.value as Periodo })}
          className="rounded border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-800"
        >
          {PERIODOS.map((p) => (
            <option key={p.id} value={p.id}>
              {p.label}
            </option>
          ))}
        </select>
      </label>
      {personalizado && (
        <span className="flex items-center gap-2">
          <input
            type="date"
            aria-label="Data inicial"
            value={datas.de ?? ''}
            max={datas.ate || undefined}
            onChange={(e) => onChange({ datas: { de: e.target.value } })}
            className="rounded border border-slate-300 bg-white px-2 py-1 text-xs text-slate-800"
          />
          <span>a</span>
          <input
            type="date"
            aria-label="Data final"
            value={datas.ate ?? ''}
            min={datas.de || undefined}
            onChange={(e) => onChange({ datas: { ate: e.target.value } })}
            className="rounded border border-slate-300 bg-white px-2 py-1 text-xs text-slate-800"
          />
        </span>
      )}
      {erro ? (
        <span className="text-red-600">{erro}</span>
      ) : (
        intervalo && !personalizado && <span className="text-slate-400">{descreverIntervalo(intervalo)}</span>
      )}
    </div>
  );
}

// Quantas linhas uma lista longa mostra de cada vez ("Todo o período" pode
// trazer anos de fechamentos; renderizar tudo de uma vez trava o celular).
export const LINHAS_POR_VEZ = 100;

export function MostrarMais({ exibidas, total, onMais }: { exibidas: number; total: number; onMais: () => void }) {
  if (exibidas >= total) return null;
  return (
    <div className="border-t border-slate-100 p-3 text-center">
      <button onClick={onMais} className="text-xs font-medium text-slate-600 underline-offset-2 hover:text-slate-800 hover:underline">
        Mostrar mais {Math.min(LINHAS_POR_VEZ, total - exibidas)} de {total - exibidas} restantes
      </button>
    </div>
  );
}
