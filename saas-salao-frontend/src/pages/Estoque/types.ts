export type { Produto } from '../Configuracoes/types';

export type TipoMovimentacao = 'entrada' | 'saida' | 'ajuste' | 'consumo';

export interface Movimentacao {
  id: number;
  tipo: TipoMovimentacao;
  quantidade: number; // signed delta applied to the saldo
  saldoApos: number;
  observacao: string | null;
  criadoEm: string;
  produto: { id: number; nome: string; unidade: string };
  usuarioNome: string | null;
  comanda: { id: number; clienteNome: string | null } | null;
}
