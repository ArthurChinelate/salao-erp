import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { app } from '../src/app';
import { pool, queryWithTenant } from '../src/config/db';
import { cpfValido, mascararCpf } from '../src/contas/contaCliente';
import {
  createTestSalao,
  destroyTestSalao,
  createTestUsuario,
  createTestCliente,
  createTestContaCliente,
  gerarCpf,
  signTestToken,
} from './helpers/tenant';

const slugDe = async (salaoId: number) =>
  (await pool.query('SELECT slug FROM saloes WHERE id = $1', [salaoId])).rows[0].slug as string;

describe('CPF helpers', () => {
  it('accepts valid CPFs and refuses bad check digits or repeated digits', () => {
    expect(cpfValido('52998224725')).toBe(true);
    expect(cpfValido('52998224724')).toBe(false);
    expect(cpfValido('11111111111')).toBe(false);
    expect(cpfValido('5299822472')).toBe(false);
    for (let i = 0; i < 20; i++) expect(cpfValido(gerarCpf())).toBe(true);
  });

  it('masks all but the middle digits', () => {
    expect(mascararCpf('52998224725')).toBe('***.982.247-**');
    expect(mascararCpf(null)).toBeNull();
  });
});

describe('Client accounts on the public page', () => {
  let salaoId: number;
  let slug: string;
  let outroSalaoId: number;
  let outroSlug: string;
  let tokenGestor: string;
  let tokenRecepcao: string;
  let tokenProfissional: string;

  beforeAll(async () => {
    salaoId = await createTestSalao('Contas');
    await pool.query(`UPDATE saloes SET pagina_publicada = true WHERE id = $1`, [salaoId]);
    slug = await slugDe(salaoId);
    outroSalaoId = await createTestSalao('Outro Contas');
    await pool.query(`UPDATE saloes SET pagina_publicada = true WHERE id = $1`, [outroSalaoId]);
    outroSlug = await slugDe(outroSalaoId);

    const gestor = await createTestUsuario(salaoId, 'gestor');
    tokenGestor = signTestToken({ id: gestor.id, tenantId: salaoId, papel: 'gestor' });
    const recepcao = await createTestUsuario(salaoId, 'recepcao');
    tokenRecepcao = signTestToken({ id: recepcao.id, tenantId: salaoId, papel: 'recepcao' });
    const profissional = await createTestUsuario(salaoId, 'profissional');
    tokenProfissional = signTestToken({ id: profissional.id, tenantId: salaoId, papel: 'profissional' });
  });

  afterAll(async () => {
    await destroyTestSalao(salaoId);
    await destroyTestSalao(outroSalaoId);
  });

  const cadastrar = (body: Record<string, unknown>, s = slug) =>
    request(app).post(`/api/public/saloes/${s}/conta`).send(body);
  const entrar = (email: string, senha: string, s = slug) =>
    request(app).post(`/api/public/saloes/${s}/conta/login`).send({ email, senha });
  const minhaConta = (token: string) =>
    request(app).get(`/api/public/saloes/${slug}/conta`).set('Authorization', `Bearer ${token}`);
  const dadosValidos = () => ({
    nome: 'Luana Prado',
    email: `luana.${Math.random().toString(36).slice(2, 8)}@teste.com`,
    telefone: `(11) 9${String(Math.floor(Math.random() * 100_000_000)).padStart(8, '0')}`,
    cpf: gerarCpf(),
    senha: 'segredo1',
    consentimento: true,
  });

  it('requires nome, e-mail, telefone, a valid CPF, a password and consent', async () => {
    const base = dadosValidos();
    expect((await cadastrar({ ...base, nome: '' })).status).toBe(400);
    expect((await cadastrar({ ...base, email: 'sem-arroba' })).status).toBe(400);
    expect((await cadastrar({ ...base, telefone: '1234' })).status).toBe(400);
    expect((await cadastrar({ ...base, cpf: undefined })).status).toBe(400);
    expect((await cadastrar({ ...base, cpf: '123.456.789-00' })).status).toBe(400);
    expect((await cadastrar({ ...base, senha: '123' })).status).toBe(400);
    const semConsentimento = await cadastrar({ ...base, consentimento: false });
    expect(semConsentimento.status).toBe(400);
    expect(semConsentimento.body.error).toMatch(/privacidade/);
  });

  it('creates a new cliente with the account and records consent', async () => {
    const dados = dadosValidos();
    const res = await cadastrar({ ...dados, cpf: `${dados.cpf.slice(0, 3)}.${dados.cpf.slice(3, 6)}.${dados.cpf.slice(6, 9)}-${dados.cpf.slice(9)}` });
    expect(res.status).toBe(201);
    expect(res.body.token).toBeTruthy();
    expect(res.body.conta).toMatchObject({ nome: 'Luana Prado', email: dados.email, cpf: dados.cpf });

    const { rows } = await queryWithTenant(
      salaoId,
      `SELECT c.nome, c.email, c.cpf, cc.consentimento_em, cc.consentimento_versao, cc.consentimento_registrado_por
       FROM contas_clientes cc JOIN clientes c ON c.id = cc.cliente_id WHERE cc.email = $1`,
      [dados.email]
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].cpf).toBe(dados.cpf);
    expect(rows[0].consentimento_em).toBeTruthy();
    expect(rows[0].consentimento_versao).toBeTruthy();
    expect(rows[0].consentimento_registrado_por).toBeNull();
  });

  it('links to the existing CRM record with the same phone instead of duplicating it', async () => {
    const clienteId = await createTestCliente(salaoId, { nome: 'Nome Antigo', telefone: '11966660001' });
    const res = await cadastrar({ ...dadosValidos(), nome: 'Joana Reis', telefone: '(11) 96666-0001' });
    expect(res.status).toBe(201);
    const { rows } = await queryWithTenant(
      salaoId,
      `SELECT c.id, c.nome FROM contas_clientes cc JOIN clientes c ON c.id = cc.cliente_id WHERE c.id = $1`,
      [clienteId]
    );
    expect(rows).toEqual([{ id: clienteId, nome: 'Joana Reis' }]);
  });

  it('links by CPF too, and refuses a second account for the same person', async () => {
    const cpf = gerarCpf();
    const clienteId = await createTestCliente(salaoId, { telefone: '11955550001' });
    await queryWithTenant(salaoId, `UPDATE clientes SET cpf = $1 WHERE id = $2`, [cpf, clienteId]);
    const res = await cadastrar({ ...dadosValidos(), cpf, telefone: '11955550001' });
    expect(res.status).toBe(201);
    const { rows } = await queryWithTenant(salaoId, `SELECT 1 FROM contas_clientes WHERE cliente_id = $1`, [clienteId]);
    expect(rows).toHaveLength(1);

    const deNovo = await cadastrar({ ...dadosValidos(), cpf, telefone: '11955550001' });
    expect(deNovo.status).toBe(409);
  });

  it('sends the client to the salão when the data points at a record with another CPF, or at two records', async () => {
    const clienteId = await createTestCliente(salaoId, { telefone: '11944440001' });
    await queryWithTenant(salaoId, `UPDATE clientes SET cpf = $1 WHERE id = $2`, [gerarCpf(), clienteId]);
    expect((await cadastrar({ ...dadosValidos(), telefone: '11944440001' })).status).toBe(409);

    const cpfDeUm = gerarCpf();
    const um = await createTestCliente(salaoId, { telefone: '11944440002' });
    await queryWithTenant(salaoId, `UPDATE clientes SET cpf = $1 WHERE id = $2`, [cpfDeUm, um]);
    await createTestCliente(salaoId, { telefone: '11944440003' });
    expect((await cadastrar({ ...dadosValidos(), cpf: cpfDeUm, telefone: '11944440003' })).status).toBe(409);
  });

  it('logs in with e-mail and password, at this salão only', async () => {
    const conta = await createTestContaCliente(slug, { email: 'Ana.Login@Teste.com' });
    expect((await entrar('ana.login@teste.com', 'senha123')).status).toBe(200);
    expect((await entrar('ana.login@teste.com', 'errada')).status).toBe(401);
    expect((await entrar('ninguem@teste.com', 'senha123')).status).toBe(401);
    expect((await entrar('ana.login@teste.com', 'senha123', outroSlug)).status).toBe(401);
    // The same person may have an account at another salão.
    await createTestContaCliente(outroSlug, { email: conta.email.toLowerCase(), cpf: conta.cpf });
    expect((await entrar(conta.email, 'senha123', outroSlug)).status).toBe(200);
  });

  it('shows the client their own data and lets them correct it', async () => {
    const conta = await createTestContaCliente(slug, { nome: 'Bruna Alves' });
    const res = await minhaConta(conta.token);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ nome: 'Bruna Alves', email: conta.email, cpf: conta.cpf, proximosAgendamentos: [] });
    expect(res.body.consentimentoEm).toBeTruthy();

    const put = (body: Record<string, unknown>) =>
      request(app).put(`/api/public/saloes/${slug}/conta`).set('Authorization', `Bearer ${conta.token}`).send(body);
    const base = { nome: 'Bruna A. Alves', email: conta.email, telefone: conta.telefone, cpf: conta.cpf };
    const ok = await put(base);
    expect(ok.status).toBe(200);
    expect(ok.body.nome).toBe('Bruna A. Alves');

    // E-mail and password changes need the current password.
    expect((await put({ ...base, email: 'nova@teste.com' })).status).toBe(400);
    expect((await put({ ...base, novaSenha: 'outrasenha' })).status).toBe(400);
    expect((await put({ ...base, email: 'nova.bruna@teste.com', senhaAtual: 'senha123', novaSenha: 'outrasenha' })).status).toBe(200);
    expect((await entrar('nova.bruna@teste.com', 'outrasenha')).status).toBe(200);
    expect((await put({ ...base, cpf: '11111111111' })).status).toBe(400);
  });

  it('a deletion request stops the login and the token at once', async () => {
    const conta = await createTestContaCliente(slug);
    const pedir = (senha: string) =>
      request(app)
        .post(`/api/public/saloes/${slug}/conta/exclusao`)
        .set('Authorization', `Bearer ${conta.token}`)
        .send({ senha });
    expect((await pedir('errada')).status).toBe(400);
    expect((await pedir('senha123')).status).toBe(204);
    expect((await minhaConta(conta.token)).status).toBe(401);
    const login = await entrar(conta.email, 'senha123');
    expect(login.status).toBe(401);
    expect(login.body.error).toMatch(/exclusão/);

    const lista = await request(app).get('/api/clientes').set('Authorization', `Bearer ${tokenRecepcao}`).query({ busca: conta.nome });
    expect(lista.body.some((c: any) => c.exclusao_solicitada)).toBe(true);
  });

  it('a client token never opens a staff route', async () => {
    const conta = await createTestContaCliente(slug);
    const res = await request(app).get('/api/clientes').set('Authorization', `Bearer ${conta.token}`);
    expect(res.status).toBe(403);
    expect((await request(app).get('/api/auth/me').set('Authorization', `Bearer ${conta.token}`)).status).toBe(403);
  });

  describe('staff side', () => {
    const conta = (clienteId: number, token = tokenRecepcao) => ({
      get: () => request(app).get(`/api/clientes/${clienteId}/conta`).set('Authorization', `Bearer ${token}`),
      put: (body: Record<string, unknown>) =>
        request(app).put(`/api/clientes/${clienteId}/conta`).set('Authorization', `Bearer ${token}`).send(body),
      delete: () => request(app).delete(`/api/clientes/${clienteId}/conta`).set('Authorization', `Bearer ${token}`),
    });

    it('recepção and gestor create and edit accounts, recording who registered the consent', async () => {
      const clienteId = await createTestCliente(salaoId, { nome: 'Carla Dias', telefone: '11933330001' });
      const cpf = gerarCpf();
      expect((await conta(clienteId).get()).body).toEqual({ cpf: null, conta: null });

      expect((await conta(clienteId).put({ email: 'carla@teste.com', cpf, senha: 'inicial1' })).status).toBe(400);
      expect((await conta(clienteId).put({ email: 'carla@teste.com', cpf: '123', senha: 'inicial1', consentimento: true })).status).toBe(400);
      expect((await conta(clienteId).put({ email: 'carla@teste.com', cpf, consentimento: true })).status).toBe(400);
      expect((await conta(clienteId).put({ email: 'Carla@teste.com', cpf, senha: 'inicial1', consentimento: true })).status).toBe(201);

      const lida = await conta(clienteId).get();
      expect(lida.body.cpf).toBe(cpf);
      expect(lida.body.conta).toMatchObject({ email: 'carla@teste.com', consentimentoRegistradoPor: 'Usuário recepcao' });
      expect((await entrar('carla@teste.com', 'inicial1')).status).toBe(200);

      // Gestor resets the password.
      expect((await conta(clienteId, tokenGestor).put({ email: 'carla@teste.com', cpf, senha: 'trocada1' })).status).toBe(200);
      expect((await entrar('carla@teste.com', 'trocada1')).status).toBe(200);

      // Editing the cliente's e-mail keeps the login in step.
      await request(app)
        .put(`/api/clientes/${clienteId}`)
        .set('Authorization', `Bearer ${tokenRecepcao}`)
        .send({ email: 'carla.nova@teste.com' });
      expect((await entrar('carla.nova@teste.com', 'trocada1')).status).toBe(200);

      expect((await conta(clienteId).delete()).status).toBe(204);
      expect((await entrar('carla.nova@teste.com', 'trocada1')).status).toBe(401);
    });

    it('refuses a CPF already on another cliente', async () => {
      const cpf = gerarCpf();
      const a = await createTestCliente(salaoId);
      const b = await createTestCliente(salaoId);
      expect((await conta(a).put({ email: `a${Date.now()}@teste.com`, cpf, senha: 'inicial1', consentimento: true })).status).toBe(201);
      const res = await conta(b).put({ email: `b${Date.now()}@teste.com`, cpf, senha: 'inicial1', consentimento: true });
      expect(res.status).toBe(409);
      expect(res.body.error).toMatch(/CPF/);
    });

    it('profissional never sees a full CPF nor manages accounts', async () => {
      const cpf = gerarCpf();
      const clienteId = await createTestCliente(salaoId, { nome: 'Dora Cpf' });
      await conta(clienteId).put({ email: `dora${Date.now()}@teste.com`, cpf, senha: 'inicial1', consentimento: true });

      expect((await conta(clienteId, tokenProfissional).get()).status).toBe(403);
      expect((await conta(clienteId, tokenProfissional).put({})).status).toBe(403);
      const lista = await request(app).get('/api/clientes').set('Authorization', `Bearer ${tokenProfissional}`).query({ busca: 'Dora Cpf' });
      expect(JSON.stringify(lista.body)).not.toContain(cpf);
      expect(lista.body[0]).toMatchObject({ tem_conta: true, cpf_mascarado: mascararCpf(cpf) });
      const um = await request(app).get(`/api/clientes/${clienteId}`).set('Authorization', `Bearer ${tokenProfissional}`);
      expect(JSON.stringify(um.body)).not.toContain(cpf);
    });

    it('excluir dados anonymizes the record and removes the account, keeping its agendamentos', async () => {
      const contaCliente = await createTestContaCliente(slug, { nome: 'Elisa Some' });
      const {
        rows: [{ cliente_id: clienteId }],
      } = await queryWithTenant(salaoId, `SELECT cliente_id FROM contas_clientes WHERE email = $1`, [contaCliente.email]);

      expect((await request(app).post(`/api/clientes/${clienteId}/excluir-dados`).set('Authorization', `Bearer ${tokenProfissional}`)).status).toBe(403);
      expect((await request(app).post(`/api/clientes/${clienteId}/excluir-dados`).set('Authorization', `Bearer ${tokenGestor}`)).status).toBe(204);

      const {
        rows: [c],
      } = await queryWithTenant(salaoId, `SELECT nome, telefone, email, cpf FROM clientes WHERE id = $1`, [clienteId]);
      expect(c).toEqual({ nome: 'Cliente excluído', telefone: `excluido-${clienteId}`, email: null, cpf: null });
      expect((await entrar(contaCliente.email, 'senha123')).status).toBe(401);
      expect((await minhaConta(contaCliente.token)).status).toBe(401);
    });
  });
});
