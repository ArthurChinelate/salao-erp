import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { app } from '../src/app';
import { pool, queryWithTenant } from '../src/config/db';
import {
  createTestSalao,
  destroyTestSalao,
  createTestUsuario,
  createTestProfissional,
  createTestServico,
  createTestContaCliente,
  seedHorarioPadrao,
} from './helpers/tenant';

const paraData = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
// The next domingo from tomorrow on: none of its times are past yet, and it
// always falls inside "Agendar"'s 7-day list (AGENDAR_DIAS). Starting two
// days out picked a domingo 8 days away whenever the suite ran on a sábado.
const proximoDomingo = () => {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  while (d.getDay() !== 0) d.setDate(d.getDate() + 1);
  return paraData(d);
};

// A profissional's own working hours win over the salão's: Ana works
// domingo 10:00–14:00 and segunda 07:00–21:00, while the salão
// (seedHorarioPadrao) is closed on domingo and opens 09:00–19:00. Bia
// never set hours, so she follows the salão. The online booking, the
// public 3-month Agenda and the booking itself must all agree.
describe("Profissional's own hours when the salão is closed", () => {
  let salaoId: number;
  let slug: string;
  let servicoId: number;
  let anaId: number;
  let biaId: number;
  let cliente: Awaited<ReturnType<typeof createTestContaCliente>>;
  const domingo = proximoDomingo();

  beforeAll(async () => {
    salaoId = await createTestSalao('Horario Proprio');
    await seedHorarioPadrao(salaoId);
    await pool.query(`UPDATE saloes SET pagina_publicada = true WHERE id = $1`, [salaoId]);
    slug = (await pool.query('SELECT slug FROM saloes WHERE id = $1', [salaoId])).rows[0].slug;

    anaId = await createTestProfissional(salaoId, (await createTestUsuario(salaoId, 'profissional', { nome: 'Ana' })).id);
    biaId = await createTestProfissional(salaoId, (await createTestUsuario(salaoId, 'profissional', { nome: 'Bia' })).id);
    servicoId = await createTestServico(salaoId, { nome: 'Corte', duracaoMinutos: 60, valor: 80 });
    for (const id of [anaId, biaId]) {
      await queryWithTenant(
        salaoId,
        `INSERT INTO servicos_profissionais (salao_id, servico_id, profissional_id) VALUES ($1, $2, $3)`,
        [salaoId, servicoId, id]
      );
    }
    for (let dia = 0; dia < 7; dia++) {
      const [trabalha, inicio, fim] = dia === 0 ? [true, '10:00', '14:00'] : dia === 1 ? [true, '07:00', '21:00'] : [false, null, null];
      await queryWithTenant(
        salaoId,
        `INSERT INTO horarios_profissionais (salao_id, profissional_id, dia_semana, trabalha, inicio, fim)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [salaoId, anaId, dia, trabalha, inicio, fim]
      );
    }
    cliente = await createTestContaCliente(slug, { nome: 'Clara Dias', telefone: '(11) 97777-0101' });
  });

  afterAll(async () => {
    await destroyTestSalao(salaoId);
  });

  it('online booking offers her hours on the closed domingo, and only hers', async () => {
    const res = await request(app).get(`/api/public/saloes/${slug}/agendamento/horarios`).query({ servicoId });
    const dia = (res.body.dias as Array<{ data: string; horarios: string[] }>).find((d) => d.data === domingo);
    expect(dia?.horarios[0]).toBe('10:00');
    expect(dia?.horarios.at(-1)).toBe('13:00');

    const daBia = await request(app)
      .get(`/api/public/saloes/${slug}/agendamento/horarios`)
      .query({ servicoId, profissionalId: biaId });
    expect(daBia.body.dias.some((d: { data: string }) => d.data === domingo)).toBe(false);
  });

  it('the public Agenda shows her expediente on the domingo, and beyond the salão hours on segunda', async () => {
    const res = await request(app).get(`/api/public/saloes/${slug}/agenda`).query({ de: domingo, ate: domingo });
    expect(res.status).toBe(200);
    expect(res.body.dias[0].profissionais).toEqual([
      { id: anaId, expediente: { inicio: '10:00', fim: '14:00' }, livres: [{ inicio: '10:00', fim: '14:00' }] },
    ]);

    const segunda = new Date(`${domingo}T12:00:00`);
    segunda.setDate(segunda.getDate() + 1);
    const seg = await request(app)
      .get(`/api/public/saloes/${slug}/agenda`)
      .query({ de: paraData(segunda), ate: paraData(segunda) });
    const ana = seg.body.dias[0].profissionais.find((p: { id: number }) => p.id === anaId);
    expect(ana.expediente).toEqual({ inicio: '07:00', fim: '21:00' });
  });

  it('a cliente can book her on the domingo', async () => {
    const res = await request(app)
      .post(`/api/public/saloes/${slug}/agendamentos`)
      .set('Authorization', `Bearer ${cliente.token}`)
      .send({ servicoId, profissionalId: anaId, data: domingo, hora: '10:00' });
    expect(res.status).toBe(201);

    // The no-overlap rules still hold inside her own hours.
    const deNovo = await request(app)
      .post(`/api/public/saloes/${slug}/agendamentos`)
      .set('Authorization', `Bearer ${cliente.token}`)
      .send({ servicoId, profissionalId: anaId, data: domingo, hora: '10:30' });
    expect(deNovo.status).toBeGreaterThanOrEqual(400);
  });
});
