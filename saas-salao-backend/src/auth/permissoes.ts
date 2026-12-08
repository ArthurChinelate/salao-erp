import { AuthPayload, Perfil, perfilPadraoDoPapel } from '../types/auth';

// RBAC granular. As rotas antigas continuam filtrando pelo papel técnico
// (requireRole); estas permissões restringem, dentro do papel, o que cada
// perfil de negócio pode ver ou fazer.
export const PERMISSOES = [
  'faturamento.ver', // receita, totais, DRE, fluxo de caixa
  'financeiro.editar', // contas a pagar/receber, conciliação, taxas
  'comissao.editar', // percentuais, regras de comissão, pagar repasses
  'cancelamento', // estornar pagamento, reabrir/excluir comanda fechada
  'preco.editar', // preço de serviço/produto
  'auditoria.ver',
  'fiscal.ver',
  'fiscal.emitir',
  'unidades.gerenciar', // criar filiais e dar acesso a elas
  'estoque.editar',
  'compras.editar', // importar NF-e de fornecedor
  'crm.prontuario', // ler/escrever prontuário e anamnese
] as const;
export type Permissao = (typeof PERMISSOES)[number];

const TODAS = [...PERMISSOES] as Permissao[];

export const PERMISSOES_DO_PERFIL: Record<Perfil, Permissao[]> = {
  dono: TODAS,
  // Gerente opera a unidade inteira, mas não mexe em comissões nem cria filiais.
  gerente: TODAS.filter((p) => p !== 'comissao.editar' && p !== 'unidades.gerenciar'),
  // Recepção: atendimento e caixa do dia; não vê faturamento consolidado,
  // não estorna nem altera preços/comissões.
  recepcionista: ['estoque.editar', 'crm.prontuario', 'fiscal.emitir'],
  // Profissional parceiro: só os próprios dados (resolvidos nos controllers).
  profissional: ['crm.prontuario'],
  // Contador: leitura financeira e fiscal, sem operação.
  contador: ['faturamento.ver', 'fiscal.ver', 'auditoria.ver'],
};

export const perfilDe = (user: Pick<AuthPayload, 'papel' | 'perfil'>): Perfil =>
  user.perfil ?? perfilPadraoDoPapel(user.papel);

export const temPermissao = (user: Pick<AuthPayload, 'papel' | 'perfil'> | undefined, p: Permissao) =>
  !!user && PERMISSOES_DO_PERFIL[perfilDe(user)].includes(p);
