export interface ReceitaGestor {
  papel: 'gestor' | 'recepcao';
  // Receita of the de/ate asked for (este mês when none, everything with todo=1).
  receita: number;
  // Inactive profissionais stay listed while they have comissões to pay.
  comissoes: {
    profissionalId: number;
    nome: string;
    ativo?: boolean;
    removido?: boolean;
    pendente: number;
    pagoNoPeriodo: number;
  }[];
}

export interface ReceitaProfissional {
  papel: 'profissional';
  pendente: number;
  pagoNoMes: number;
  historico: { id: number; valor: string; status: 'pendente' | 'pago'; criadoEm: string; pagoEm: string | null }[];
}

export type Receita = ReceitaGestor | ReceitaProfissional;
