export type PeriodoRelatorio = '7dias' | '30dias' | 'mes' | 'mesPassado' | '90dias' | 'personalizado';
export type Granularidade = 'dia' | 'semana' | 'mes';

export const PERIODOS: { id: PeriodoRelatorio; label: string }[] = [
  { id: '7dias', label: 'Últimos 7 dias' },
  { id: '30dias', label: 'Últimos 30 dias' },
  { id: 'mes', label: 'Este mês' },
  { id: 'mesPassado', label: 'Mês passado' },
  { id: '90dias', label: 'Últimos 90 dias' },
  { id: 'personalizado', label: 'Personalizado…' },
];

// O backend aceita até 731 dias (dois anos).
export const MAX_DIAS_PERSONALIZADO = 731;

// Datas do período personalizado, como no <input type="date">: YYYY-MM-DD,
// as duas inclusivas.
export interface DatasPersonalizadas {
  de: string;
  ate: string;
}

const UM_DIA = 24 * 60 * 60 * 1000;

export const ymdLocal = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

const dataLocal = (ymd: string) => {
  const [ano, mes, dia] = ymd.split('-').map(Number);
  return new Date(ano, mes - 1, dia);
};

const ehYmd = (v: string | null | undefined): v is string => !!v && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(dataLocal(v).getTime());

// Problema com as datas escolhidas, ou null se dá para buscar.
export function validarPersonalizado(datas: Partial<DatasPersonalizadas>): string | null {
  if (!ehYmd(datas.de) || !ehYmd(datas.ate)) return 'Escolha a data inicial e a final.';
  const de = dataLocal(datas.de);
  const ate = dataLocal(datas.ate);
  if (ate < de) return 'A data final precisa ser igual ou depois da inicial.';
  if (Math.round((ate.getTime() - de.getTime()) / UM_DIA) + 1 > MAX_DIAS_PERSONALIZADO) {
    return 'Escolha um período de até 2 anos.';
  }
  return null;
}

// [de, ate) em hora local, enviados como ISO ao /relatorios. O backend
// compara com o período anterior de mesma duração.
export function intervaloRelatorio(
  periodo: PeriodoRelatorio,
  agora = new Date(),
  personalizado?: DatasPersonalizadas
): { de: string; ate: string } {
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
  if (periodo === '30dias' || periodo === 'personalizado') de.setDate(de.getDate() - 29);
  if (periodo === '90dias') de.setDate(de.getDate() - 89);
  if (periodo === 'mes') de.setDate(1);
  if (periodo === 'mesPassado') {
    de = new Date(agora.getFullYear(), agora.getMonth() - 1, 1);
    ate = new Date(agora.getFullYear(), agora.getMonth(), 1);
  }
  return { de: de.toISOString(), ate: ate.toISOString() };
}

// Um intervalo [de, ate) em ISO como as datas inclusivas do seletor.
export function datasDoIntervalo(intervalo: { de: string; ate: string }): DatasPersonalizadas {
  const ate = new Date(intervalo.ate);
  ate.setDate(ate.getDate() - 1);
  return { de: ymdLocal(new Date(intervalo.de)), ate: ymdLocal(ate) };
}

// [de, ate) em ISO -> "01/10/2026 a 31/10/2026".
export function formatIntervalo(deISO: string, ateISO: string): string {
  const { de, ate } = datasDoIntervalo({ de: deISO, ate: ateISO });
  const br = (ymd: string) => ymd.split('-').reverse().join('/');
  return de === ate ? br(de) : `${br(de)} a ${br(ate)}`;
}

const MES_CURTO = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];

// "2026-11-05" -> "05/11" (dia), "Sem. 02/11" (semana) ou "nov/26" (mês).
// `curto` (eixo do gráfico) tira o "Sem." para caber no celular.
export function rotuloBucket(bucket: string, granularidade: Granularidade, curto = false): string {
  const [ano, mes, dia] = bucket.split('-');
  if (granularidade === 'mes') return `${MES_CURTO[Number(mes) - 1]}/${ano.slice(2)}`;
  return granularidade === 'semana' && !curto ? `Sem. ${dia}/${mes}` : `${dia}/${mes}`;
}

// Para os títulos ("Faturamento por dia/semana/mês") e a coluna da tabela.
export const NOME_GRANULARIDADE: Record<Granularidade, string> = { dia: 'dia', semana: 'semana', mes: 'mês' };

export function formatPercentual(valor: number | null): string {
  if (valor === null) return '—';
  return `${(valor * 100).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`;
}

export const ORIGEM_LABEL: Record<string, string> = {
  recepcao: 'Recepção',
  whatsapp: 'WhatsApp (pela equipe)',
  bot: 'Bot do WhatsApp',
  online: 'Agendamento online',
};
export const DIA_LABEL = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
export const inteiro = (v: number) => v.toLocaleString('pt-BR');
