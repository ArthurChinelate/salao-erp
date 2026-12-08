export type Papel = 'gestor' | 'recepcao' | 'profissional';

export interface Membro {
  id: number;
  nome: string;
  email: string;
  papel: Papel;
  perfil?: string | null;
  ativo: boolean;
  profissionalId: number | null;
  cor: string | null;
  comissaoPercentual: number | null;
  podeEditarDuracoes: boolean;
  podeAgendar: boolean;
}

export interface Servico {
  id: number;
  nome: string; // = nome_mostra
  nome_mostra: string; // the only name shown, to staff and clients alike
  nome_consulta: string; // internal: orders serviço lists (alphabetically) and is searchable, never shown
  categoria: string | null;
  duracao_minutos: number;
  valor: string;
  sob_consulta: boolean; // price agreed per client: clients see "Sob consulta"
  a_partir_de: boolean; // valor is a starting price: clients see "a partir de R$ X"
  tempo_retorno_dias: number | null;
  ativo: boolean;
  // 'pacote': pacote_cargas atendimentos of pacote_servico_id for valor. Only
  // listed with ?incluirPacotes=true (Serviços, comanda).
  tipo?: 'servico' | 'pacote';
  pacote_servico_id?: number | null;
  pacote_cargas?: number | null;
  pacote_servico_nome?: string | null;
}

export interface ProfissionalResumo {
  id: number;
  nome: string;
  cor: string;
}

export interface Produto {
  id: number;
  nome: string;
  unidade: string;
  quantidade_atual: string;
  quantidade_minima: string;
  ativo: boolean;
}

export interface ServicoProduto {
  id: number;
  nome: string;
  unidade: string;
  quantidade_consumida: string;
}
