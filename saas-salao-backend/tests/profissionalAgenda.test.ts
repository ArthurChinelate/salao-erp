import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { app } from '../src/app';
import {
  createTestSalao,
  destroyTestSalao,
  createTestUsuario,
  signTestToken,
  seedHorarioPadrao,
  createTestServico,
  createTestProfissional,
  createTestCliente,
} from './helpers/tenant';
import { queryWithTenant } from '../src/config/db';

function proximaSegundaAs(hora: number): string {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  while (d.getDay() !== 1) d.setDate(d.getDate() + 1);
  d.setHours(hora, 0, 0, 0);
  return d.toISOString();
}

describe('profissional agendando na própria agenda', () => {
  let salaoId: number;
  let gestorToken: string;
  let recepcaoToken: string;
  let profToken: string;
  let profUsuarioId: number;
  let profissionalId: number;
  let outroProfissionalId: number;
  let servicoId: number;
  let clienteId: number;

  beforeAll(async () => {
    salaoId = await createTestSalao();
    await seedHorarioPadrao(salaoId);
    const gestor = await createTestUsuario(salaoId, 'gestor');
    gestorToken = signTestToken({ id: gestor.id, tenantId: salaoId, papel: 'gestor' });
    const recepcao = await createTestUsuario(salaoId, 'recepcao');
    recepcaoToken = signTestToken({ id: recepcao.id, tenantId: salaoId, papel: 'recepcao' });
    const prof = await createTestUsuario(salaoId, 'profissional');
    profUsuarioId = prof.id;
    profissionalId = await createTestProfissional(salaoId, prof.id);
    profToken = signTestToken({ id: prof.id, tenantId: salaoId, papel: 'profissional' });
    const outro = await createTestUsuario(salaoId, 'profissional');
    outroProfissionalId = await createTestProfissional(salaoId, outro.id);
    servicoId = await createTestServico(salaoId, { duracaoMinutos: 30 });
    clienteId = await createTestCliente(salaoId);
    await queryWithTenant(
      salaoId,
      `INSERT INTO servicos_profissionais (salao_id, servico_id, profissional_id) VALUES ($1, $2, $3), ($1, $2, $4)`,
      [salaoId, servicoId, profissionalId, outroProfissionalId]
    );
  });

  afterAll(async () => {
    await destroyTestSalao(salaoId);
  });

  const agendar = (token: string, body: Record<string, unknown>) =>
    request(app)
      .post('/api/agendamentos')
      .set('Authorization', `Bearer ${token}`)
      .send({ clienteId, servicoIds: [servicoId], profissionalId, inicio: proximaSegundaAs(10), ...body });

  const liberar = (podeAgendar: boolean) =>
    request(app).put(`/api/equipe/${profUsuarioId}`).set('Authorization', `Bearer ${gestorToken}`).send({ podeAgendar });

  it('is off by default: the profissional is refused and /auth/me says so', async () => {
    const me = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${profToken}`);
    expect(me.body).toMatchObject({ profissionalId, podeAgendar: false });

    const res = await agendar(profToken, {});
    expect(res.status).toBe(403);
    const cliente = await request(app)
      .post('/api/clientes')
      .set('Authorization', `Bearer ${profToken}`)
      .send({ nome: 'Nova', telefone: '11911112222' });
    expect(cliente.status).toBe(403);
  });

  it('only the gestor can turn it on, and Equipe lists it', async () => {
    const recepcao = await request(app)
      .put(`/api/equipe/${profUsuarioId}`)
      .set('Authorization', `Bearer ${recepcaoToken}`)
      .send({ podeAgendar: true });
    expect(recepcao.status).toBe(403);

    expect((await liberar(true)).status).toBe(200);
    const equipe = await request(app).get('/api/equipe').set('Authorization', `Bearer ${gestorToken}`);
    expect(equipe.body.find((m: { id: number }) => m.id === profUsuarioId).podeAgendar).toBe(true);
    const me = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${profToken}`);
    expect(me.body.podeAgendar).toBe(true);
  });

  it('once allowed, books in their own agenda and can register a new cliente', async () => {
    const cliente = await request(app)
      .post('/api/clientes')
      .set('Authorization', `Bearer ${profToken}`)
      .send({ nome: 'Nova Cliente', telefone: '11933334444' });
    expect(cliente.status).toBe(201);

    const res = await agendar(profToken, { clienteId: cliente.body.id });
    expect(res.status).toBe(201);
    expect(res.body.profissional.id).toBe(profissionalId);

    // The usual overlap rule still applies.
    const deNovo = await agendar(profToken, {});
    expect(deNovo.status).toBe(409);
  });

  it("never in someone else's agenda, and leaves sinais to the recepção", async () => {
    const outro = await agendar(profToken, { profissionalId: outroProfissionalId, inicio: proximaSegundaAs(14) });
    expect(outro.status).toBe(403);

    const comSinal = await agendar(profToken, { inicio: proximaSegundaAs(15), sinalForma: 'pix', sinalValor: 20 });
    expect(comSinal.status).toBe(403);
  });

  it('turning it off again blocks them; gestor and recepção are unaffected', async () => {
    expect((await liberar(false)).status).toBe(200);
    expect((await agendar(profToken, { inicio: proximaSegundaAs(16) })).status).toBe(403);
    expect((await agendar(recepcaoToken, { inicio: proximaSegundaAs(16) })).status).toBe(201);
  });
});
