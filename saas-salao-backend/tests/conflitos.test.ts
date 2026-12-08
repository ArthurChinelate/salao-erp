import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { app } from '../src/app';
import { pool, queryWithTenant } from '../src/config/db';
import { criarAgendamento, deData, horariosLivres } from '../src/agendamento/autoatendimento';
import {
  createTestSalao,
  destroyTestSalao,
  createTestUsuario,
  createTestProfissional,
  createTestServico,
  createTestCliente,
  createTestContaCliente,
  seedHorarioPadrao,
  signTestToken,
} from './helpers/tenant';

const paraData = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
// The first date `dias` or more days out that isn't a domingo (closed in seedHorarioPadrao).
const diaUtilDaqui = (dias: number) => {
  const d = new Date();
  d.setDate(d.getDate() + dias);
  if (d.getDay() === 0) d.setDate(d.getDate() + 1);
  return paraData(d);
};

// A profissional can't be in two atendimentos at once: every booking path
// refuses (and stops offering) a time overlapping one of their non-cancelado
// agendamentos, using each one's real span. A cliente may have overlapping
// agendamentos as long as they're with different profissionais.
describe('overlapping agendamentos', () => {
  let salaoId: number;
  let slug: string;
  let gestorToken: string;
  let corteId: number; // Ana 30 min, Bia 60 min (her own time)
  let coloracaoId: number; // Carla, 90 min
  let anaId: number;
  let biaId: number;
  let carlaId: number;
  let marina: Awaited<ReturnType<typeof createTestContaCliente>>;
  let marinaId: number;
  let outraClienteId: number;
  const auth = () => ({ Authorization: `Bearer ${gestorToken}` });

  // Days far enough apart that each block starts clean.
  const D_AGENDA = diaUtilDaqui(2);
  const D_PUBLICO = diaUtilDaqui(4);
  const D_AUTO = diaUtilDaqui(6);

  beforeAll(async () => {
    salaoId = await createTestSalao('Cliente Ocupado');
    await seedHorarioPadrao(salaoId);
    await pool.query(`UPDATE saloes SET pagina_publicada = true WHERE id = $1`, [salaoId]);
    slug = (await pool.query('SELECT slug FROM saloes WHERE id = $1', [salaoId])).rows[0].slug;
    const gestor = await createTestUsuario(salaoId, 'gestor');
    gestorToken = signTestToken({ id: gestor.id, tenantId: salaoId, papel: 'gestor' });

    for (const [nome, set] of [
      ['Ana Souza', (id: number) => (anaId = id)],
      ['Bia Lima', (id: number) => (biaId = id)],
      ['Carla Dias', (id: number) => (carlaId = id)],
    ] as const) {
      const u = await createTestUsuario(salaoId, 'profissional', { nome });
      set(await createTestProfissional(salaoId, u.id));
    }

    corteId = await createTestServico(salaoId, { nome: 'Corte feminino', duracaoMinutos: 30, valor: 80 });
    coloracaoId = await createTestServico(salaoId, { nome: 'Coloração', duracaoMinutos: 90, valor: 200 });
    await queryWithTenant(
      salaoId,
      `INSERT INTO servicos_profissionais (salao_id, servico_id, profissional_id, duracao_minutos)
       VALUES ($1, $2, $3, NULL), ($1, $2, $4, 60), ($1, $5, $6, NULL)`,
      [salaoId, corteId, anaId, biaId, coloracaoId, carlaId]
    );

    marina = await createTestContaCliente(slug, { nome: 'Marina Lopes', telefone: '(11) 97777-0101' });
    marinaId = (
      await queryWithTenant(salaoId, `SELECT cliente_id FROM contas_clientes WHERE email = $1`, [marina.email])
    ).rows[0].cliente_id;
    outraClienteId = await createTestCliente(salaoId, { nome: 'Outra Cliente' });

    // Marina's coloração with Carla, 14:00-15:30, on every test day.
    for (const data of [D_AGENDA, D_PUBLICO, D_AUTO]) {
      const res = await agendar(marinaId, coloracaoId, carlaId, data, '14:00');
      expect(res.status).toBe(201);
    }
  });

  afterAll(async () => {
    await destroyTestSalao(salaoId);
  });

  const agendar = (clienteId: number, servicoId: number, profissionalId: number, data: string, hora: string) =>
    request(app)
      .post('/api/agendamentos')
      .set(auth())
      .send({ clienteId, servicoId, profissionalId, inicio: deData(data, hora).toISOString() });

  describe('Agenda (staff booking by hand)', () => {
    it('lets the cliente book another profissional at the same time', async () => {
      // Marina has a coloração with Carla 14:00-15:30.
      const res = await agendar(marinaId, corteId, anaId, D_AGENDA, '14:30');
      expect(res.status).toBe(201);
    });

    it('refuses double-booking the profissional, naming them, for the same cliente or another', async () => {
      const mensagem =
        'Carla Dias já tem um atendimento das 14:00 às 15:30 nesse horário. Escolha outro horário ou profissional.';
      const mesma = await agendar(marinaId, coloracaoId, carlaId, D_AGENDA, '15:00');
      expect(mesma.status).toBe(409);
      expect(mesma.body.error).toBe(mensagem);
      const outra = await agendar(outraClienteId, coloracaoId, carlaId, D_AGENDA, '13:00');
      expect(outra.status).toBe(409);
      expect(outra.body.error).toBe(mensagem);
      expect((await agendar(outraClienteId, coloracaoId, carlaId, D_AGENDA, '15:30')).status).toBe(201);
    });

    it('uses the profissional’s own duração: Bia’s 60-min corte at 11:15 runs into her 12:00, a 30-min one wouldn’t', async () => {
      expect((await agendar(outraClienteId, corteId, biaId, D_AGENDA, '12:00')).status).toBe(201);
      expect((await agendar(marinaId, corteId, biaId, D_AGENDA, '11:15')).status).toBe(409);
      expect((await agendar(marinaId, corteId, biaId, D_AGENDA, '11:00')).status).toBe(201); // back to back
    });

    it('ignores cancelado agendamentos', async () => {
      const primeiro = await agendar(marinaId, corteId, anaId, D_AGENDA, '10:00');
      expect(primeiro.status).toBe(201);
      await request(app).delete(`/api/agendamentos/${primeiro.body.id}`).set(auth());
      expect((await agendar(outraClienteId, corteId, anaId, D_AGENDA, '10:00')).status).toBe(201);
    });

    it('refuses remarcar onto a busy profissional, but a move overlapping only its own old time is fine', async () => {
      const criado = await agendar(outraClienteId, corteId, anaId, D_AGENDA, '17:00');
      expect(criado.status).toBe(201);
      const remarcar = (hora: string) =>
        request(app)
          .put(`/api/agendamentos/${criado.body.id}`)
          .set(auth())
          .send({ inicio: deData(D_AGENDA, hora).toISOString() });

      const sobre = await remarcar('14:45'); // Ana has Marina 14:30-15:00
      expect(sobre.status).toBe(409);
      expect(sobre.body.error).toContain('Ana Souza já tem um atendimento das 14:30 às 15:00');
      const { rows } = await queryWithTenant(salaoId, `SELECT inicio FROM agendamentos WHERE id = $1`, [criado.body.id]);
      expect(new Date(rows[0].inicio).getTime()).toBe(deData(D_AGENDA, '17:00').getTime());

      expect((await remarcar('17:15')).status).toBe(200);
    });

    it('disponibilidade frees the agendamento being remarcado', async () => {
      const disp = (query: Record<string, unknown>) =>
        request(app)
          .get('/api/agendamentos/disponibilidade')
          .set(auth())
          .query({ servicoId: coloracaoId, profissionalId: carlaId, data: D_PUBLICO, ...query });
      expect((await disp({})).body.slots).not.toContain('14:15');

      const { rows } = await queryWithTenant(
        salaoId,
        `SELECT id FROM agendamentos WHERE cliente_id = $1 AND servico_id = $2 AND inicio = $3`,
        [marinaId, coloracaoId, deData(D_PUBLICO, '14:00')]
      );
      const remarcando = await disp({ agendamentoId: rows[0].id });
      expect(remarcando.body.slots).toContain('14:15');
      expect(remarcando.body.clienteOcupado).toBeUndefined();
    });
  });

  describe('página pública and the bot', () => {
    it('offers a logged-in client times overlapping their agendamento with someone else', async () => {
      const res = await request(app)
        .get(`/api/public/saloes/${slug}/agendamento/horarios`)
        .set('Authorization', `Bearer ${marina.token}`)
        .query({ servicoId: corteId, profissionalId: anaId });
      const doDia = (res.body.dias as Array<{ data: string; horarios: string[] }>).find((d) => d.data === D_PUBLICO);
      expect(doDia?.horarios).toContain('14:30');
    });

    it('books online at the same time as their agendamento with another profissional', async () => {
      const res = await request(app)
        .post(`/api/public/saloes/${slug}/agendamentos`)
        .set('Authorization', `Bearer ${marina.token}`)
        .send({ servicoId: corteId, profissionalId: anaId, data: D_PUBLICO, hora: '14:30' });
      expect(res.status).toBe(201);
    });

    it('self-service (the bot) books another profissional at the same time, but never a busy one', async () => {
      const agora = new Date();
      expect((await horariosLivres(salaoId, corteId, anaId, D_AUTO, agora)).map((l) => l.hora)).toContain('14:00');
      const ok = await criarAgendamento(salaoId, marinaId, corteId, anaId, D_AUTO, '14:00', 'bot');
      expect(ok.ok).toBe(true);
      expect(await criarAgendamento(salaoId, outraClienteId, corteId, anaId, D_AUTO, '14:00', 'bot')).toEqual({
        ok: false,
        motivo: 'indisponivel',
      });
    });
  });
});
