export function formatBRL(valor: number): string {
  return valor.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

export function formatHora(dataISO: string): string {
  return new Date(dataISO).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
}

export function formatDiaSemanaCurto(dataISO: string): string {
  const dias = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
  // dataISO is a plain YYYY-MM-DD date; parse as local, not UTC midnight.
  const [ano, mes, dia] = dataISO.split('-').map(Number);
  return dias[new Date(ano, mes - 1, dia).getDay()];
}

export function saudacaoPorHorario(): string {
  const hora = new Date().getHours();
  if (hora < 12) return 'Bom dia';
  if (hora < 18) return 'Boa tarde';
  return 'Boa noite';
}

export function dataDeHojeFormatada(): string {
  const texto = new Date().toLocaleDateString('pt-BR', {
    weekday: 'long',
    day: '2-digit',
    month: 'long',
  });
  return texto.charAt(0).toUpperCase() + texto.slice(1);
}

export function formatDataLonga(data: Date): string {
  const texto = data.toLocaleDateString('pt-BR', { day: '2-digit', month: 'long', year: 'numeric' });
  return texto.charAt(0).toUpperCase() + texto.slice(1);
}

export function formatDataCurta(data: Date): string {
  return data.toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' });
}

// "29 de mar." neste ano, "29 de mar. de 2025" em outro — para listas que
// podem cobrir vários anos (Financeiro → Todo o período).
export function formatDataCurtaComAno(data: Date, agora = new Date()): string {
  if (data.getFullYear() === agora.getFullYear()) return formatDataCurta(data);
  return data.toLocaleDateString('pt-BR', { day: '2-digit', month: 'short', year: 'numeric' });
}

export function formatProximidade(dataISO: string): string {
  const alvo = new Date(dataISO);
  const hoje = new Date();
  hoje.setHours(0, 0, 0, 0);
  const alvoDia = new Date(alvo);
  alvoDia.setHours(0, 0, 0, 0);
  const diffDias = Math.round((alvoDia.getTime() - hoje.getTime()) / (1000 * 60 * 60 * 24));

  if (diffDias < 0) return 'Já passou';
  if (diffDias === 0) return 'Hoje';
  if (diffDias === 1) return 'Amanhã';
  return `Em ${diffDias} dias`;
}

export function formatEsperaDesde(dataISO: string): string {
  const ms = Date.now() - new Date(dataISO).getTime();
  const horasTotais = Math.floor(ms / (1000 * 60 * 60));
  if (horasTotais < 1) return 'há poucos minutos';
  if (horasTotais < 24) return `há ${horasTotais}h`;
  const dias = Math.floor(horasTotais / 24);
  const horas = horasTotais % 24;
  return `há ${dias}d ${horas}h`;
}

// Bare form ("6d 22h"), for the SLA tracker's own "EM ESPERA" suffix
// (req. §8) rather than the "há Xh" prose used elsewhere.
export function formatTempoEspera(dataISO: string): string {
  const ms = Date.now() - new Date(dataISO).getTime();
  const horasTotais = Math.floor(ms / (1000 * 60 * 60));
  if (horasTotais < 1) return '<1h';
  if (horasTotais < 24) return `${horasTotais}h`;
  const dias = Math.floor(horasTotais / 24);
  const horas = horasTotais % 24;
  return `${dias}d ${horas}h`;
}

export function formatTelefone(telefone: string): string {
  const d = telefone.replace(/\D/g, '');
  if (d.length === 11) return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
  if (d.length === 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
  return telefone;
}

// Estoque quantities arrive as numeric strings ("500.00"); show them the
// pt-BR way without trailing zeros ("500", "12,5").
export function formatQuantidade(valor: number | string): string {
  return Number(valor).toLocaleString('pt-BR', { maximumFractionDigits: 2 });
}

// For client-side searches: case- and accent-insensitive, so "coloracao"
// finds "Coloração".
export function normalizarBusca(texto: string): string {
  return texto.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
}

// Serviço search: matches any of the given names (the nome de mostra, plus
// the nome de consulta where staff have it), ignoring case and accents.
export function buscaCombina(termo: string, ...nomes: (string | null | undefined)[]): boolean {
  const t = normalizarBusca(termo);
  return !t || nomes.some((n) => !!n && normalizarBusca(n).includes(t));
}
