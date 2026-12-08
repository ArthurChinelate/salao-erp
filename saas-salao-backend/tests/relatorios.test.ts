import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { app } from '../src/app';
import {
  createTestSalao,
  destroyTestSalao,
  createTestUsuario,
  signTestToken,
  createTestCliente,
  createTestServico,
  createTestProfissional,
} from './helpers/tenant';
import { queryWithTenant } from '../src/config/db';
import { bucketsDoPeriodo, granularidadeDoPeriodo } from '../src/controllers/relatorioController';

// Relatórios (gestor): KPIs built from comandas fechadas (financeiro,
// profissionais, serviços) and the agenda (atendimentos).
describe('relatórios', () => {
  let salaoId: number;
  let gestorToken: string;
  let recepcaoToken: string;
  let profissionalId: number;
  let servicoId: number;
  let clienteId: number;
  let clienteAntigoId: number;

  const hoje = new Date();
  const inicioHoje = new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate());
  const dia = (offset: number, hora = 10) =>
    new Date(inicioHoje.getFullYear(), inicioHoje.getMonth(), inicioHoje.getDate() + offset, hora);
  const de = dia(-6, 0);
  const ate = dia(1, 0);

  const agendar = async (
    inicio: Date,
    status: string,
    opts: { cliente?: number; grupoId?: number | null; origem?: string } = {}
  ) => {
    const {
      rows: [a],
    } = await queryWithTenant(
      salaoId,
      `INSERT INTO agendamentos (salao_id, cliente_id, servico_id, profissional_id, inicio, fim, valor, status, origem, grupo_id)
       VALUES ($1, $2, $3, $4, $5, $5::timestamptz + interval '1 hour', 100, $6, $7, $8) RETURNING id`,
      [salaoId, opts.cliente ?? clienteId, servicoId, profissionalId, inicio, status, opts.origem ?? 'recepcao', opts.grupoId ?? null]
    );
    return a.id as number;
  };

  // A comanda fechada with one item: valor, desconto do item and its comissão.
  const fechar = async (agendamentoId: number, agendadoPara: Date, valor: number, desconto: number, comissao: number) => {
    const {
      rows: [co],
    } = await queryWithTenant(
      salaoId,
      `INSERT INTO comandas (salao_id, cliente_id, agendamento_id, status, valor_total, aberta_em, fechada_em, agendado_para)
       VALUES ($1, $2, $3, 'fechada', $4, $5, $5, $5) RETURNING id`,
      [salaoId, clienteId, agendamentoId, valor - desconto, agendadoPara]
    );
    const {
      rows: [ci],
    } = await queryWithTenant(
      salaoId,
      `INSERT INTO comanda_itens (salao_id, comanda_id, servico_id, profissional_id, valor, desconto)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
      [salaoId, co.id, servicoId, profissionalId, valor, desconto]
    );
    await queryWithTenant(
      salaoId,
      `INSERT INTO comissoes (salao_id, profissional_id, comanda_item_id, valor) VALUES ($1, $2, $3, $4)`,
      [salaoId, profissionalId, ci.id, comissao]
    );
    await queryWithTenant(
      salaoId,
      `INSERT INTO pagamentos (salao_id, tipo, comanda_id, forma, valor, registrado_em) VALUES ($1, 'fechamento', $2, 'pix', $3, $4)`,
      [salaoId, co.id, valor - desconto, agendadoPara]
    );
  };

  beforeAll(async () => {
    salaoId = await createTestSalao();
    const gestor = await createTestUsuario(salaoId, 'gestor');
    gestorToken = signTestToken({ id: gestor.id, tenantId: salaoId, papel: 'gestor' });
    const recepcao = await createTestUsuario(salaoId, 'recepcao');
    recepcaoToken = signTestToken({ id: recepcao.id, tenantId: salaoId, papel: 'recepcao' });
    const prof = await createTestUsuario(salaoId, 'profissional', { nome: 'Ana Teste' });
    profissionalId = await createTestProfissional(salaoId, prof.id, { comissaoPercentual: 40 });
    servicoId = await createTestServico(salaoId, { nome: 'Corte', valor: 100 });
    clienteId = await createTestCliente(salaoId, { nome: 'Nova' });
    clienteAntigoId = await createTestCliente(salaoId, { nome: 'Antiga' });

    // Antiga already came before the period: she's recorrente, not nova.
    await agendar(dia(-30), 'concluido', { cliente: clienteAntigoId });
    await agendar(dia(-2), 'concluido', { cliente: clienteAntigoId });

    // In the period: 2 fechados (one with desconto), 1 falta, 1 cancelado,
    // and one atendimento with two serviços (same grupo) that counts once.
    const a1 = await agendar(dia(-5), 'concluido', { origem: 'whatsapp' });
    await fechar(a1, dia(-5), 100, 0, 40);
    const a2 = await agendar(dia(-1, 14), 'concluido');
    await fechar(a2, dia(-1, 14), 100, 20, 32);
    await agendar(dia(-3), 'nao_compareceu');
    await agendar(dia(-4), 'cancelado', { origem: 'online' });
    const g = await agendar(dia(0, 15), 'confirmado', { origem: 'bot' });
    await queryWithTenant(salaoId, `UPDATE agendamentos SET grupo_id = $1 WHERE id = $1`, [g]);
    await agendar(dia(0, 16), 'confirmado', { origem: 'bot', grupoId: g });

    // Previous period: one fechado of 50.
    const ant = await agendar(dia(-10), 'concluido', { cliente: clienteAntigoId });
    await fechar(ant, dia(-10), 50, 0, 20);
  });

  afterAll(async () => {
    await destroyTestSalao(salaoId);
  });

  const buscar = (token: string, query: Record<string, string> = { de: de.toISOString(), ate: ate.toISOString() }) =>
    request(app).get('/api/relatorios').query(query).set('Authorization', `Bearer ${token}`);

  it('is gestor-only', async () => {
    expect((await buscar(recepcaoToken)).status).toBe(403);
    expect((await request(app).get('/api/relatorios')).status).toBe(401);
  });

  it('rejects an invalid period', async () => {
    expect((await buscar(gestorToken, { de: 'x', ate: ate.toISOString() })).status).toBe(400);
    expect((await buscar(gestorToken, { de: ate.toISOString(), ate: de.toISOString() })).status).toBe(400);
  });

  it('sums financeiro from comandas fechadas, net of descontos and with comissões', async () => {
    const res = await buscar(gestorToken);
    expect(res.status).toBe(200);
    const { resumo, anterior, serie, formasPagamento } = res.body.financeiro;
    expect(resumo).toMatchObject({ bruto: 200, descontos: 20, liquido: 180, comandas: 2, ticketMedio: 90, comissoes: 72, resultado: 108 });
    expect(anterior).toMatchObject({ liquido: 50, comandas: 1 });
    expect(res.body.periodo.granularidade).toBe('dia');
    expect(serie).toHaveLength(7);
    expect(serie.reduce((acc: number, s: { liquido: number }) => acc + s.liquido, 0)).toBe(180);
    expect(formasPagamento).toEqual([{ forma: 'pix', quantidade: 2, valor: 180 }]);
  });

  it('counts atendimentos once per grupo, with taxas, origem and clientes novos', async () => {
    const res = await buscar(gestorToken);
    const { resumo, porOrigem, serie, porDiaSemana } = res.body.atendimentos;
    // 2 fechados + Antiga's + falta + cancelado + 1 grupo = 6.
    expect(resumo).toMatchObject({ total: 6, concluidos: 3, confirmados: 1, cancelados: 1, faltas: 1 });
    expect(resumo.taxaFalta).toBeCloseTo(1 / 4);
    expect(resumo.clientesAtendidos).toBe(2);
    expect(resumo.clientesNovos).toBe(1);
    expect(resumo.clientesRecorrentes).toBe(1);
    expect(porOrigem).toContainEqual({ origem: 'bot', quantidade: 1 });
    expect(porOrigem).toContainEqual({ origem: 'online', quantidade: 1 });
    const totalSerie = serie.reduce(
      (acc: number, s: Record<string, number>) => acc + s.concluidos + s.confirmados + s.faltas + s.cancelados,
      0
    );
    expect(totalSerie).toBe(6);
    // Cancelados don't count as movimento.
    expect(porDiaSemana.reduce((acc: number, d: { quantidade: number }) => acc + d.quantidade, 0)).toBe(5);
  });

  it('breaks down profissionais and serviços', async () => {
    const res = await buscar(gestorToken);
    const [ana] = res.body.profissionais;
    expect(ana).toMatchObject({ nome: 'Ana Teste', liquido: 180, comissoes: 72, ticketMedio: 90, concluidos: 3, faltas: 1 });
    expect(ana.horasAtendidas).toBe(3);
    expect(res.body.servicos).toEqual([
      expect.objectContaining({ nome: 'Corte', quantidade: 2, liquido: 180, descontos: 20, ticketMedio: 90 }),
    ]);
  });

  it('switches to weekly buckets for long periods', async () => {
    const res = await buscar(gestorToken, { de: dia(-89, 0).toISOString(), ate: ate.toISOString() });
    expect(res.body.periodo.granularidade).toBe('semana');
    expect(res.body.financeiro.serie.reduce((acc: number, s: { liquido: number }) => acc + s.liquido, 0)).toBe(230);
  });

  it('switches to monthly buckets for periods over ~6 months', async () => {
    const res = await buscar(gestorToken, { de: dia(-364, 0).toISOString(), ate: ate.toISOString() });
    expect(res.status).toBe(200);
    expect(res.body.periodo.granularidade).toBe('mes');
    expect(res.body.financeiro.serie.length).toBeGreaterThanOrEqual(12);
    expect(res.body.financeiro.serie.length).toBeLessThanOrEqual(13);
    expect(res.body.financeiro.serie.reduce((acc: number, s: { liquido: number }) => acc + s.liquido, 0)).toBe(230);
  });

  it('rejects periods over two years', async () => {
    expect((await buscar(gestorToken, { de: dia(-800, 0).toISOString(), ate: ate.toISOString() })).status).toBe(400);
  });

  it('builds monthly buckets from the 1st', () => {
    expect(bucketsDoPeriodo(new Date(2026, 0, 15), new Date(2026, 3, 2), 'mes')).toEqual([
      '2026-01-01',
      '2026-02-01',
      '2026-03-01',
      '2026-04-01',
    ]);
    expect(granularidadeDoPeriodo(35)).toBe('dia');
    expect(granularidadeDoPeriodo(90)).toBe('semana');
    expect(granularidadeDoPeriodo(365)).toBe('mes');
  });

  it('builds monday-based week buckets', () => {
    // 2026-11-05 is a quinta; its week starts on segunda 2026-11-02.
    expect(bucketsDoPeriodo(new Date(2026, 10, 5), new Date(2026, 10, 20), 'semana')).toEqual([
      '2026-11-02',
      '2026-11-09',
      '2026-11-16',
    ]);
  });
});

// One relatório per profissional: only their items and agenda, plus their
// share of the salão's faturamento, comissões pagas/pendentes and clientes.
describe('relatório de um profissional', () => {
  let salaoId: number;
  let gestorToken: string;
  let recepcaoToken: string;
  let anaId: number;
  let biaId: number;
  let servicoId: number;
  let clienteId: number;

  const hoje = new Date();
  const dia = (offset: number, hora = 10) => new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate() + offset, hora);
  const periodo = { de: dia(-6, 0).toISOString(), ate: dia(1, 0).toISOString() };

  const agendar = async (profissionalId: number, inicio: Date, status: string) => {
    const {
      rows: [a],
    } = await queryWithTenant(
      salaoId,
      `INSERT INTO agendamentos (salao_id, cliente_id, servico_id, profissional_id, inicio, fim, valor, status)
       VALUES ($1, $2, $3, $4, $5, $5::timestamptz + interval '30 minutes', 100, $6) RETURNING id`,
      [salaoId, clienteId, servicoId, profissionalId, inicio, status]
    );
    return a.id as number;
  };

  beforeAll(async () => {
    salaoId = await createTestSalao();
    const gestor = await createTestUsuario(salaoId, 'gestor');
    gestorToken = signTestToken({ id: gestor.id, tenantId: salaoId, papel: 'gestor' });
    const recepcao = await createTestUsuario(salaoId, 'recepcao');
    recepcaoToken = signTestToken({ id: recepcao.id, tenantId: salaoId, papel: 'recepcao' });
    anaId = await createTestProfissional(salaoId, (await createTestUsuario(salaoId, 'profissional', { nome: 'Ana' })).id, { comissaoPercentual: 40 });
    biaId = await createTestProfissional(salaoId, (await createTestUsuario(salaoId, 'profissional', { nome: 'Bia' })).id);
    servicoId = await createTestServico(salaoId);
    clienteId = await createTestCliente(salaoId, { nome: 'Carla' });

    // One comanda with a serviço by each: Ana 100 (desconto 10, comissão 36, paga), Bia 50.
    const a1 = await agendar(anaId, dia(-2), 'concluido');
    await agendar(biaId, dia(-2, 11), 'concluido');
    const {
      rows: [co],
    } = await queryWithTenant(
      salaoId,
      `INSERT INTO comandas (salao_id, cliente_id, agendamento_id, status, valor_total, aberta_em, fechada_em, agendado_para)
       VALUES ($1, $2, $3, 'fechada', 140, $4, $4, $4) RETURNING id`,
      [salaoId, clienteId, a1, dia(-2)]
    );
    const {
      rows: [itemAna],
    } = await queryWithTenant(
      salaoId,
      `INSERT INTO comanda_itens (salao_id, comanda_id, servico_id, profissional_id, valor, desconto)
       VALUES ($1, $2, $3, $4, 100, 10) RETURNING id`,
      [salaoId, co.id, servicoId, anaId]
    );
    await queryWithTenant(
      salaoId,
      `INSERT INTO comanda_itens (salao_id, comanda_id, servico_id, profissional_id, valor, desconto)
       VALUES ($1, $2, $3, $4, 50, 0)`,
      [salaoId, co.id, servicoId, biaId]
    );
    await queryWithTenant(
      salaoId,
      `INSERT INTO comissoes (salao_id, profissional_id, comanda_item_id, valor, status, pago_em) VALUES ($1, $2, $3, 36, 'pago', now())`,
      [salaoId, anaId, itemAna.id]
    );
    await agendar(anaId, dia(-1), 'nao_compareceu');
  });

  afterAll(async () => {
    await destroyTestSalao(salaoId);
  });

  const buscar = (token: string, id: number | string, query: Record<string, string> = periodo) =>
    request(app).get(`/api/relatorios/profissionais/${id}`).query(query).set('Authorization', `Bearer ${token}`);

  it('is gestor-only and 404s an unknown profissional', async () => {
    expect((await buscar(recepcaoToken, anaId)).status).toBe(403);
    expect((await buscar(gestorToken, 999999)).status).toBe(404);
    expect((await buscar(gestorToken, 'x')).status).toBe(404);
    expect((await buscar(gestorToken, anaId, { de: 'x', ate: 'y' })).status).toBe(400);
  });

  it("counts only the profissional's own items and agenda", async () => {
    const res = await buscar(gestorToken, anaId);
    expect(res.status).toBe(200);
    expect(res.body.profissional).toMatchObject({ id: anaId, nome: 'Ana', comissaoPercentual: 40 });
    expect(res.body.financeiro.resumo).toMatchObject({ bruto: 100, descontos: 10, liquido: 90, comandas: 1, comissoes: 36 });
    expect(res.body.financeiro.serie.reduce((acc: number, s: { comissoes: number }) => acc + s.comissoes, 0)).toBe(36);
    expect(res.body.atendimentos.resumo).toMatchObject({ total: 2, concluidos: 1, faltas: 1, horasAtendidas: 0.5, clientesNovos: 1 });
    expect(res.body.participacaoNoSalao).toBeCloseTo(90 / 140);
    expect(res.body.comissoes).toEqual({ pagas: 36, pendentes: 0 });
    expect(res.body.clientesFrequentes).toEqual([{ id: clienteId, nome: 'Carla', visitas: 1 }]);
    expect(res.body.servicos).toEqual([expect.objectContaining({ quantidade: 1, liquido: 90 })]);

    const bia = await buscar(gestorToken, biaId);
    expect(bia.body.financeiro.resumo).toMatchObject({ liquido: 50, comissoes: 0 });
    expect(bia.body.atendimentos.resumo).toMatchObject({ total: 1, concluidos: 1, faltas: 0 });
  });
});
