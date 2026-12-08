import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { app } from '../src/app';
import { pool, queryWithTenant } from '../src/config/db';
import {
  createTestSalao,
  destroyTestSalao,
  createTestUsuario,
  signTestToken,
  seedHorarioPadrao,
  createTestServico,
  createTestCliente,
} from './helpers/tenant';

const slugDe = async (salaoId: number) =>
  (await pool.query('SELECT slug FROM saloes WHERE id = $1', [salaoId])).rows[0].slug as string;

describe('slug generation on insert', () => {
  const ids: number[] = [];
  afterAll(async () => {
    for (const id of ids) await destroyTestSalao(id);
  });

  it('derives a lowercase, accent-free slug from the name and suffixes duplicates', async () => {
    const nome = `Salão Ébano Ção ${Date.now()}`;
    const {
      rows: [a],
    } = await pool.query('INSERT INTO saloes (nome) VALUES ($1) RETURNING id, slug', [nome]);
    const {
      rows: [b],
    } = await pool.query('INSERT INTO saloes (nome) VALUES ($1) RETURNING id, slug', [nome]);
    ids.push(a.id, b.id);
    expect(a.slug).toBe(`salao-ebano-cao-${nome.split(' ').pop()}`);
    expect(b.slug).toBe(`${a.slug}-2`);
  });
});

describe('GET /api/public/saloes/:slug', () => {
  let salaoId: number;
  let outroSalaoId: number;
  let slug: string;
  let gestorToken: string;
  let outroGestorToken: string;

  beforeAll(async () => {
    salaoId = await createTestSalao('Publico');
    outroSalaoId = await createTestSalao('Outro');
    await seedHorarioPadrao(salaoId);
    await createTestServico(salaoId, { nome: 'Escova', valor: 60, duracaoMinutos: 45 });
    const inativo = await createTestServico(salaoId, { nome: 'Servico Inativo' });
    await queryWithTenant(salaoId, 'UPDATE servicos SET ativo = false WHERE id = $1', [inativo]);
    await createTestServico(outroSalaoId, { nome: 'Servico de Outro Salao' });
    await createTestCliente(salaoId, { nome: 'Cliente Secreta' });
    await pool.query(
      `UPDATE saloes SET descricao = 'Cabelo e unhas', telefone = '11987654321', instagram = 'publico' WHERE id = $1`,
      [salaoId]
    );
    slug = await slugDe(salaoId);

    const gestor = await createTestUsuario(salaoId, 'gestor');
    gestorToken = signTestToken({ id: gestor.id, tenantId: salaoId, papel: 'gestor' });
    const outroGestor = await createTestUsuario(outroSalaoId, 'gestor');
    outroGestorToken = signTestToken({ id: outroGestor.id, tenantId: outroSalaoId, papel: 'gestor' });
  });

  afterAll(async () => {
    await destroyTestSalao(salaoId);
    await destroyTestSalao(outroSalaoId);
  });

  const publicar = (publicada: boolean, exibicaoPrecos = 'exibir') =>
    pool.query('UPDATE saloes SET pagina_publicada = $1, exibicao_precos = $2 WHERE id = $3', [
      publicada,
      exibicaoPrecos,
      salaoId,
    ]);

  it('unknown slug and unpublished page give the same neutral 404', async () => {
    await publicar(false);
    const inexistente = await request(app).get('/api/public/saloes/nao-existe-mesmo-xyz');
    const naoPublicada = await request(app).get(`/api/public/saloes/${slug}`);
    expect(inexistente.status).toBe(404);
    expect(naoPublicada.status).toBe(404);
    expect(naoPublicada.body).toEqual(inexistente.body);
  });

  it('lets staff of the same salão preview an unpublished page, but not another salão', async () => {
    await publicar(false);
    const proprio = await request(app).get(`/api/public/saloes/${slug}`).set('Authorization', `Bearer ${gestorToken}`);
    expect(proprio.status).toBe(200);
    expect(proprio.body.preview).toBe(true);

    const outro = await request(app)
      .get(`/api/public/saloes/${slug}`)
      .set('Authorization', `Bearer ${outroGestorToken}`);
    expect(outro.status).toBe(404);

    const lixo = await request(app).get(`/api/public/saloes/${slug}`).set('Authorization', 'Bearer lixo');
    expect(lixo.status).toBe(404);
  });

  it('returns only institutional data once published, with no login', async () => {
    await publicar(true);
    const res = await request(app).get(`/api/public/saloes/${slug.toUpperCase()}`);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      slug,
      descricao: 'Cabelo e unhas',
      telefone: '11987654321',
      instagram: 'publico',
      preview: false,
      servicos: [{ nome: 'Escova', categoria: null, duracaoMinutos: 45, valor: 60 }],
    });
    expect(res.body.horarios).toHaveLength(7);
    expect(Object.keys(res.body).sort()).toEqual(
      [
        'descricao',
        'endereco',
        'exibicaoPrecos',
        'horarios',
        'instagram',
        'logoUrl',
        'nome',
        'preview',
        'promocao',
        'servicos',
        'slug',
        'telefone',
      ].sort()
    );
    const corpo = JSON.stringify(res.body);
    expect(corpo).not.toContain('Cliente Secreta');
    expect(corpo).not.toContain('Servico Inativo');
    expect(corpo).not.toContain('Servico de Outro Salao');
    expect(res.body).not.toHaveProperty('id');
  });

  it('never sends prices when the gestor hides them', async () => {
    await publicar(true, 'ocultar');
    const res = await request(app).get(`/api/public/saloes/${slug}`);
    expect(res.status).toBe(200);
    expect(res.body.exibicaoPrecos).toBe('ocultar');
    expect(res.body.servicos.every((s: any) => s.valor === null)).toBe(true);
  });
});

