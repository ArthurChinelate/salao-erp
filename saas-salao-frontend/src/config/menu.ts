import { Papel, Permissao } from '../contexts/AuthContext';

export interface MenuItem {
  label: string;
  path: string;
  papeis: Papel[];
  // ERP: além do papel, exige esta permissão do perfil (quando o usuário a informa).
  permissao?: Permissao;
  grupo?: 'erp';
}

// req. §1: "um profissional verá apenas sua agenda e repasses,
// enquanto a recepção verá o painel completo". "Repasses" (commission
// payouts) is the Receita route, scoped to their own comissões.
// Gestor/recepção get Financeiro instead: receita e comissões,
// fechamentos and registros de pagamento in one section.
export const MENU_ITEMS: MenuItem[] = [
  { label: 'Visão Geral', path: '/dashboard', papeis: ['gestor', 'recepcao'] },
  { label: 'Agenda', path: '/agenda', papeis: ['gestor', 'recepcao', 'profissional'] },
  { label: 'Atendimentos', path: '/atendimentos', papeis: ['gestor', 'recepcao'] },
  { label: 'Clientes', path: '/clientes', papeis: ['gestor', 'recepcao'] },
  { label: 'Reengajamento', path: '/reengajamento', papeis: ['gestor', 'recepcao'] },
  { label: 'Financeiro', path: '/financeiro', papeis: ['gestor', 'recepcao'] },
  { label: 'Relatórios', path: '/relatorios', papeis: ['gestor'] },
  { label: 'Receita', path: '/receita', papeis: ['profissional'] },
  { label: 'Meus horários', path: '/meus-horarios', papeis: ['profissional'] },
  // Their Instagram, bio and own page on the salão's página pública.
  { label: 'Meu perfil', path: '/meu-perfil', papeis: ['profissional'] },
  { label: 'Estoque', path: '/estoque', papeis: ['gestor', 'recepcao'] },
  // Recepção sees the catálogo read-only; only the gestor edits it.
  { label: 'Serviços', path: '/servicos', papeis: ['gestor', 'recepcao'] },
  { label: 'Horários', path: '/horarios', papeis: ['gestor'] },
  { label: 'Configurações', path: '/configuracoes', papeis: ['gestor'] },
  // ---- ERP ----
  { label: 'Meu portal', path: '/portal', papeis: ['profissional'], grupo: 'erp' },
  { label: 'Finanças', path: '/erp/financeiro', papeis: ['gestor', 'recepcao', 'contador'], permissao: 'faturamento.ver', grupo: 'erp' },
  { label: 'Compras e estoque', path: '/erp/estoque', papeis: ['gestor', 'recepcao'], grupo: 'erp' },
  { label: 'Assinaturas', path: '/assinaturas', papeis: ['gestor', 'recepcao'], grupo: 'erp' },
  { label: 'CRM e régua', path: '/crm', papeis: ['gestor', 'recepcao'], grupo: 'erp' },
  { label: 'Recursos e salas', path: '/recursos', papeis: ['gestor'], grupo: 'erp' },
  { label: 'Unidades', path: '/unidades', papeis: ['gestor'], permissao: 'unidades.gerenciar', grupo: 'erp' },
  { label: 'Auditoria', path: '/auditoria', papeis: ['gestor', 'contador'], permissao: 'auditoria.ver', grupo: 'erp' },
];

export function menuParaPapel(papel: Papel, permissoes?: Permissao[]): MenuItem[] {
  return MENU_ITEMS.filter(
    (item) => item.papeis.includes(papel) && (!item.permissao || !permissoes || permissoes.includes(item.permissao))
  );
}
