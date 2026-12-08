import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import { pool, queryWithTenant, withTenantTransaction } from '../../src/config/db';
import { AuthPayload, Papel, Perfil, PAPEL_DO_PERFIL } from '../../src/types/auth';

// The db role backing these tests (salao_app) has no CREATEDB privilege
// (dedicated app role, not the postgres superuser — see CLAUDE.md), so
// tests share the dev database instead of getting their own. Every test
// creates its own throwaway salão (unique name) and tears it down via
// destroyTestSalao, so tests never read/write the seeded demo tenant or
// each other's data.
const RLS_TABLES_IN_DELETE_ORDER = [
  'nps_respostas',
  'regua_envios',
  'cliente_fotos',
  'consentimentos_assinados',
  'termos_consentimento',
  'prontuario_registros',
  'anamnese_modelos',
  'assinatura_cobrancas',
  'eventos_fiscais',
  'notas_fiscais',
  'certificados_fiscais',
  'salao_fiscal',
  'mensagens',
  'mensagens_reengajamento',
  'split_pagamentos',
  'contas_receber',
  'contas_pagar',
  'nota_entrada_itens',
  'produto_codigos_fornecedor',
  'estoque_lotes',
  'notas_entrada',
  'fornecedores',
  'carteira_movimentos',
  'gorjetas',
  'comissoes',
  'regras_comissao',
  'taxas_cartao',
  'estoque_movimentacoes',
  'inventario_itens',
  'inventarios',
  'comanda_item_produtos',
  'cliente_pacotes',
  'comanda_itens',
  'cliente_assinaturas',
  'planos_assinatura',
  'excecoes_horario',
  'push_inscricoes',
  'notificacoes',
  'comanda_produtos',
  'pagamentos',
  'comandas',
  'conversas',
  'agendamentos',
  'recursos',
  'servicos_profissionais',
  'servico_produtos',
  'alertas',
  'whatsapp_instancias',
  'bloqueios_profissionais',
  'horarios_profissionais',
  'horarios_funcionamento',
  'contas_clientes',
  'clientes',
  'servicos',
  'produtos',
  'profissionais',
];

export async function createTestSalao(nomePrefix = 'Test Salão') {
  const nome = `${nomePrefix} ${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const {
    rows: [salao],
  } = await pool.query('INSERT INTO saloes (nome) VALUES ($1) RETURNING id', [nome]);
  return salao.id as number;
}

export async function destroyTestSalao(salaoId: number) {
  // comanda_itens <-> cliente_pacotes point at each other (pacote used / item
  // that sold it): break the cycle first.
  await queryWithTenant(salaoId, `UPDATE comanda_itens SET cliente_pacote_id = NULL WHERE salao_id = $1`, [salaoId]);
  for (const table of RLS_TABLES_IN_DELETE_ORDER) {
    await queryWithTenant(salaoId, `DELETE FROM ${table} WHERE salao_id = $1`, [salaoId]);
  }
  await withTenantTransaction(salaoId, async (client) => {
    await client.query(`SELECT set_config('app.expurgo_tenant', 'on', true)`);
    await client.query(`DELETE FROM auditoria_logs WHERE salao_id = $1`, [salaoId]);
  });
  await pool.query('DELETE FROM usuario_unidades WHERE salao_id = $1 OR usuario_id IN (SELECT id FROM usuarios WHERE salao_id = $1)', [salaoId]);
  await pool.query('DELETE FROM usuarios WHERE salao_id = $1', [salaoId]);
  await pool.query('DELETE FROM saloes WHERE id = $1', [salaoId]);
}

// Seeds the same 09:00-19:00/domingo-fechado defaults seed.ts uses, for
// tests that exercise disponibilidade/Agenda-hours logic.
export async function seedHorarioPadrao(salaoId: number) {
  await queryWithTenant(
    salaoId,
    `INSERT INTO horarios_funcionamento (salao_id, dia_semana, aberto, abertura, fechamento)
     SELECT $1, dia, dia != 0, '09:00', '19:00' FROM generate_series(0, 6) AS dia`,
    [salaoId]
  );
}

export async function createTestUsuario(
  salaoId: number,
  papel: Papel,
  overrides: { nome?: string; email?: string; senha?: string } = {}
) {
  const senha = overrides.senha ?? 'senha123';
  const senhaHash = await bcrypt.hash(senha, 4); // low cost factor — tests don't need production security
  const email = overrides.email ?? `${papel}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}@teste.com`;
  const {
    rows: [usuario],
  } = await pool.query(
    `INSERT INTO usuarios (salao_id, nome, email, senha_hash, papel) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
    [salaoId, overrides.nome ?? `Usuário ${papel}`, email, senhaHash, papel]
  );
  return { id: usuario.id as number, email, senha, papel };
}

export function signTestToken(payload: AuthPayload) {
  return jwt.sign(payload, process.env.JWT_SECRET as string, { expiresIn: '8h' });
}

