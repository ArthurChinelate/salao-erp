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

function proximaDataComDiaSemana(diaSemana: number): string {
  const d = new Date();
  d.setDate(d.getDate() + 1); // never "today", avoids any already-passed-slots edge case
  while (d.getDay() !== diaSemana) d.setDate(d.getDate() + 1);
  const ano = d.getFullYear();
  const mes = String(d.getMonth() + 1).padStart(2, '0');
  const dia = String(d.getDate()).padStart(2, '0');
  return `${ano}-${mes}-${dia}`;
}

describe('GET /api/agendamentos/disponibilidade', () => {
  let salaoId: number;
  let token: string;
  let servicoId: number;
  let profissionalId: number;
  let clienteId: number;

  beforeAll(async () => {
    salaoId = await createTestSalao();
    await seedHorarioPadrao(salaoId); // 09:00-19:00, domingo fechado — matches the old hardcoded defaults
    const gestor = await createTestUsuario(salaoId, 'gestor');
    token = signTestToken({ id: gestor.id, tenantId: salaoId, papel: 'gestor' });
    servicoId = await createTestServico(salaoId, { duracaoMinutos: 30 });
    const profissionalUsuario = await createTestUsuario(salaoId, 'profissional');
    profissionalId = await createTestProfissional(salaoId, profissionalUsuario.id);
    clienteId = await createTestCliente(salaoId);
  });

  afterAll(async () => {
    await destroyTestSalao(salaoId);
  });

  it('returns no slots on a closed day (domingo)', async () => {
    const domingo = proximaDataComDiaSemana(0);
    const res = await request(app)
      .get('/api/agendamentos/disponibilidade')
      .set('Authorization', `Bearer ${token}`)
      .query({ servicoId, profissionalId, data: domingo });

    expect(res.status).toBe(200);
    expect(res.body.slots).toEqual([]);
    expect(res.body.motivo).toBeTruthy();
  });

  it('generates 15-minute slots bounded by open hours on an open day', async () => {
    const segunda = proximaDataComDiaSemana(1);
    const res = await request(app)
      .get('/api/agendamentos/disponibilidade')
      .set('Authorization', `Bearer ${token}`)
      .query({ servicoId, profissionalId, data: segunda });

    expect(res.status).toBe(200);
    expect(res.body.slots[0]).toBe('09:00');
    expect(res.body.slots.at(-1)).toBe('18:30'); // last slot that still fits a 30min service before 19:00
    expect(res.body.slots).toHaveLength(39);
  });

  it('excludes slots that overlap an existing agendamento', async () => {
    const terca = proximaDataComDiaSemana(2);
    const [ano, mes, dia] = terca.split('-').map(Number);
    const inicio = new Date(ano, mes - 1, dia, 9, 0);
    const fim = new Date(ano, mes - 1, dia, 9, 30);

    await queryWithTenant(
      salaoId,
      `INSERT INTO agendamentos (salao_id, cliente_id, servico_id, profissional_id, inicio, fim, valor, status)
       VALUES ($1, $2, $3, $4, $5, $6, 50, 'confirmado')`,
      [salaoId, clienteId, servicoId, profissionalId, inicio, fim]
    );

    const res = await request(app)
      .get('/api/agendamentos/disponibilidade')
      .set('Authorization', `Bearer ${token}`)
      .query({ servicoId, profissionalId, data: terca });

    expect(res.body.slots).not.toContain('09:00');
    expect(res.body.slots).not.toContain('09:15');
    expect(res.body.slots).toContain('09:30');
  });

  it('still offers times to remarcar an agendamento whose serviço was deactivated after booking', async () => {
    const servicoDesativadoId = await createTestServico(salaoId, { duracaoMinutos: 30 });
    const quarta = proximaDataComDiaSemana(3);
    const [ano, mes, dia] = quarta.split('-').map(Number);
    const criado = await queryWithTenant(
      salaoId,
      `INSERT INTO agendamentos (salao_id, cliente_id, servico_id, profissional_id, inicio, fim, valor, status)
       VALUES ($1, $2, $3, $4, $5, $6, 50, 'confirmado') RETURNING id`,
      [salaoId, clienteId, servicoDesativadoId, profissionalId, new Date(ano, mes - 1, dia, 10, 0), new Date(ano, mes - 1, dia, 10, 30)]
    );
    const agendamentoId = criado.rows[0].id;
    await queryWithTenant(salaoId, `UPDATE servicos SET ativo = false WHERE id = $1`, [servicoDesativadoId]);

    // A new booking can't pick the inactive serviço...
    const nova = await request(app)
      .get('/api/agendamentos/disponibilidade')
      .set('Authorization', `Bearer ${token}`)
      .query({ servicoId: servicoDesativadoId, profissionalId, data: quarta });
    expect(nova.status).toBe(404);

    // ...but the agendamento already booked with it can still be remarcado.
    const res = await request(app)
      .get('/api/agendamentos/disponibilidade')
      .set('Authorization', `Bearer ${token}`)
      .query({ servicoId: servicoDesativadoId, profissionalId, data: quarta, agendamentoId });
    expect(res.status).toBe(200);
    expect(res.body.slots).toContain('09:00');
    expect(res.body.slots).toContain('10:00'); // its own current time counts as free

    const novoInicio = new Date(ano, mes - 1, dia, 14, 0);
    const put = await request(app)
      .put(`/api/agendamentos/${agendamentoId}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ inicio: novoInicio.toISOString(), profissionalId });
    expect(put.status).toBe(200);
    expect(new Date(put.body.inicio).getTime()).toBe(novoInicio.getTime());
  });
});