describe('PUT /api/salao/pagina-publica', () => {
  let salaoId: number;
  let outroSalaoId: number;
  let gestorToken: string;
  let recepcaoToken: string;

  beforeAll(async () => {
    salaoId = await createTestSalao('Config');
    outroSalaoId = await createTestSalao('Ocupado');
    const gestor = await createTestUsuario(salaoId, 'gestor');
    const recepcao = await createTestUsuario(salaoId, 'recepcao');
    gestorToken = signTestToken({ id: gestor.id, tenantId: salaoId, papel: 'gestor' });
    recepcaoToken = signTestToken({ id: recepcao.id, tenantId: salaoId, papel: 'recepcao' });
  });

  afterAll(async () => {
    await destroyTestSalao(salaoId);
    await destroyTestSalao(outroSalaoId);
  });

  const valido = () => ({
    slug: `Studio-Config-${Date.now()}`,
    descricao: '  Seu cabelo em boas mãos  ',
    telefone: '(11) 98765-4321',
    endereco: 'Rua A, 123',
    instagram: 'https://instagram.com/studio.config/',
    publicada: true,
    exibicaoPrecos: 'a_partir_de',
  });

  it('is gestor-only', async () => {
    const res = await request(app)
      .put('/api/salao/pagina-publica')
      .set('Authorization', `Bearer ${recepcaoToken}`)
      .send(valido());
    expect(res.status).toBe(403);
  });

  it('saves normalized values that GET /api/salao and the public page then return', async () => {
    const body = valido();
    const res = await request(app)
      .put('/api/salao/pagina-publica')
      .set('Authorization', `Bearer ${gestorToken}`)
      .send(body);
    expect(res.status).toBe(200);
    const slug = body.slug.toLowerCase();
    expect(res.body.slug).toBe(slug);

    const salao = await request(app).get('/api/salao').set('Authorization', `Bearer ${gestorToken}`);
    expect(salao.body.paginaPublica).toEqual({
      slug,
      descricao: 'Seu cabelo em boas mãos',
      telefone: '11987654321',
      endereco: 'Rua A, 123',
      instagram: 'studio.config',
      publicada: true,
      exibicaoPrecos: 'a_partir_de',
    });

    const publica = await request(app).get(`/api/public/saloes/${slug}`);
    expect(publica.status).toBe(200);
  });

  it('rejects malformed slugs, phones and price modes', async () => {
    for (const patch of [
      { slug: 'ab' },
      { slug: 'com espaço' },
      { slug: '-inicio' },
      { telefone: '1234' },
      { exibicaoPrecos: 'gratis' },
      { instagram: 'nome com espaço' },
      { publicada: 'sim' },
    ]) {
      const res = await request(app)
        .put('/api/salao/pagina-publica')
        .set('Authorization', `Bearer ${gestorToken}`)
        .send({ ...valido(), ...patch });
      expect(res.status, JSON.stringify(patch)).toBe(400);
    }
  });

  it('returns 409 when the slug belongs to another salão', async () => {
    const res = await request(app)
      .put('/api/salao/pagina-publica')
      .set('Authorization', `Bearer ${gestorToken}`)
      .send({ ...valido(), slug: await slugDe(outroSalaoId) });
    expect(res.status).toBe(409);
  });
});