export async function createTestServico(
  salaoId: number,
  overrides: { nome?: string; duracaoMinutos?: number; valor?: number } = {}
) {
  const {
    rows: [s],
  } = await queryWithTenant(
    salaoId,
    `INSERT INTO servicos (salao_id, nome_mostra, nome_consulta, duracao_minutos, valor) VALUES ($1, $2, $2, $3, $4) RETURNING id`,
    [salaoId, overrides.nome ?? 'Corte', overrides.duracaoMinutos ?? 30, overrides.valor ?? 50]
  );
  return s.id as number;
}

export async function createTestProfissional(
  salaoId: number,
  usuarioId: number,
  overrides: { comissaoPercentual?: number } = {}
) {
  const {
    rows: [p],
  } = await queryWithTenant(
    salaoId,
    `INSERT INTO profissionais (salao_id, usuario_id, comissao_percentual) VALUES ($1, $2, $3) RETURNING id`,
    [salaoId, usuarioId, overrides.comissaoPercentual ?? 0]
  );
  return p.id as number;
}

export async function createTestProduto(
  salaoId: number,
  overrides: { nome?: string; unidade?: string; quantidadeAtual?: number; quantidadeMinima?: number } = {}
) {
  const {
    rows: [p],
  } = await queryWithTenant(
    salaoId,
    `INSERT INTO produtos (salao_id, nome, unidade, quantidade_atual, quantidade_minima) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
    [
      salaoId,
      overrides.nome ?? 'Tinta',
      overrides.unidade ?? 'ml',
      overrides.quantidadeAtual ?? 100,
      overrides.quantidadeMinima ?? 10,
    ]
  );
  return p.id as number;
}

export async function linkTestServicoProduto(
  salaoId: number,
  servicoId: number,
  produtoId: number,
  quantidadeConsumida: number
) {
  await queryWithTenant(
    salaoId,
    `INSERT INTO servico_produtos (salao_id, servico_id, produto_id, quantidade_consumida) VALUES ($1, $2, $3, $4)`,
    [salaoId, servicoId, produtoId, quantidadeConsumida]
  );
}

export async function createTestCliente(salaoId: number, overrides: { nome?: string; telefone?: string } = {}) {
  const telefone = overrides.telefone ?? `11999${Math.floor(Math.random() * 1_000_000)}`;
  const {
    rows: [c],
  } = await queryWithTenant(salaoId, `INSERT INTO clientes (salao_id, nome, telefone) VALUES ($1, $2, $3) RETURNING id`, [
    salaoId,
    overrides.nome ?? 'Cliente Teste',
    telefone,
  ]);
  return c.id as number;
}

// A random CPF with valid check digits (contas de cliente require one).
export function gerarCpf() {
  const base = Array.from({ length: 9 }, () => Math.floor(Math.random() * 10));
  if (base.every((d) => d === base[0])) base[0] = (base[0] + 1) % 10;
  const digito = (ds: number[]) => {
    const resto = (ds.reduce((acc, d, i) => acc + d * (ds.length + 1 - i), 0) * 10) % 11;
    return resto === 10 ? 0 : resto;
  };
  const d1 = digito(base);
  return [...base, d1, digito([...base, d1])].join('');
}

// Signs a client up on the salão's public page and returns its token.
export async function createTestContaCliente(
  slug: string,
  overrides: { nome?: string; email?: string; telefone?: string; cpf?: string; senha?: string } = {}
) {
  const { default: request } = await import('supertest');
  const { app } = await import('../../src/app');
  const dados = {
    nome: overrides.nome ?? 'Cliente Online',
    email: overrides.email ?? `cliente.${Date.now()}.${Math.random().toString(36).slice(2, 8)}@teste.com`,
    telefone: overrides.telefone ?? `11 9${String(Math.floor(Math.random() * 100_000_000)).padStart(8, '0')}`,
    cpf: overrides.cpf ?? gerarCpf(),
    senha: overrides.senha ?? 'senha123',
    consentimento: true,
  };
  const res = await request(app).post(`/api/public/saloes/${slug}/conta`).send(dados);
  if (res.status !== 201) throw new Error(`cadastro falhou: ${res.status} ${JSON.stringify(res.body)}`);
  return { ...dados, token: res.body.token as string };
}

// Usuário com perfil de negócio do ERP (dono/gerente/recepcionista/
// profissional/contador) e o token que o login emitiria para ele.
export async function createTestUsuarioPerfil(salaoId: number, perfil: Perfil) {
  const papel = PAPEL_DO_PERFIL[perfil];
  const u = await createTestUsuario(salaoId, papel, { nome: `Usuário ${perfil}` });
  await pool.query('UPDATE usuarios SET perfil = $1 WHERE id = $2', [perfil, u.id]);
  return { ...u, perfil, token: signTestToken({ id: u.id, tenantId: salaoId, papel, perfil }) };
}
