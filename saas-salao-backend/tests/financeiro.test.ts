import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { app } from '../src/app';
import {
  createTestSalao,
  destroyTestSalao,
  createTestUsuario,
  signTestToken,
  createTestCliente,
} from './helpers/tenant';
import { queryWithTenant } from '../src/config/db';

// Financeiro → Fechamentos / Registros de pagamento read the same two list
// endpoints the rest of the app uses, with period and tipo/forma filters.
describe('financeiro (fechamentos e registros de pagamento)', () => {
  let salaoId: number;
  let gestorToken: string;
  let recepcaoToken: string;
  let profissionalToken: string;
  let clienteId: number;
  let fechadaHojeId: number;
  let fechadaAntigaId: number;
  let abertaId: number;

  const hoje = new Date();
  const inicioHoje = new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate());
  const fimHoje = new Date(inicioHoje.getTime() + 24 * 60 * 60 * 1000);
  const dezDiasAtras = new Date(inicioHoje.getTime() - 10 * 24 * 60 * 60 * 1000);

  const criarComanda = async (status: string, valor: number, abertaEm: Date, fechadaEm: Date | null) => {
    const {
      rows: [co],
    } = await queryWithTenant(
      salaoId,
      `INSERT INTO comandas (salao_id, cliente_id, status, valor_total, aberta_em, fechada_em)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
      [salaoId, clienteId, status, valor, abertaEm, fechadaEm]
    );
    return co.id as number;
  };

  const criarPagamento = async (comandaId: number, forma: string, valor: number, status: string, registradoEm: Date) => {
    await queryWithTenant(
      salaoId,
      `INSERT INTO pagamentos (salao_id, tipo, comanda_id, forma, valor, status, registrado_em)
       VALUES ($1, 'fechamento', $2, $3, $4, $5, $6)`,
      [salaoId, comandaId, forma, valor, status, registradoEm]
    );
  };

  beforeAll(async () => {
    salaoId = await createTestSalao();
    const gestor = await createTestUsuario(salaoId, 'gestor');
    gestorToken = signTestToken({ id: gestor.id, tenantId: salaoId, papel: 'gestor' });
    const recepcao = await createTestUsuario(salaoId, 'recepcao');
    recepcaoToken = signTestToken({ id: recepcao.id, tenantId: salaoId, papel: 'recepcao' });
    const profissional = await createTestUsuario(salaoId, 'profissional');
    profissionalToken = signTestToken({ id: profissional.id, tenantId: salaoId, papel: 'profissional' });

    clienteId = await createTestCliente(salaoId);

    const umaHora = new Date(inicioHoje.getTime() + 60 * 60 * 1000);
    fechadaHojeId = await criarComanda('fechada', 120, inicioHoje, umaHora);
    await criarPagamento(fechadaHojeId, 'pix', 120, 'aguardando_validacao', umaHora);

    fechadaAntigaId = await criarComanda('fechada', 80, dezDiasAtras, dezDiasAtras);
    await criarPagamento(fechadaAntigaId, 'dinheiro', 80, 'confirmado', dezDiasAtras);

    abertaId = await criarComanda('aberta', 50, dezDiasAtras, null);
  });

  afterAll(async () => {
    await destroyTestSalao(salaoId);
  });

  it('lists fechadas within the period with their forma de pagamento', async () => {
    const res = await request(app)
      .get('/api/comandas')
      .query({ status: 'fechada', de: inicioHoje.toISOString(), ate: fimHoje.toISOString() })
      .set('Authorization', `Bearer ${recepcaoToken}`);

    expect(res.status).toBe(200);
    expect(res.body.map((c: any) => c.id)).toEqual([fechadaHojeId]);
    expect(res.body[0].pagamento).toEqual({ forma: 'pix', status: 'aguardando_validacao' });
  });

  it('keeps old abertas in the pendentes list (no period) with no pagamento yet', async () => {
    const res = await request(app)
      .get('/api/comandas')
      .query({ status: 'aberta' })
      .set('Authorization', `Bearer ${gestorToken}`);

    expect(res.status).toBe(200);
    expect(res.body.map((c: any) => c.id)).toEqual([abertaId]);
    expect(res.body[0].pagamento).toBeNull();
  });

  it('filters registros de pagamento by period and forma', async () => {
    const todos = await request(app)
      .get('/api/pagamentos')
      .query({ de: dezDiasAtras.toISOString(), ate: fimHoje.toISOString() })
      .set('Authorization', `Bearer ${gestorToken}`);
    expect(todos.status).toBe(200);
    expect(todos.body).toHaveLength(2);

    const hojeRes = await request(app)
      .get('/api/pagamentos')
      .query({ de: inicioHoje.toISOString(), ate: fimHoje.toISOString() })
      .set('Authorization', `Bearer ${gestorToken}`);
    expect(hojeRes.body.map((p: any) => p.forma)).toEqual(['pix']);

    const dinheiro = await request(app)
      .get('/api/pagamentos')
      .query({ forma: 'dinheiro', tipo: 'fechamento' })
      .set('Authorization', `Bearer ${gestorToken}`);
    expect(dinheiro.body).toHaveLength(1);
    expect(dinheiro.body[0].cliente).toMatchObject({ origem: 'comanda', id: fechadaAntigaId });
  });

  it('profissional cannot read fechamentos or registros de pagamento', async () => {
    const comandas = await request(app).get('/api/comandas').set('Authorization', `Bearer ${profissionalToken}`);
    const pagamentos = await request(app).get('/api/pagamentos').set('Authorization', `Bearer ${profissionalToken}`);
    expect(comandas.status).toBe(403);
    expect(pagamentos.status).toBe(403);
  });
});
