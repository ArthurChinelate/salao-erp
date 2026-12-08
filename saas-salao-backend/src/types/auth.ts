// Mirrors the usuarios.papel CHECK constraint (0001_init.sql, widened in
// 0032_core_unidades_perfis_auditoria.sql) — keep both in sync.
// papel = papel técnico das rotas; 'contador' não abre rota operacional.
export const PAPEIS = ['gestor', 'recepcao', 'profissional', 'contador'] as const;
export type Papel = (typeof PAPEIS)[number];

// Perfis de negócio (RBAC granular do ERP). Cada perfil tem um papel técnico.
export const PERFIS = ['dono', 'gerente', 'recepcionista', 'profissional', 'contador'] as const;
export type Perfil = (typeof PERFIS)[number];

export const PAPEL_DO_PERFIL: Record<Perfil, Papel> = {
  dono: 'gestor',
  gerente: 'gestor',
  recepcionista: 'recepcao',
  profissional: 'profissional',
  contador: 'contador',
};

export const perfilPadraoDoPapel = (papel: Papel): Perfil =>
  papel === 'gestor' ? 'dono' : papel === 'recepcao' ? 'recepcionista' : papel;

export interface AuthPayload {
  id: number;
  tenantId: number;
  papel: Papel;
  // Tokens emitidos antes do ERP não têm perfil: vale perfilPadraoDoPapel.
  perfil?: Perfil;
}
