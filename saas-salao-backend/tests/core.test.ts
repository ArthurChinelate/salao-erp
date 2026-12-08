import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { app } from '../src/app';
import {
  createTestSalao,
  destroyTestSalao,
  createTestUsuarioPerfil,
  createTestCliente,
  createTestServico,
  createTestProfissional,
  createTestUsuario,
} from './helpers/tenant';
import { pool, queryWithTenant } from '../src/config/db';

// Core do ERP: perfis granulares (RBAC), auditoria somente-inserção e
// multi-unidade com isolamento por tenant.
describe('core: RBAC, auditoria e multi-unidade', () => {
  let salaoId: number;
  const filiais: number[] = [];
  let dono: Awaited<ReturnType<typeof createTestUsuarioPerfil>>;
  let gerente: Awaited<ReturnType<typeof createTestUsuarioPerfil>>;
  let recepcionista: Awaited<ReturnType<typeof createTestUsuarioPerfil>>;
  let contador: Awaited<ReturnType<typeof createTestUsuarioPerfil>>;
  let profissionalUsuarioId: number;
  let profissionalId: number;
  let clienteId: number;
  let servicoId: number;

  beforeAll(async () => {
    salaoId = await createTestSalao('Core');
    dono = await createTestUsuarioPerfil(salaoId, 'dono');
    gerente = await createTestUsuarioPerfil(salaoId, 'gerente');
    recepcionista = await createTestUsuarioPerfil(salaoId, 'recepcionista');
    contador = await createTestUsuarioPerfil(salaoId, 'contador');
    const prof = await createTestUsuario(salaoId, 'profissional');
    profissionalUsuarioId = prof.id;
    profissionalId = await createTestProfissional(salaoId, prof.id, { comissaoPercentual: 40 });
    clienteId = await createTestCliente(salaoId);
    servicoId = await createTestServico(salaoId, { valor: 100 });
  });

  afterAll(async () => {
    for (const f of filiais) await destroyTestSalao(f);
    await destroyTestSalao(salaoId);
  });

  it('login devolve perfil e permissões, e um salão novo nasce numa empresa', async () => {
    const res = await request(app).post('/api/auth/login').send({ email: gerente.email, senha: gerente.senha });
    expect(res.status).toBe(200);
    expect(res.body.usuario.perfil).toBe('gerente');
    expect(res.body.usuario.permissoes).toContain('faturamento.ver');
    expect(res.body.usuario.permissoes).not.toContain('comissao.editar');
    expect(res.body.usuario.unidade.empresaId).toEqual(expect.any(Number));
  });

  it('gerente não altera comissão; dono altera e fica na auditoria', async () => {
    const negado = await request(app)
      .put(`/api/equipe/${profissionalUsuarioId}`)
      .set('Authorization', `Bearer ${gerente.token}`)
      .send({ comissaoPercentual: 50 });
    expect(negado.status).toBe(403);

    const ok = await request(app)
      .put(`/api/equipe/${profissionalUsuarioId}`)
      .set('Authorization', `Bearer ${dono.token}`)
      .send({ comissaoPercentual: 50 });
    expect(ok.status).toBe(200);

    const log = await request(app)
      .get('/api/auditoria?entidade=usuario&acao=alterou_usuario')
      .set('Authorization', `Bearer ${gerente.token}`);
    expect(log.status).toBe(200);
    expect(log.body[0].detalhes.comissaoPercentual).toEqual({ de: 40, para: 50 });
    expect(log.body[0].usuarioNome).toBe('Usuário dono');
  });

  it('gerente não cria um dono; perfil escolhido define o papel técnico', async () => {
    const res = await request(app)
      .post('/api/equipe')
      .set('Authorization', `Bearer ${gerente.token}`)
      .send({ nome: 'Outro dono', email: `dono2.${Date.now()}@teste.com`, perfil: 'dono' });
    expect(res.status).toBe(403);

    const contadorNovo = await request(app)
      .post('/api/equipe')
      .set('Authorization', `Bearer ${dono.token}`)
      .send({ nome: 'Contadora', email: `cont.${Date.now()}@teste.com`, perfil: 'contador' });
    expect(contadorNovo.status).toBe(201);
    expect(contadorNovo.body.papel).toBe('contador');
    expect(contadorNovo.body.perfil).toBe('contador');
  });

  it('contador lê auditoria mas não opera comandas; recepcionista não vê auditoria', async () => {
    expect((await request(app).get('/api/auditoria').set('Authorization', `Bearer ${contador.token}`)).status).toBe(200);
    expect((await request(app).get('/api/comandas').set('Authorization', `Bearer ${contador.token}`)).status).toBe(403);
    expect((await request(app).get('/api/auditoria').set('Authorization', `Bearer ${recepcionista.token}`)).status).toBe(403);
  });

  it('excluir item da comanda e alterar preço do serviço ficam registrados', async () => {
    const {
      rows: [ag],
    } = await queryWithTenant(
      salaoId,
      `INSERT INTO agendamentos (salao_id, cliente_id, servico_id, profissional_id, inicio, fim, valor)
       VALUES ($1, $2, $3, $4, now(), now() + interval '30 minutes', 100) RETURNING id`,
      [salaoId, clienteId, servicoId, profissionalId]
    );
    const comanda = await request(app)
      .post('/api/comandas')
      .set('Authorization', `Bearer ${recepcionista.token}`)
      .send({ agendamentoId: ag.id });
    expect(comanda.status).toBe(201);
    const detalhe = await request(app).get(`/api/comandas/${comanda.body.id}`).set('Authorization', `Bearer ${recepcionista.token}`);
    const itemId = detalhe.body.itens[0].id;
    const del = await request(app)
      .delete(`/api/comandas/${comanda.body.id}/itens/${itemId}`)
      .set('Authorization', `Bearer ${recepcionista.token}`);
    expect(del.status).toBe(204);

    const preco = await request(app)
      .put(`/api/servicos/${servicoId}`)
      .set('Authorization', `Bearer ${dono.token}`)
      .send({ valor: 120 });
    expect(preco.status).toBe(200);

    const logs = await request(app).get('/api/auditoria').set('Authorization', `Bearer ${dono.token}`);
    const acoes = logs.body.map((l: any) => l.acao);
    expect(acoes).toContain('excluiu_item_comanda');
    expect(acoes).toContain('alterou_preco_servico');
    const item = logs.body.find((l: any) => l.acao === 'excluiu_item_comanda');
    expect(item.perfil).toBe('recepcionista');
    expect(item.detalhes.valor).toBe(100);
  });

  it('recepcionista não estorna pagamento nem reabre comanda', async () => {
    const res = await request(app).delete('/api/pagamentos/999999').set('Authorization', `Bearer ${recepcionista.token}`);
    expect(res.status).toBe(403);
    const res2 = await request(app).post('/api/comandas/999999/reabrir').set('Authorization', `Bearer ${gerente.token}`);
    expect(res2.status).toBe(404); // gerente passa no RBAC, a comanda é que não existe
  });

  it('o log de auditoria é somente inserção', async () => {
    await expect(queryWithTenant(salaoId, `UPDATE auditoria_logs SET acao = 'x'`)).rejects.toThrow(/somente inserção/);
    await expect(queryWithTenant(salaoId, `DELETE FROM auditoria_logs`)).rejects.toThrow(/somente inserção/);
  });

  it('dono cria filial, troca de unidade e os dados ficam isolados', async () => {
    const nova = await request(app)
      .post('/api/unidades')
      .set('Authorization', `Bearer ${dono.token}`)
      .send({ nomeUnidade: 'Centro' });
    expect(nova.status).toBe(201);
    filiais.push(nova.body.id);

    expect(
      (await request(app).post('/api/unidades').set('Authorization', `Bearer ${gerente.token}`).send({ nomeUnidade: 'X' })).status
    ).toBe(403);

    const lista = await request(app).get('/api/unidades').set('Authorization', `Bearer ${dono.token}`);
    expect(lista.body.map((u: any) => u.id)).toEqual([salaoId, nova.body.id]);

    // Gerente não tem acesso à filial até o dono conceder.
    expect(
      (await request(app).post('/api/unidades/trocar').set('Authorization', `Bearer ${gerente.token}`).send({ salaoId: nova.body.id })).status
    ).toBe(403);

    const troca = await request(app)
      .post('/api/unidades/trocar')
      .set('Authorization', `Bearer ${dono.token}`)
      .send({ salaoId: nova.body.id });
    expect(troca.status).toBe(200);
    const tokenFilial = troca.body.token;

    // Catálogo copiado, sem os clientes da matriz.
    const servicos = await request(app).get('/api/servicos').set('Authorization', `Bearer ${tokenFilial}`);
    expect(servicos.body.length).toBe(1);
    const clientes = await request(app).get('/api/clientes').set('Authorization', `Bearer ${tokenFilial}`);
    expect(clientes.body.length ?? clientes.body.clientes?.length).toBe(0);

    const concede = await request(app)
      .put(`/api/unidades/${nova.body.id}/acessos`)
      .set('Authorization', `Bearer ${dono.token}`)
      .send({ usuarioId: gerente.id, perfil: 'gerente' });
    expect(concede.status).toBe(204);
    const trocaGerente = await request(app)
      .post('/api/unidades/trocar')
      .set('Authorization', `Bearer ${gerente.token}`)
      .send({ salaoId: nova.body.id });
    expect(trocaGerente.status).toBe(200);
    expect(trocaGerente.body.unidade.perfil).toBe('gerente');

    const me = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${trocaGerente.body.token}`);
    expect(me.body.salaoId).toBe(nova.body.id);
    expect(me.body.unidade.nomeUnidade).toBe('Centro');
  });

  it('a empresa agrupa as unidades', async () => {
    const r = await pool.query(`SELECT count(DISTINCT empresa_id)::int AS n FROM saloes WHERE id = ANY($1::int[])`, [
      [salaoId, ...filiais],
    ]);
    expect(r.rows[0].n).toBe(1);
  });
});
