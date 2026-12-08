import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { app } from '../src/app';
import {
  createTestSalao,
  destroyTestSalao,
  createTestUsuario,
  signTestToken,
  createTestServico,
  createTestProfissional,
} from './helpers/tenant';
import { pool, queryWithTenant } from '../src/config/db';

describe('perfil público do profissional (Instagram + bio)', () => {
  let salaoId: number;
  let slug: string;
  let gestorToken: string;
  let recepcaoToken: string;
  let profToken: string;
  let profissionalId: number;
  let outroProfissionalId: number;

  beforeAll(async () => {
    salaoId = await createTestSalao();
    const gestor = await createTestUsuario(salaoId, 'gestor');
    gestorToken = signTestToken({ id: gestor.id, tenantId: salaoId, papel: 'gestor' });
    const recepcao = await createTestUsuario(salaoId, 'recepcao');
    recepcaoToken = signTestToken({ id: recepcao.id, tenantId: salaoId, papel: 'recepcao' });
    const prof = await createTestUsuario(salaoId, 'profissional');
    profissionalId = await createTestProfissional(salaoId, prof.id);
    profToken = signTestToken({ id: prof.id, tenantId: salaoId, papel: 'profissional' });
    const outro = await createTestUsuario(salaoId, 'profissional');
    outroProfissionalId = await createTestProfissional(salaoId, outro.id);
    const servicoId = await createTestServico(salaoId, { duracaoMinutos: 30 });
    await queryWithTenant(
      salaoId,
      `INSERT INTO servicos_profissionais (salao_id, servico_id, profissional_id) VALUES ($1, $2, $3), ($1, $2, $4)`,
      [salaoId, servicoId, profissionalId, outroProfissionalId]
    );
    await pool.query(`UPDATE saloes SET pagina_publicada = true WHERE id = $1`, [salaoId]);
    slug = (await pool.query('SELECT slug FROM saloes WHERE id = $1', [salaoId])).rows[0].slug;
  });

  afterAll(async () => {
    await destroyTestSalao(salaoId);
  });

  const put = (token: string, id: number | 'me', body: object) =>
    request(app).put(`/api/profissionais/${id}/perfil`).set('Authorization', `Bearer ${token}`).send(body);

  it('lets a profissional save their own, normalizing a pasted Instagram link', async () => {
    const res = await put(profToken, 'me', {
      instagram: 'https://www.instagram.com/ana.cabelos/?hl=pt',
      bio: '  Especialista em cachos há 10 anos.  ',
    });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ profissionalId, instagram: 'ana.cabelos', bio: 'Especialista em cachos há 10 anos.' });

    const lido = await request(app).get(`/api/profissionais/me/perfil`).set('Authorization', `Bearer ${profToken}`);
    expect(lido.body).toMatchObject({
      instagram: 'ana.cabelos',
      bio: 'Especialista em cachos há 10 anos.',
      salaoSlug: slug,
      paginaPublicada: true,
    });
  });

  it("keeps a profissional off someone else's, lets the gestor edit anyone's, recepção only read", async () => {
    expect((await put(profToken, outroProfissionalId, { instagram: 'x' })).status).toBe(403);
    expect((await put(recepcaoToken, outroProfissionalId, { instagram: 'x' })).status).toBe(403);
    const lido = await request(app)
      .get(`/api/profissionais/${profissionalId}/perfil`)
      .set('Authorization', `Bearer ${recepcaoToken}`);
    expect(lido.status).toBe(200);
    const res = await put(gestorToken, outroProfissionalId, { instagram: '@bia_unhas', bio: '' });
    expect(res.body).toMatchObject({ instagram: 'bia_unhas', bio: null });
  });

  it('rejects an invalid handle or a too-long bio, and clears with empty values', async () => {
    expect((await put(profToken, 'me', { instagram: 'não vale!' })).status).toBe(400);
    expect((await put(profToken, 'me', { bio: 'a'.repeat(501) })).status).toBe(400);
    const res = await put(profToken, 'me', { instagram: '', bio: '' });
    expect(res.body).toMatchObject({ instagram: null, bio: null });
    await put(profToken, 'me', { instagram: 'ana.cabelos', bio: 'Cachos.' });
  });

  it('shows the profile on the public page, with no login', async () => {
    const res = await request(app).get(`/api/public/saloes/${slug}/agendamento`);
    expect(res.status).toBe(200);
    const perfis = Object.fromEntries(res.body.profissionais.map((p: any) => [p.id, p]));
    expect(perfis[profissionalId]).toEqual({ id: profissionalId, instagram: 'ana.cabelos', bio: 'Cachos.' });
    expect(perfis[outroProfissionalId]).toEqual({ id: outroProfissionalId, instagram: 'bia_unhas', bio: null });
  });
});
