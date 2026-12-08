export interface Conversa {
  id: number;
  status: string;
  natureza: 'reclamacao' | 'impasse' | 'outros' | null;
  gravidade: 'critico' | 'medio' | 'baixo' | null;
  motivo: string | null;
  ultimaMensagemEm: string;
  assumidoPor: number | null;
  cliente: { id: number; nome: string; telefone: string };
  totalMensagens: number;
  totalAgendamentos: number;
}

export interface ConversaDetalhe extends Conversa {
  proximosAgendamentos: {
    id: number;
    inicio: string;
    valor: string;
    status: string;
    servicoNome: string;
    profissionalNome: string;
  }[];
  mensagens: { remetente: string; texto: string; criado_em: string }[];
}

export interface Contagens {
  todos: number;
  reclamacao: number;
  impasse: number;
  outros: number;
}
