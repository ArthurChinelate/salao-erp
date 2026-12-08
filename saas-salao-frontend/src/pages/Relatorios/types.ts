import type { Granularidade } from './periodo';

export interface ResumoFinanceiro {
  bruto: number;
  descontos: number;
  liquido: number;
  comandas: number;
  ticketMedio: number;
  comissoes: number;
  resultado: number;
}

export interface ResumoAtendimentos {
  total: number;
  concluidos: number;
  confirmados: number;
  cancelados: number;
  faltas: number;
  clientesAtendidos: number;
  taxaCancelamento: number | null;
  taxaFalta: number | null;
}

export interface RelatorioProfissional {
  id: number;
  nome: string;
  cor: string;
  removido: boolean;
  liquido: number;
  descontos: number;
  comissoes: number;
  ticketMedio: number;
  atendimentos: number;
  concluidos: number;
  faltas: number;
  cancelados: number;
  horasAtendidas: number;
  taxaFalta: number | null;
}

export interface RelatorioServico {
  id: number;
  nome: string;
  categoria: string | null;
  quantidade: number;
  liquido: number;
  descontos: number;
  ticketMedio: number;
}

export interface Relatorio {
  periodo: { de: string; ate: string; anteriorDe: string; granularidade: Granularidade };
  financeiro: {
    resumo: ResumoFinanceiro;
    anterior: ResumoFinanceiro;
    serie: { bucket: string; liquido: number; descontos: number }[];
    formasPagamento: { forma: string; quantidade: number; valor: number }[];
  };
  atendimentos: {
    resumo: ResumoAtendimentos & { clientesNovos: number; clientesRecorrentes: number };
    anterior: ResumoAtendimentos;
    serie: { bucket: string; concluidos: number; confirmados: number; faltas: number; cancelados: number }[];
    porOrigem: { origem: string; quantidade: number }[];
    porDiaSemana: { dia: number; quantidade: number }[];
    porHora: { hora: number; quantidade: number }[];
  };
  profissionais: RelatorioProfissional[];
  servicos: RelatorioServico[];
}

// GET /relatorios/profissionais/:id — os mesmos KPIs, só deste profissional.
export interface RelatorioDoProfissional {
  periodo: Relatorio['periodo'];
  profissional: { id: number; nome: string; cor: string; comissaoPercentual: number; ativo: boolean; removido: boolean };
  financeiro: {
    resumo: ResumoFinanceiro;
    anterior: ResumoFinanceiro;
    serie: { bucket: string; liquido: number; descontos: number; comissoes: number }[];
  };
  atendimentos: Omit<Relatorio['atendimentos'], 'resumo' | 'anterior'> & {
    resumo: ResumoAtendimentos & { horasAtendidas: number; clientesNovos: number; clientesRecorrentes: number };
    anterior: ResumoAtendimentos & { horasAtendidas: number };
  };
  servicos: RelatorioServico[];
  participacaoNoSalao: number | null;
  comissoes: { pagas: number; pendentes: number };
  clientesFrequentes: { id: number; nome: string; visitas: number }[];
}
