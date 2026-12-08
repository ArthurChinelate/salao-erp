export interface Cliente {
  id: number;
  nome: string;
  telefone: string;
  email: string | null;
  observacoes: string | null;
  atencao_especial: boolean;
  criado_em?: string;
  // Client account on the public page (contas_clientes).
  tem_conta?: boolean;
  exclusao_solicitada?: boolean;
  // Never the full CPF here — that's GET /clientes/:id/conta, gestor/recepção only.
  cpf_mascarado?: string | null;
  // Cargas de pacote that are still left, all serviços (list only).
  cargas_pacote?: number;
}

// GET /clientes/:id/pacotes: one per pacote bought, newest first.
export interface PacoteCliente {
  id: number;
  pacoteNome: string;
  servico: { id: number; nome: string };
  cargasTotal: number;
  cargasUsadas: number;
  cargasRestantes: number;
  compradoEm: string;
  // Atendimentos (closed comandas) that used a carga, oldest first.
  usos: { comandaId: number; data: string; profissional: string }[];
}

export interface ContaClienteStaff {
  email: string;
  consentimentoEm: string;
  consentimentoVersao: string;
  // null = the client accepted on the page themself.
  consentimentoRegistradoPor: string | null;
  exclusaoSolicitadaEm: string | null;
  criadoEm: string;
}

export interface AgendamentoResumo {
  id: number;
  inicio: string;
  valor: string;
  status: string;
  servico: { id: number; nome: string };
  profissional: { id: number; nome: string };
}
