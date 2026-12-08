// Split de pagamentos (embedded finance): adaptador de gateway. O ERP
// calcula a divisão de cada pagamento eletrônico (parte do salão x parte do
// profissional parceiro) e manda ao gateway configurado em saloes.split_gateway.
// 'simulado' é o sandbox interno (aprova na hora e devolve uma referência);
// um gateway real (Pagar.me, Asaas, Iugu...) implementa a mesma interface
// com as credenciais da conta do salão, guardadas fora do código.

export interface OrdemSplit {
  pagamentoId: number;
  valorTotal: number; // centavos
  recebedores: { beneficiario: 'salao' | 'profissional'; recebedorId: string | null; valor: number }[];
}

export interface RespostaSplit {
  status: 'enviado' | 'falhou';
  referencia: string | null;
}

export interface GatewaySplit {
  nome: string;
  enviar(ordem: OrdemSplit): Promise<RespostaSplit>;
}

export const gatewaySimulado: GatewaySplit = {
  nome: 'simulado',
  async enviar(ordem) {
    const soma = ordem.recebedores.reduce((t, r) => t + r.valor, 0);
    if (soma !== ordem.valorTotal) return { status: 'falhou', referencia: null };
    return { status: 'enviado', referencia: `SIM-${ordem.pagamentoId}-${Date.now().toString(36)}` };
  },
};

const GATEWAYS: Record<string, GatewaySplit> = { simulado: gatewaySimulado };

export const gatewayDoSalao = (nome: string): GatewaySplit => GATEWAYS[nome] ?? gatewaySimulado;
