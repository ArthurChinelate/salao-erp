export interface DashboardData {
  receitaPrevistaHoje: number;
  crescimentoPercentual: number | null;
  graficoSemanal: { data: string; receita: number }[];
  kpis: {
    agendamentosHoje: number;
    pixParaValidar: { quantidade: number; maisAntigoEm: string | null };
    fechamentosPendentes: number;
  };
  atencaoAgora: {
    reclamacoes: { conversaId: number; clienteNome: string; motivo: string; ultimaMensagemEm: string }[];
    pixMaisAntigoEm: string | null;
    fechamentosPendentes: number;
    comissoesPendentes: {
      total: number;
      profissionalComMaiorSaldo: { id: number; nome: string; valor: number } | null;
    };
    produtosEstoqueBaixo: { id: number; nome: string; unidade: string; quantidadeAtual: number; quantidadeMinima: number }[];
    sobreposicoes: {
      total: number;
      itens: {
        profissionalNome: string;
        agendamentos: { id: number; inicio: string; clienteNome: string }[];
      }[];
    };
    atrasosProfissionais: {
      alertaId: number;
      profissionalId: number | null;
      profissionalNome: string | null;
      minutos: number | null;
      mensagem: string;
      criadoEm: string;
      clientesAfetados: number;
    }[];
  };
  estaSemana: {
    topServicos: { id: number; nome: string; quantidade: number; receita: number }[];
    topProfissionais: { id: number; nome: string; cor: string; quantidade: number; receita: number }[];
  };
  reengajamento: {
    total: number;
    porPrioridade: { alta: number; media: number; baixa: number };
    clientes: {
      clienteId: number;
      clienteNome: string;
      servicoNome: string;
      ultimaVisita: string;
      diasDesdeUltimaVisita: number;
      prioridade: 'alta' | 'media' | 'baixa';
    }[];
    mensagensEnviadasMes: number;
  };
  saudeBot: {
    conectado: boolean;
    telefone: string | null;
    agendamentosCriadosHoje: number;
    atualizadoEm: string | null;
  };
}

export interface PagamentoPendente {
  id: number;
  tipo: 'sinal' | 'fechamento';
  forma: string;
  valor: string;
  status: 'confirmado' | 'aguardando_validacao';
  registradoEm: string;
  validadoEm: string | null;
  cliente: { nome: string; origem: 'agendamento' | 'comanda'; id: number };
}

export interface Agendamento {
  id: number;
  inicio: string;
  fim: string;
  valor: string;
  status: string;
  origem: string;
  cliente: { id: number; nome: string; telefone: string };
  servico: { id: number; nome: string; categoria: string | null };
  profissional: { id: number; nome: string; cor: string };
}
