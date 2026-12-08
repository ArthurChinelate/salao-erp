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

describe('createAgendamento', () => {
  let salaoId: number;
  let gestorToken: string;
  let clienteId: number;
  let servicoId: number;
  let profissionalId: number;
  let outroServicoId: number;
  let outroProfissionalId: number;

  beforeAll(async () => {
    salaoId = await createTestSalao();
    const gestor = await createTestUsuario(salaoId, 'gestor');
    gestorToken = signTestToken({ id: gestor.id, tenantId: salaoId, papel: 'gestor' });
    const prof = await createTestUsuario(salaoId, 'profissional');
    profissionalId = await createTestProfissional(salaoId, prof.id);
    clienteId = await createTestCliente(salaoId);
    servicoId = await createTestServico(salaoId);
    await queryWithTenant(
      salaoId,
      `INSERT INTO servicos_profissionais (salao_id, servico_id, profissional_id) VALUES ($1, $2, $3)`,
      [salaoId, servicoId, profissionalId]
    );

    // A second serviço only a second profissional performs.
    outroServicoId = await createTestServico(salaoId, { nome: 'Coloração', valor: 200, duracaoMinutos: 90 });
    const outroProf = await createTestUsuario(salaoId, 'profissional');
    outroProfissionalId = await createTestProfissional(salaoId, outroProf.id);
    await queryWithTenant(
      salaoId,
      `INSERT INTO servicos_profissionais (salao_id, servico_id, profissional_id) VALUES ($1, $2, $3)`,
      [salaoId, outroServicoId, outroProfissionalId]
    );
  });

  afterAll(async () => {
    await destroyTestSalao(salaoId);
  });

  // Each booking gets its own time: the same cliente can't be booked twice
  // over the same span (tests/clienteOcupado.test.ts).
  let proximo = 0;
  const criar = (extra: Record<string, unknown>) =>
    request(app)
      .post('/api/agendamentos')
      .set('Authorization', `Bearer ${gestorToken}`)
      .send({
        clienteId,
        servicoId,
        profissionalId,
        inicio: new Date(Date.now() + 86_400_000 + proximo++ * 4 * 3_600_000).toISOString(),
        ...extra,
      });

  it('records a PIX sinal as aguardando_validacao alongside the agendamento', async () => {
    const res = await criar({ sinalForma: 'pix', sinalValor: 20 });
    expect(res.status).toBe(201);
    const { rows } = await queryWithTenant(salaoId, `SELECT status, valor FROM pagamentos WHERE agendamento_id = $1`, [
      res.body.id,
    ]);
    expect(rows).toEqual([{ status: 'aguardando_validacao', valor: '20.00' }]);
  });

  it('rejects an invalid sinalForma with 400 and creates no agendamento', async () => {
    const { rows: antes } = await queryWithTenant(salaoId, `SELECT COUNT(*) FROM agendamentos`);
    const res = await criar({ sinalForma: 'boleto', sinalValor: 20 });
    expect(res.status).toBe(400);
    const { rows: depois } = await queryWithTenant(salaoId, `SELECT COUNT(*) FROM agendamentos`);
    expect(depois[0].count).toBe(antes[0].count);
  });

  it('records origem whatsapp when staff book a WhatsApp request by hand, recepcao by default', async () => {
    const pelaRecepcao = await criar({});
    expect(pelaRecepcao.body.origem).toBe('recepcao');

    const peloWhatsapp = await criar({ origem: 'whatsapp' });
    expect(peloWhatsapp.status).toBe(201);
    expect(peloWhatsapp.body.origem).toBe('whatsapp');

    const lista = await request(app)
      .get('/api/agendamentos')
      .query({ origem: 'bot,whatsapp' })
      .set('Authorization', `Bearer ${gestorToken}`);
    const ids = lista.body.map((a: { id: number }) => a.id);
    expect(ids).toContain(peloWhatsapp.body.id);
    expect(ids).not.toContain(pelaRecepcao.body.id);
  });

  it('refuses an origem only self-service may write (bot, online)', async () => {
    const { rows: antes } = await queryWithTenant(salaoId, `SELECT COUNT(*) FROM agendamentos`);
    for (const origem of ['bot', 'online', 'qualquer']) {
      const res = await criar({ origem });
      expect(res.status).toBe(400);
    }
    const { rows: depois } = await queryWithTenant(salaoId, `SELECT COUNT(*) FROM agendamentos`);
    expect(depois[0].count).toBe(antes[0].count);
  });

  describe('updateAgendamento (Editar)', () => {
    const editar = (id: number, body: Record<string, unknown>) =>
      request(app).put(`/api/agendamentos/${id}`).set('Authorization', `Bearer ${gestorToken}`).send(body);

    it('rejects a profissional who does not perform the serviço, leaving the agendamento untouched', async () => {
      const criado = await criar({});
      const res = await editar(criado.body.id, { servicoId: outroServicoId, profissionalId });
      expect(res.status).toBe(400);

      const { rows } = await queryWithTenant(salaoId, `SELECT servico_id, profissional_id FROM agendamentos WHERE id = $1`, [
        criado.body.id,
      ]);
      expect(rows[0]).toEqual({ servico_id: servicoId, profissional_id: profissionalId });
    });

    it('changing the serviço re-prices the agendamento and recomputes fim', async () => {
      const criado = await criar({});
      const res = await editar(criado.body.id, { servicoId: outroServicoId, profissionalId: outroProfissionalId });
      expect(res.status).toBe(200);

      const { rows } = await queryWithTenant(salaoId, `SELECT valor, inicio, fim FROM agendamentos WHERE id = $1`, [
        criado.body.id,
      ]);
      expect(rows[0].valor).toBe('200.00');
      expect((rows[0].fim.getTime() - rows[0].inicio.getTime()) / 60_000).toBe(90);
    });

    it('rescheduling alone keeps the current valor', async () => {
      const criado = await criar({});
      await queryWithTenant(salaoId, `UPDATE agendamentos SET valor = 42 WHERE id = $1`, [criado.body.id]);
      const res = await editar(criado.body.id, { inicio: new Date(Date.now() + 3 * 86_400_000).toISOString() });
      expect(res.status).toBe(200);
      const { rows } = await queryWithTenant(salaoId, `SELECT valor FROM agendamentos WHERE id = $1`, [criado.body.id]);
      expect(rows[0].valor).toBe('42.00');
    });
  });
});
