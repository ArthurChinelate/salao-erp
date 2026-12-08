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

function proximaSegunda(): string {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  while (d.getDay() !== 1) d.setDate(d.getDate() + 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

describe('duração do serviço por profissional', () => {
  let salaoId: number;
  let gestorToken: string;
  let profToken: string;
  let outroProfToken: string;
  let servicoId: number;
  let outroServicoId: number;
  let profissionalId: number;
  let outroProfissionalId: number;
  let clienteId: number;

  beforeAll(async () => {
    salaoId = await createTestSalao();
    await seedHorarioPadrao(salaoId);
    const gestor = await createTestUsuario(salaoId, 'gestor');
    gestorToken = signTestToken({ id: gestor.id, tenantId: salaoId, papel: 'gestor' });
    const prof = await createTestUsuario(salaoId, 'profissional');
    profissionalId = await createTestProfissional(salaoId, prof.id);
    profToken = signTestToken({ id: prof.id, tenantId: salaoId, papel: 'profissional' });
    const outroProf = await createTestUsuario(salaoId, 'profissional');
    outroProfissionalId = await createTestProfissional(salaoId, outroProf.id);
    outroProfToken = signTestToken({ id: outroProf.id, tenantId: salaoId, papel: 'profissional' });
    servicoId = await createTestServico(salaoId, { duracaoMinutos: 30 });
    outroServicoId = await createTestServico(salaoId, { nome: 'Escova', duracaoMinutos: 45 });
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

  const putDuracoes = (token: string, id: number | 'me', duracoes: unknown) =>
    request(app)
      .put(`/api/profissionais/${id}/duracoes`)
      .set('Authorization', `Bearer ${token}`)
      .send({ duracoes });

  it("lists the profissional's serviços with the default until they set their own", async () => {
    const res = await request(app).get('/api/profissionais/me/duracoes').set('Authorization', `Bearer ${profToken}`);
    expect(res.status).toBe(200);
    expect(res.body.podeEditar).toBe(false);
    expect(res.body.servicos).toEqual([
      expect.objectContaining({ servicoId, duracaoPadrao: 30, duracaoMinutos: null }),
    ]);
  });

  it('refuses a profissional the gestor has not allowed', async () => {
    const res = await putDuracoes(profToken, 'me', [{ servicoId, duracaoMinutos: 60 }]);
    expect(res.status).toBe(403);
  });

  it("lets an allowed profissional set their own time, which drives their slots and agendamentos' fim", async () => {
    const equipe = await request(app).get('/api/equipe').set('Authorization', `Bearer ${gestorToken}`);
    const usuarioId = equipe.body.find((m: { profissionalId: number }) => m.profissionalId === profissionalId).id;
    const liberar = await request(app)
      .put(`/api/equipe/${usuarioId}`)
      .set('Authorization', `Bearer ${gestorToken}`)
      .send({ podeEditarDuracoes: true });
    expect(liberar.status).toBe(200);

    const res = await putDuracoes(profToken, 'me', [{ servicoId, duracaoMinutos: 60 }]);
    expect(res.status).toBe(200);

    const segunda = proximaSegunda();
    const slots = (id: number) =>
      request(app)
        .get('/api/agendamentos/disponibilidade')
        .set('Authorization', `Bearer ${gestorToken}`)
        .query({ servicoId, profissionalId: id, data: segunda });
    expect((await slots(profissionalId)).body.slots.at(-1)).toBe('18:00'); // 60 min before 19:00
    expect((await slots(outroProfissionalId)).body.slots.at(-1)).toBe('18:30'); // still the 30 min default

    const criado = await request(app)
      .post('/api/agendamentos')
      .set('Authorization', `Bearer ${gestorToken}`)
      .send({ clienteId, servicoId, profissionalId, inicio: new Date(`${segunda}T10:00:00`).toISOString() });
    expect(criado.status).toBe(201);
    expect(new Date(criado.body.fim).getTime() - new Date(criado.body.inicio).getTime()).toBe(60 * 60_000);
  });

  it("keeps a profissional's time when the gestor re-saves who performs the serviço", async () => {
    const res = await request(app)
      .put(`/api/servicos/${servicoId}/profissionais`)
      .set('Authorization', `Bearer ${gestorToken}`)
      .send({ profissionalIds: [profissionalId, outroProfissionalId] });
    expect(res.status).toBe(204);
    const { rows } = await queryWithTenant(
      salaoId,
      `SELECT duracao_minutos FROM servicos_profissionais WHERE servico_id = $1 AND profissional_id = $2`,
      [servicoId, profissionalId]
    );
    expect(rows[0].duracao_minutos).toBe(60);
  });

  it("rejects a serviço the profissional doesn't perform, and another profissional's page", async () => {
    expect((await putDuracoes(profToken, 'me', [{ servicoId: outroServicoId, duracaoMinutos: 20 }])).status).toBe(400);
    expect((await putDuracoes(profToken, outroProfissionalId, [{ servicoId, duracaoMinutos: 20 }])).status).toBe(403);
    expect((await putDuracoes(outroProfToken, 'me', [{ servicoId, duracaoMinutos: 20 }])).status).toBe(403);
  });

  it('lets the gestor set any profissional\'s time, and null goes back to the default', async () => {
    expect((await putDuracoes(gestorToken, outroProfissionalId, [{ servicoId, duracaoMinutos: 20 }])).status).toBe(200);
    expect((await putDuracoes(gestorToken, profissionalId, [{ servicoId, duracaoMinutos: null }])).status).toBe(200);
    const res = await request(app)
      .get(`/api/servicos/${servicoId}/profissionais`)
      .set('Authorization', `Bearer ${gestorToken}`);
    const porId = Object.fromEntries(res.body.map((p: { id: number; duracao_minutos: number }) => [p.id, p.duracao_minutos]));
    expect(porId).toEqual({ [profissionalId]: 30, [outroProfissionalId]: 20 });
  });

  it('validates the duração', async () => {
    expect((await putDuracoes(gestorToken, profissionalId, [{ servicoId, duracaoMinutos: 0 }])).status).toBe(400);
    expect((await putDuracoes(gestorToken, profissionalId, [{ servicoId, duracaoMinutos: 12.5 }])).status).toBe(400);
  });
});
