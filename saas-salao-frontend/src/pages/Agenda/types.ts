export interface HorarioDia {
  diaSemana: number; // 0 = domingo
  aberto: boolean;
  abertura: string | null; // "HH:MM:SS"
  fechamento: string | null;
}

export interface ResumoHoje {
  total: number;
  criticos: number;
  clientes: { agendamentoId: number; inicio: string; clienteNome: string; critico: boolean; servicoNome: string }[];
}

export interface HorarioTrabalhoDia {
  diaSemana: number; // 0 = domingo
  trabalha: boolean;
  inicio: string | null; // "HH:MM:SS"
  fim: string | null;
}

// A horário fechado: part of a profissional's hours closed to bookings,
// every week on diaSemana, or on one data only.
export interface Bloqueio {
  id: number;
  diaSemana: number | null; // 0 = domingo; set for "toda semana"
  data: string | null; // YYYY-MM-DD; set for "só neste dia"
  inicio: string; // HH:MM
  fim: string;
  motivo: string | null;
}

export interface Profissional {
  id: number;
  nome: string;
  cor: string;
  atendimentosRecentes: number;
  horarios: HorarioTrabalhoDia[] | null; // null = follows the salão's hours
  bloqueios?: Bloqueio[];
}

export function paraDataISO(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// The horários fechados that apply to a profissional on one day, sorted, in
// minutes since midnight (mirrors the backend's bloqueiosNoDia).
export function bloqueiosDoDia(p: Profissional, dia: Date) {
  const data = paraDataISO(dia);
  return (p.bloqueios ?? [])
    .filter((b) => (b.data !== null ? b.data === data : b.diaSemana === dia.getDay()))
    .map((b) => ({ ...b, inicioMin: paraMinutos(b.inicio), fimMin: paraMinutos(b.fim) }))
    .sort((a, b) => a.inicioMin - b.inicioMin);
}

function paraMinutos(hora: string) {
  const [h, m] = hora.split(':').map(Number);
  return h * 60 + m;
}

// Minutes-since-midnight window a profissional is bookable on a weekday:
// their own hours when they set any, even outside the salão's or on a day
// it's closed; otherwise the salão's (mirrors the backend's janelaDoDia).
// null = their day off, or the salão closed for one who follows it.
export function janelaDoProfissional(p: Profissional, diaSemana: number, salao: HorarioDia[]) {
  const proprio = p.horarios?.find((h) => h.diaSemana === diaSemana);
  if (proprio) {
    if (!proprio.trabalha || !proprio.inicio || !proprio.fim) return null;
    const inicio = paraMinutos(proprio.inicio);
    const fim = paraMinutos(proprio.fim);
    return inicio < fim ? { inicio, fim } : null;
  }
  const s = salao.find((h) => h.diaSemana === diaSemana);
  if (!s?.aberto || !s.abertura || !s.fechamento) return null;
  return { inicio: paraMinutos(s.abertura), fim: paraMinutos(s.fechamento) };
}

export interface Servico {
  id: number;
  nome: string; // = nome_mostra, the only name shown
  nome_consulta?: string; // internal; searchable, never shown
  categoria: string | null;
  duracao_minutos: number;
  valor: string;
  sob_consulta: boolean;
  a_partir_de?: boolean;
  tempo_retorno_dias: number | null;
  ativo: boolean;
  // Only on GET /servicos?incluirPacotes=true (the comanda).
  tipo?: 'servico' | 'pacote';
  pacote_servico_id?: number | null;
  pacote_cargas?: number | null;
}

export interface Cliente {
  id: number;
  nome: string;
  telefone: string;
  email: string | null;
  observacoes: string | null;
  atencao_especial: boolean;
}

export interface DescontoComanda {
  tipo: 'percentual' | 'valor';
  // What staff typed: a % (0-100) or R$.
  valor: string;
  // The R$ amount it comes to.
  total: string;
}

export interface ComandaItem {
  id: number;
  valor: string;
  // Desconto given on this serviço only (null when none).
  descontoProprio: DescontoComanda | null;
  // Everything off this item: its own desconto + its share of the comanda's
  // (split in proportion to the itens' valor); its commission is on
  // valor - desconto.
  desconto: string;
  // true when "Nenhum produto usado" was ticked at fechamento.
  semProdutos: boolean;
  // sobConsulta: the price is agreed with the client and set here.
  // aPartirDe: valor starts at the serviço's price (valorMinimo) and can be
  // raised here.
  servico: {
    id: number;
    nome: string;
    sobConsulta: boolean;
    aPartirDe?: boolean;
    valorMinimo?: string | null;
    // 'pacote': this item sells a pacote (pacoteCargas of pacoteServicoId).
    tipo?: 'servico' | 'pacote';
    pacoteCargas?: number | null;
    pacoteServicoId?: number | null;
  };
  // Paid with one carga of the cliente's pacote (valor 0). podeUsarPacote:
  // the cliente has a carga for this serviço (while the comanda is aberta).
  usaPacote?: boolean;
  podeUsarPacote?: boolean;
  // comissaoPercentual and comissao only come for the gestor; recepção never
  // receives them.
  profissional: { id: number; nome: string; comissaoPercentual?: string };
  // While aberta: the serviço's default produtos. Once fechada: what was
  // confirmed as used (and deducted from estoque).
  produtos: { id: number; nome: string; unidade: string; quantidadeConsumida: string }[];
  // Generated at fechamento; null while the comanda is aberta.
  comissao?: { valor: string; percentual: string | null } | null;
}

export interface Comanda {
  id: number;
  status: 'aberta' | 'fechada';
  // What the client pays: subtotal (sum of itens) minus the desconto.
  valorTotal: string;
  subtotal: string;
  desconto: DescontoComanda | null;
  abertaEm: string;
  fechadaEm: string | null;
  cliente: { id: number; nome: string };
  agendamentoId: number | null;
  // Booked start of the atendimento (snapshotted at fechamento).
  agendadoPara: string | null;
  agendamento: { id: number; inicio: string; fim: string; status: string } | null;
  itens: ComandaItem[];
  // Cargas the cliente still has, per serviço.
  pacotesCliente?: { servicoId: number; servicoNome: string; restantes: number }[];
  // ERP: produtos de revenda, pagamentos divididos, gorjetas e cashback.
  produtosVenda?: import('./CheckoutAvancado').ProdutoVenda[];
  pagamentos?: { id: number; forma: string; valor: string; parcelas: number; pagadorNome: string | null; status: string }[];
  gorjetas?: { profissionalId: number; nome: string; valor: string }[];
  saldoCashback?: string | number;
  valorProdutos?: string;
  pagamento: {
    forma: string;
    valor: string;
    status: 'confirmado' | 'aguardando_validacao';
    registrado_em: string;
    validado_em: string | null;
  } | null;
}

export const ROTULO_ORIGEM: Record<Agendamento['origem'], string> = {
  recepcao: 'Agendado na recepção',
  online: 'Agendado online',
  bot: 'Agendado pelo bot do WhatsApp',
  whatsapp: 'Agendado pelo WhatsApp (equipe)',
};

export interface Agendamento {
  id: number;
  inicio: string;
  fim: string;
  // ERP: tempo de pausa (profissional livre) e recurso físico alocado.
  pausaInicio?: string | null;
  pausaFim?: string | null;
  recurso?: { id: number; nome: string } | null;
  valor: string;
  status: 'confirmado' | 'concluido' | 'cancelado' | 'nao_compareceu';
  origem: 'bot' | 'recepcao' | 'online' | 'whatsapp';
  cliente: { id: number; nome: string; telefone: string };
  servico: { id: number; nome: string; categoria: string | null; sobConsulta: boolean; aPartirDe?: boolean };
  profissional: { id: number; nome: string; cor: string };
  pagamentos?: {
    tipo: string;
    forma: string;
    valor: string;
    status: string;
    registrado_em: string;
    validado_em: string | null;
  }[];
}

// The day the Agenda opens on: today, unless nobody works today (the
// salão is closed and no profissional has their own hours on it) — then
// the next day someone does (within a week). Without this, on a Sunday
// with the salão closed the week view showed only the week that just
// ended and the day view only "Fechado.", so every upcoming agendamento
// (online ones included) looked missing until staff clicked ">".
export function diaInicialDaAgenda(hoje: Date, salao: HorarioDia[], profissionais: Profissional[] = []) {
  for (let i = 0; i < 7; i++) {
    const d = new Date(hoje);
    d.setDate(d.getDate() + i);
    if (salao.find((h) => h.diaSemana === d.getDay())?.aberto) return d;
    if (profissionais.some((p) => janelaDoProfissional(p, d.getDay(), salao) !== null)) return d;
  }
  return new Date(hoje);
}
