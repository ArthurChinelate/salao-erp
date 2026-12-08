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
  signTestToken,
} from './helpers/tenant';

const paraData = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const dataDaqui = (dias: number) => {
  const d = new Date();
  d.setDate(d.getDate() + dias);
  return paraData(d);
};
// The next date `dias` or more days out that isn't a domingo (closed in seedHorarioPadrao).
const diaUtilDaqui = (dias: number) => {
  const d = new Date();
  d.setDate(d.getDate() + dias);
  if (d.getDay() === 0) d.setDate(d.getDate() + 1);
  return paraData(d);
};

const slugDe = async (salaoId: number) =>
  (await pool.query('SELECT slug FROM saloes WHERE id = $1', [salaoId])).rows[0].slug as string;

describe('Agendar online from the public page', () => {
  let salaoId: number;
  let slug: string;
  let servicoId: number;
  let servicoSemProfissionalId: number;
  let anaId: number;
  let biaId: number;
  let outroSalaoId: number;
  let servicoDeOutroSalaoId: number;
  let marina: Awaited<ReturnType<typeof createTestContaCliente>>;
  let outroSlug: string;

  beforeAll(async () => {
    salaoId = await createTestSalao('Online');
    await seedHorarioPadrao(salaoId);
    await pool.query(`UPDATE saloes SET pagina_publicada = true WHERE id = $1`, [salaoId]);
    slug = await slugDe(salaoId);

    const ana = await createTestUsuario(salaoId, 'profissional', { nome: 'Ana Souza' });
    anaId = await createTestProfissional(salaoId, ana.id);
    const bia = await createTestUsuario(salaoId, 'profissional', { nome: 'Bia Lima' });
    biaId = await createTestProfissional(salaoId, bia.id);

    servicoId = await createTestServico(salaoId, { nome: 'Corte feminino', duracaoMinutos: 30, valor: 80 });
    servicoSemProfissionalId = await createTestServico(salaoId, { nome: 'Ninguém faz' });
    // Only Ana performs the corte.
    await queryWithTenant(
      salaoId,
      `INSERT INTO servicos_profissionais (salao_id, servico_id, profissional_id) VALUES ($1, $2, $3)`,
      [salaoId, servicoId, anaId]
    );

    outroSalaoId = await createTestSalao('Outro Online');
    await seedHorarioPadrao(outroSalaoId);
    servicoDeOutroSalaoId = await createTestServico(outroSalaoId, { nome: 'De outro' });
    await pool.query(`UPDATE saloes SET pagina_publicada = true WHERE id = $1`, [outroSalaoId]);
    outroSlug = await slugDe(outroSalaoId);

    marina = await createTestContaCliente(slug, { nome: 'Marina Lopes', telefone: '(11) 97777-0001' });
  });

  afterAll(async () => {
    await destroyTestSalao(salaoId);
    await destroyTestSalao(outroSalaoId);
  });

  const horarios = async (query: Record<string, string | number> = { servicoId }) => {
    const res = await request(app).get(`/api/public/saloes/${slug}/agendamento/horarios`).query(query);
    expect(res.status).toBe(200);
    return res.body.dias as Array<{ data: string; horarios: string[] }>;
  };

  const agendar = (body: Record<string, unknown>, token = marina.token) =>
    request(app).post(`/api/public/saloes/${slug}/agendamentos`).set('Authorization', `Bearer ${token}`).send(body);

  it('lists only bookable serviços, each with who performs it', async () => {
    const res = await request(app).get(`/api/public/saloes/${slug}/agendamento`);
    expect(res.status).toBe(200);
    expect(res.body.servicos).toEqual([
      {
        id: servicoId,
        nome: 'Corte feminino',
        categoria: null,
        duracaoMinutos: 30,
        valor: 80,
        sobConsulta: false,
        aPartirDe: false,
        profissionais: [{ id: anaId, nome: 'Ana Souza', duracaoMinutos: 30 }],
      },
    ]);
  });

  it('returns 404 for an unpublished page, like the page itself', async () => {
    await pool.query(`UPDATE saloes SET pagina_publicada = false WHERE id = $1`, [salaoId]);
    try {
      expect((await request(app).get(`/api/public/saloes/${slug}/agendamento`)).status).toBe(404);
      expect((await agendar({})).status).toBe(404);
    } finally {
      await pool.query(`UPDATE saloes SET pagina_publicada = true WHERE id = $1`, [salaoId]);
    }
  });

  it('offers only future times inside opening hours, never on domingo', async () => {
    const dias = await horarios();
    expect(dias.length).toBeGreaterThan(0);
    const agora = new Date();
    for (const { data, horarios: hs } of dias) {
      const [ano, mes, dia] = data.split('-').map(Number);
      expect(new Date(ano, mes - 1, dia).getDay()).not.toBe(0);
      for (const h of hs) {
        expect(h >= '09:00' && h <= '18:30').toBe(true);
        const [hh, mm] = h.split(':').map(Number);
        expect(new Date(ano, mes - 1, dia, hh, mm).getTime()).toBeGreaterThan(agora.getTime());
      }
    }
  });

  it('offers nothing for a profissional who does not perform the serviço', async () => {
    expect(await horarios({ servicoId, profissionalId: biaId })).toEqual([]);
    expect(await horarios({ servicoId: servicoSemProfissionalId })).toEqual([]);
  });

  it('books a free time with no preference, saved as origem online, and the time is then gone', async () => {
    const [{ data, horarios: hs }] = await horarios();
    const hora = hs[0];
    const res = await agendar({ servicoId, profissionalId: null, data, hora });
    expect(res.status).toBe(201);
    expect(res.body).toEqual({ servico: 'Corte feminino', profissional: 'Ana Souza', data, hora, nome: 'Marina Lopes' });

    const { rows } = await queryWithTenant(
      salaoId,
      `SELECT a.origem, a.status, a.profissional_id, a.valor, a.inicio, a.fim, c.nome, c.telefone
       FROM agendamentos a JOIN clientes c ON c.id = a.cliente_id WHERE c.telefone = '11977770001'`
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      origem: 'online',
      status: 'confirmado',
      profissional_id: anaId,
      valor: '80.00',
      nome: 'Marina Lopes',
    });
    expect(new Date(rows[0].fim).getTime() - new Date(rows[0].inicio).getTime()).toBe(30 * 60_000);

    const depois = (await horarios()).find((d) => d.data === data);
    expect(depois?.horarios ?? []).not.toContain(hora);

    const outra = await createTestContaCliente(slug);
    const deNovo = await agendar({ servicoId, profissionalId: anaId, data, hora }, outra.token);
    expect(deNovo.status).toBe(409);
  });

  it('lets staff list only the bookings made on the site (Atendimentos)', async () => {
    const recepcao = await createTestUsuario(salaoId, 'recepcao');
    const token = signTestToken({ id: recepcao.id, tenantId: salaoId, papel: 'recepcao' });
    const res = await request(app)
      .get('/api/agendamentos')
      .query({ origem: 'online', inicio: new Date().toISOString() })
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body.length).toBeGreaterThan(0);
    expect(res.body.every((a: { origem: string }) => a.origem === 'online')).toBe(true);
    expect(res.body.map((a: { cliente: { nome: string } }) => a.cliente.nome)).toContain('Marina Lopes');

    const recepcaoRes = await request(app)
      .get('/api/agendamentos')
      .query({ origem: 'recepcao' })
      .set('Authorization', `Bearer ${token}`);
    expect(recepcaoRes.body.some((a: { origem: string }) => a.origem === 'online')).toBe(false);
  });

  it('requires a client account of this same salão to book', async () => {
    const [{ data, horarios: hs }] = await horarios();
    const body = { servicoId, profissionalId: null, data, hora: hs[0] };
    expect((await request(app).post(`/api/public/saloes/${slug}/agendamentos`).send(body)).status).toBe(401);
    // A staff login is not a client account.
    const gestor = await createTestUsuario(salaoId, 'gestor');
    const tokenGestor = signTestToken({ id: gestor.id, tenantId: salaoId, papel: 'gestor' });
    expect((await agendar(body, tokenGestor)).status).toBe(401);
    // An account from another salão doesn't open this one.
    const deOutro = await createTestContaCliente(outroSlug);
    expect((await agendar(body, deOutro.token)).status).toBe(401);
  });

  it('refuses times the page would not offer', async () => {
    const [{ data }] = await horarios();
    const base = { servicoId, profissionalId: null };
    // Before opening, a time off the grid, Bia (doesn't do the corte), a past day, too far ahead.
    expect((await agendar({ ...base, data, hora: '07:00' })).status).toBe(409);
    expect((await agendar({ ...base, data, hora: '10:07' })).status).toBe(409);
    expect((await agendar({ ...base, profissionalId: biaId, data, hora: '10:00' })).status).toBe(409);
    expect((await agendar({ ...base, data: '2020-01-02', hora: '10:00' })).status).toBe(409);
    expect((await agendar({ ...base, data: dataDaqui(100), hora: '10:00' })).status).toBe(409);
    // Another salão's serviço id is invisible here (RLS).
    expect((await agendar({ ...base, servicoId: servicoDeOutroSalaoId, data, hora: '10:00' })).status).toBe(409);
  });

  it('lists "Agendar" times for the next 7 days only', async () => {
    const dias = await horarios();
    const ultimo = dataDaqui(6);
    expect(dias.length).toBeGreaterThan(0);
    for (const { data } of dias) expect(data <= ultimo).toBe(true);
  });

  it('shows every bookable profissional\'s predicted schedule for 3 months in the Agenda', async () => {
    const res = await request(app).get(`/api/public/saloes/${slug}/agenda`);
    expect(res.status).toBe(200);
    // Bia performs no serviço, so she isn't bookable and isn't listed.
    expect(res.body.profissionais).toEqual([{ id: anaId, nome: 'Ana Souza' }]);
    expect(res.body.de).toBe(dataDaqui(0));
    const tresMeses = new Date();
    const fim = new Date(tresMeses.getFullYear(), tresMeses.getMonth() + 3, tresMeses.getDate() - 1);
    expect(res.body.ate).toBe(paraData(fim));
    expect(res.body.dias[0].data).toBe(res.body.de);
    expect(res.body.dias[res.body.dias.length - 1].data).toBe(res.body.ate);

    const dia = res.body.dias.find((d: { data: string }) => d.data === diaUtilDaqui(60));
    expect(dia.profissionais).toEqual([
      { id: anaId, expediente: { inicio: '09:00', fim: '19:00' }, livres: [{ inicio: '09:00', fim: '19:00' }] },
    ]);
    // Domingo: closed, nobody works.
    for (const d of res.body.dias as Array<{ data: string; profissionais: unknown[] }>) {
      const [ano, mes, n] = d.data.split('-').map(Number);
      if (new Date(ano, mes - 1, n).getDay() === 0) expect(d.profissionais).toEqual([]);
    }
  });

  it('books a time picked from the Agenda months ahead, and the Agenda then shows it taken', async () => {
    const data = diaUtilDaqui(45);
    const conta = await createTestContaCliente(slug);
    const res = await agendar({ servicoId, profissionalId: anaId, data, hora: '14:00' }, conta.token);
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ servico: 'Corte feminino', profissional: 'Ana Souza', data, hora: '14:00' });

    const agenda = await request(app).get(`/api/public/saloes/${slug}/agenda`).query({ de: data, ate: data });
    expect(agenda.status).toBe(200);
    expect(agenda.body.dias).toEqual([
      {
        data,
        profissionais: [
          {
            id: anaId,
            expediente: { inicio: '09:00', fim: '19:00' },
            livres: [
              { inicio: '09:00', fim: '14:00' },
              { inicio: '14:30', fim: '19:00' },
            ],
          },
        ],
      },
    ]);
    // Only times — nothing about who booked.
    expect(JSON.stringify(agenda.body)).not.toMatch(/Marina|cliente/i);
  });

  it('keeps the Agenda inside the window and checks its period', async () => {
    const fora = await request(app).get(`/api/public/saloes/${slug}/agenda`).query({ de: '2020-01-01', ate: dataDaqui(0) });
    expect(fora.body.dias.map((d: { data: string }) => d.data)).toEqual([dataDaqui(0)]);
    expect((await request(app).get(`/api/public/saloes/${slug}/agenda`).query({ de: 'ontem' })).status).toBe(400);
    expect((await request(app).get(`/api/public/saloes/nao-existe-${Date.now()}/agenda`)).status).toBe(404);
  });

  it('validates the serviço', async () => {
    const [{ data, horarios: hs }] = await horarios();
    expect((await agendar({ servicoId: 'x', profissionalId: null, data, hora: hs[0] })).status).toBe(400);
  });

  it('caps upcoming online bookings per account', async () => {
    const dias = await horarios();
    // One per day, so the 30-min bookings can't overlap each other.
    const livres = dias.map((d) => ({ data: d.data, hora: d.horarios[d.horarios.length - 1] }));
    const muitos = await createTestContaCliente(slug);
    const base = { servicoId, profissionalId: null };
    for (const slot of livres.slice(1, 4)) {
      expect((await agendar({ ...base, ...slot }, muitos.token)).status).toBe(201);
    }
    expect((await agendar({ ...base, ...livres[4] }, muitos.token)).status).toBe(429);
  });
});