describe('promoção da página pública (Black Friday)', () => {
  let salaoId: number;
  let slug: string;
  let gestorToken: string;
  let recepcaoToken: string;

  beforeAll(async () => {
    salaoId = await createTestSalao('Promo');
    await pool.query('UPDATE saloes SET pagina_publicada = true WHERE id = $1', [salaoId]);
    slug = await slugDe(salaoId);
    const gestor = await createTestUsuario(salaoId, 'gestor');
    gestorToken = signTestToken({ id: gestor.id, tenantId: salaoId, papel: 'gestor' });
    const recepcao = await createTestUsuario(salaoId, 'recepcao');
    recepcaoToken = signTestToken({ id: recepcao.id, tenantId: salaoId, papel: 'recepcao' });
  });

  afterAll(async () => {
    await destroyTestSalao(salaoId);
  });

  const salvar = (body: Record<string, unknown>, token = gestorToken) =>
    request(app).put('/api/salao/promocao').set('Authorization', `Bearer ${token}`).send(body);

  it('is off by default', async () => {
    const res = await request(app).get(`/api/public/saloes/${slug}`);
    expect(res.status).toBe(200);
    expect(res.body.promocao).toBeNull();
  });

  it('only the gestor sets it, and an active one needs a título', async () => {
    expect((await salvar({ ativa: true, titulo: 'Black' }, recepcaoToken)).status).toBe(403);
    expect((await salvar({ ativa: true, titulo: '  ' })).status).toBe(400);
    expect((await salvar({ ativa: true, titulo: 'Black', ate: '30/11/2026' })).status).toBe(400);
  });

  it('shows on the public page while active, and the gestor reads it back', async () => {
    expect((await salvar({ ativa: true, titulo: 'Black Friday', texto: '30% off', ate: null })).status).toBe(200);
    const res = await request(app).get(`/api/public/saloes/${slug}`);
    expect(res.body.promocao).toEqual({ titulo: 'Black Friday', texto: '30% off', ate: null });
    const config = await request(app).get('/api/salao').set('Authorization', `Bearer ${gestorToken}`);
    expect(config.body.promocao).toEqual({ ativa: true, titulo: 'Black Friday', texto: '30% off', ate: null });
  });

  it('disappears after its last day and when switched off', async () => {
    await salvar({ ativa: true, titulo: 'Black Friday', ate: '2020-11-27' });
    expect((await request(app).get(`/api/public/saloes/${slug}`)).body.promocao).toBeNull();
    await salvar({ ativa: true, titulo: 'Black Friday', ate: '2999-11-27' });
    expect((await request(app).get(`/api/public/saloes/${slug}`)).body.promocao.ate).toBe('2999-11-27');
    await salvar({ ativa: false, titulo: 'Black Friday', ate: '2999-11-27' });
    expect((await request(app).get(`/api/public/saloes/${slug}`)).body.promocao).toBeNull();
  });
});
