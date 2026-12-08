export type Prioridade = 'alta' | 'media' | 'baixa';

export interface ClienteVencido {
  clienteId: number;
  clienteNome: string;
  clienteTelefone: string;
  servicoNome: string;
  ultimaVisita: string;
  diasDesdeUltimaVisita: number;
  prioridade: Prioridade;
  ultimoContato: string | null;
}

export interface VencidosResponse {
  clientes: ClienteVencido[];
  mensagensEnviadasMes: number;
}
