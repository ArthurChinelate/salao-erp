import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { app } from '../src/app';
import {
  createTestSalao,
  destroyTestSalao,
  createTestUsuario,
  signTestToken,
  createTestCliente,
  createTestProfissional,
} from './helpers/tenant';
import { queryWithTenant } from '../src/config/db';

const diasAtras = (dias: number) => new Date(Date.now() - dias * 24 * 60 * 60 * 1000);

describe('crm / reengajamento', () => {
  let salaoId: number;
  let gestorId: number;
  let gestorToken: string;
  let recepcaoToken: string;
  let profissionalToken: string;
  let servicoId: number;
  let profissionalId: number;

  const agendar = (clienteId: number, inicio: Date, status: string) =>
    queryWithTenant(
      salaoId,
      `INSERT INTO agendamentos (salao_id, cliente_id, servico_id, profissional_id, inicio, fim, valor, status)
       VALUES ($1, $2, $3, $4, $5, $5::timestamptz + interval '30 minutes', 50, $6)`,
      [salaoId, clienteId, servicoId, profissionalId, inicio, status]
    );

  beforeAll(async () => {
    salaoId = await createTestSalao();
    const gestor = await createTestUsuario(salaoId, 'gestor');
    gestorId = gestor.id;
    gestorToken = signTestToken({ id: gestor.id, tenantId: salaoId, papel: 'gestor' });
    const recepcao = await createTestUsuario(salaoId, 'recepcao');
    recepcaoToken = signTestToken({ id: recepcao.id, tenantId: salaoId, papel: 'recepcao' });
    const prof = await createTestUsuario(salaoId, 'profissional');
    profissionalToken = signTestToken({ id: prof.id, tenantId: salaoId, papel: 'profissional' });
    profissionalId = await createTestProfissional(salaoId, prof.id);
    const {
      rows: [s],
    } = await queryWithTenant(
      salaoId,
      `INSERT INTO servicos (salao_id, nome_mostra, nome_consulta, duracao_minutos, valor, tempo_retorno_dias) VALUES ($1, 'Corte', 'Corte', 30, 50, 30) RETURNING id`,
      [salaoId]
    );
    servicoId = s.id;
  });

  afterAll(async () => {
    await destroyTestSalao(salaoId);
  });

  it('lists vencidos with priority, excluding recent visits and clientes already rebooked', async () => {
    const alta = await createTestCliente(salaoId, { nome: 'Alta Prioridade' });
    await agendar(alta, diasAtras(70), 'concluido'); // 70/30 >= 2x

    const baixa = await createTestCliente(salaoId, { nome: 'Baixa Prioridade' });
    await agendar(baixa, diasAtras(35), 'concluido');

    const recente = await createTestCliente(salaoId, { nome: 'Veio Recentemente' });
    await agendar(recente, diasAtras(10), 'concluido');

    const reagendada = await createTestCliente(salaoId, { nome: 'Já Reagendou' });
    await agendar(reagendada, diasAtras(70), 'concluido');
    await agendar(reagendada, new Date(Date.now() + 2 * 24 * 60 * 60 * 1000), 'confirmado');

    const res = await request(app).get('/api/crm/vencidos').set('Authorization', `Bearer ${recepcaoToken}`);
    expect(res.status).toBe(200);
    const porNome = Object.fromEntries(res.body.clientes.map((c: any) => [c.clienteNome, c]));
    expect(Object.keys(porNome).sort()).toEqual(['Alta Prioridade', 'Baixa Prioridade']);
    expect(porNome['Alta Prioridade']).toMatchObject({ prioridade: 'alta', ultimoContato: null });
    expect(porNome['Alta Prioridade'].clienteTelefone).toBeTruthy();
    expect(porNome['Baixa Prioridade'].prioridade).toBe('baixa');
    expect(res.body.mensagensEnviadasMes).toBe(0);

    // Dashboard card reads the same list.
    const dash = await request(app).get('/api/dashboard').set('Authorization', `Bearer ${gestorToken}`);
    expect(dash.body.reengajamento.total).toBe(2);
  });

  it('registers a contato: records author + prioridade and bumps the monthly counter', async () => {
    const lista = await request(app).get('/api/crm/vencidos').set('Authorization', `Bearer ${gestorToken}`);
    const alvo = lista.body.clientes.find((c: any) => c.clienteNome === 'Alta Prioridade');

    const res = await request(app)
      .post(`/api/crm/vencidos/${alvo.clienteId}/contato`)
      .set('Authorization', `Bearer ${gestorToken}`);
    expect(res.status).toBe(201);

    const {
      rows: [msg],
    } = await queryWithTenant(salaoId, `SELECT prioridade, enviado_por FROM mensagens_reengajamento WHERE cliente_id = $1`, [
      alvo.clienteId,
    ]);
    expect(msg).toMatchObject({ prioridade: 'alta', enviado_por: gestorId });

    const depois = await request(app).get('/api/crm/vencidos').set('Authorization', `Bearer ${gestorToken}`);
    expect(depois.body.mensagensEnviadasMes).toBe(1);
    expect(depois.body.clientes.find((c: any) => c.clienteId === alvo.clienteId).ultimoContato).not.toBeNull();
  });

  it('404s registering a contato for a cliente who is not vencido', async () => {
    const naoVencida = await createTestCliente(salaoId);
    const res = await request(app)
      .post(`/api/crm/vencidos/${naoVencida}/contato`)
      .set('Authorization', `Bearer ${gestorToken}`);
    expect(res.status).toBe(404);
  });

  it('is closed to profissional', async () => {
    const res = await request(app).get('/api/crm/vencidos').set('Authorization', `Bearer ${profissionalToken}`);
    expect(res.status).toBe(403);
  });
});
