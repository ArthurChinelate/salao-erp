export type FormaPagamento = 'sem_sinal' | 'dinheiro' | 'cartao' | 'pix';
export type StatusPagamento = 'confirmado' | 'aguardando_validacao';

export const FORMA_LABEL: Record<FormaPagamento, string> = {
  sem_sinal: 'Sem sinal',
  dinheiro: 'Dinheiro',
  cartao: 'Cartão',
  pix: 'PIX',
};

// A desconto on the whole comanda: `valor` is what staff typed (% or R$),
// `total` the R$ amount it comes to.
export interface DescontoComanda {
  tipo: 'percentual' | 'valor';
  valor: string;
  total: string;
}

// One row of GET /comandas (list shape — no itens).
export interface ComandaResumo {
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
  pagamento: { forma: FormaPagamento; status: StatusPagamento } | null;
}

// One row of GET /pagamentos.
export interface RegistroPagamento {
  id: number;
  tipo: 'sinal' | 'fechamento';
  forma: FormaPagamento;
  valor: string;
  status: StatusPagamento;
  registradoEm: string;
  validadoEm: string | null;
  cliente: { nome: string; origem: 'agendamento' | 'comanda'; id: number };
}
