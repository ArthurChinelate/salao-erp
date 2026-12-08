import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { app } from '../src/app';
import { queryWithTenant } from '../src/config/db';
import {
  createTestSalao,
  destroyTestSalao,
  createTestUsuarioPerfil,
  createTestUsuario,
  createTestProfissional,
  createTestServico,
  createTestCliente,
  createTestProduto,
  seedHorarioPadrao,
  signTestToken,
} from './helpers/tenant';
import { primeiraCobranca, statusPelaInadimplencia } from '../src/assinaturas/assinaturas';

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

describe('assinaturas, exceções de escala e portal do profissional', () => {
  let salaoId: number;
  let dono: Awaited<ReturnType<typeof createTestUsuarioPerfil>>;
  let profToken: string;
  let profId: number;
  let clienteId: number;
  let escovaId: number;
  let assinaturaId: number;
  const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

  beforeAll(async () => {
    salaoId = await createTestSalao('Assinatura');
    await seedHorarioPadrao(salaoId);
    dono = await createTestUsuarioPerfil(salaoId, 'dono');
    const u = await createTestUsuario(salaoId, 'profissional', { nome: 'Rita' });
    profId = await createTestProfissional(salaoId, u.id, { comissaoPercentual: 40 });
    profToken = signTestToken({ id: u.id, tenantId: salaoId, papel: 'profissional' });
    clienteId = await createTestCliente(salaoId, { nome: 'Assinante' });
    escovaId = await createTestServico(salaoId, { nome: 'Escova', valor: 60, duracaoMinutos: 45 });
    await queryWithTenant(salaoId, `INSERT INTO servicos_profissionais (salao_id, servico_id, profissional_id) VALUES ($1, $2, $3)`, [salaoId, escovaId, profId]);
  });

  afterAll(async () => {
    await destroyTestSalao(salaoId);
  });

  it('regras puras de vencimento e inadimplência', () => {
    expect(iso(primeiraCobranca(new Date(2026, 0, 10), 15))).toBe('2026-01-15');
    expect(iso(primeiraCobranca(new Date(2026, 0, 20), 15))).toBe('2026-02-15');
    expect(statusPelaInadimplencia(0, 5)).toBe('ativa');
    expect(statusPelaInadimplencia(3, 5)).toBe('inadimplente');
    expect(statusPelaInadimplencia(6, 5)).toBe('bloqueada');
  });

  it('assina, cobra a primeira mensalidade e usa sessão na comanda com comissão sobre o valor da sessão', async () => {
    const plano = await request(app).post('/api/assinaturas/planos').set(auth(dono.token)).send({
      nome: 'Escova ilimitada (4/mês)', servicoId: escovaId, sessoesPorCiclo: 4, valorMensal: 160, diasCarencia: 5,
    });
    expect(plano.status).toBe(201);
    const hoje = new Date();
    const ass = await request(app).post('/api/assinaturas').set(auth(dono.token)).send({
      clienteId, planoId: plano.body.id, diaVencimento: Math.min(hoje.getDate(), 28),
    });
    expect(ass.status).toBe(201);
    assinaturaId = ass.body.id;
    const cob = await request(app).get(`/api/assinaturas/${assinaturaId}/cobrancas`).set(auth(dono.token));
    if (hoje.getDate() <= 28) {
      expect(cob.body).toHaveLength(1);
      await request(app).put(`/api/assinaturas/cobrancas/${cob.body[0].id}/pagar`).set(auth(dono.token)).send({ forma: 'pix' });
    }

    const { rows: [ag] } = await queryWithTenant(
      salaoId,
      `INSERT INTO agendamentos (salao_id, cliente_id, servico_id, profissional_id, inicio, fim, valor)
       VALUES ($1, $2, $3, $4, now(), now() + interval '45 minutes', 60) RETURNING id`,
      [salaoId, clienteId, escovaId, profId]
    );
    const co = await request(app).post('/api/comandas').set(auth(dono.token)).send({ agendamentoId: ag.id });
    const det = await request(app).get(`/api/comandas/${co.body.id}`).set(auth(dono.token));
    const itemId = det.body.itens[0].id;
    const usar = await request(app).put(`/api/assinaturas/comandas/${co.body.id}/itens/${itemId}`).set(auth(dono.token)).send({ usar: true });
    expect(usar.status).toBe(200);
    const det2 = await request(app).get(`/api/comandas/${co.body.id}`).set(auth(dono.token));
    expect(det2.body.valorTotal).toBe('0.00');

    // Profissional lança o produto que gastou, pelo portal.
    const prod = await createTestProduto(salaoId, { nome: 'Leave-in', unidade: 'ml', quantidadeAtual: 500 });
    const lanc = await request(app).put(`/api/portal/itens/${itemId}/produtos`).set(auth(profToken)).send({ produtos: [{ produtoId: prod, quantidade: 5 }] });
    expect(lanc.status).toBe(204);
    const det3 = await request(app).get(`/api/comandas/${co.body.id}`).set(auth(dono.token));
    expect(det3.body.itens[0].produtos[0].quantidadeConsumida).toBe('5.00');

    const fechar = await request(app).post(`/api/comandas/${co.body.id}/fechar`).set(auth(dono.token)).send({
      forma: 'dinheiro', valorConfirmado: 0, itens: [{ itemId, produtos: [{ produtoId: prod, quantidade: 5 }] }],
    });
    expect(fechar.status).toBe(200);
    const { rows: [cm] } = await queryWithTenant(salaoId, `SELECT valor FROM comissoes WHERE comanda_item_id = $1`, [itemId]);
    expect(Number(cm.valor)).toBe(16); // 40% de 160/4

    // Extrato do portal com memória de cálculo.
    const ext = await request(app).get('/api/portal/extrato').set(auth(profToken));
    expect(ext.status).toBe(200);
    expect(ext.body.comissoes[0].memoria.baseCalculo).toBe(40);
  });

  it('mensalidade vencida além da carência bloqueia o uso', async () => {
    // Simula uma cobrança vencida há 10 dias.
    await queryWithTenant(
      salaoId,
      `INSERT INTO assinatura_cobrancas (salao_id, assinatura_id, competencia, vencimento, valor)
       VALUES ($1, $2, current_date - 40, current_date - 10, 160)`,
      [salaoId, assinaturaId]
    );
    const proc = await request(app).post('/api/assinaturas/processar').set(auth(dono.token));
    expect(proc.status).toBe(200);
    const lista = await request(app).get(`/api/assinaturas?clienteId=${clienteId}`).set(auth(dono.token));
    expect(lista.body[0].status).toBe('bloqueada');

    const { rows: [ag] } = await queryWithTenant(
      salaoId,
      `INSERT INTO agendamentos (salao_id, cliente_id, servico_id, profissional_id, inicio, fim, valor)
       VALUES ($1, $2, $3, $4, now() + interval '1 day', now() + interval '1 day 45 minutes', 60) RETURNING id`,
      [salaoId, clienteId, escovaId, profId]
    );
    const co = await request(app).post('/api/comandas').set(auth(dono.token)).send({ agendamentoId: ag.id });
    const det = await request(app).get(`/api/comandas/${co.body.id}`).set(auth(dono.token));
    const usar = await request(app)
      .put(`/api/assinaturas/comandas/${co.body.id}/itens/${det.body.itens[0].id}`)
      .set(auth(dono.token))
      .send({ usar: true });
    expect(usar.status).toBe(403);

    // Pagar a atrasada desbloqueia.
    const cobs = await request(app).get(`/api/assinaturas/${assinaturaId}/cobrancas`).set(auth(dono.token));
    const atrasada = cobs.body.find((c: any) => c.status === 'pendente');
    const pg = await request(app).put(`/api/assinaturas/cobrancas/${atrasada.id}/pagar`).set(auth(dono.token)).send({});
    expect(pg.body.status).toBe('ativa');
  });

  it('exceção de escala abre horário extra num domingo e o profissional é notificado do agendamento', async () => {
    const d = new Date();
    d.setDate(d.getDate() + ((7 - d.getDay()) % 7 || 7)); // próximo domingo
    const data = iso(d);
    const antes = await request(app)
      .get(`/api/agendamentos/disponibilidade?servicoId=${escovaId}&profissionalId=${profId}&data=${data}`)
      .set(auth(dono.token));
    expect(antes.body.slots).toEqual([]);
    const ex = await request(app).post('/api/escalas/me/excecoes').set(auth(profToken)).send({ data, inicio: '10:00', fim: '12:00', motivo: 'Noiva' });
    expect(ex.status).toBe(201);
    const depois = await request(app)
      .get(`/api/agendamentos/disponibilidade?servicoId=${escovaId}&profissionalId=${profId}&data=${data}`)
      .set(auth(dono.token));
    expect(depois.body.slots[0]).toBe('10:00');
    expect(depois.body.slots).not.toContain('11:30');

    const ag = await request(app).post('/api/agendamentos').set(auth(dono.token)).send({
      clienteId, servicoId: escovaId, profissionalId: profId, inicio: new Date(d.getFullYear(), d.getMonth(), d.getDate(), 10, 0).toISOString(),
    });
    expect(ag.status).toBe(201);
    await new Promise((r) => setTimeout(r, 200));
    const notifs = await request(app).get('/api/portal/notificacoes').set(auth(profToken));
    expect(notifs.body[0].titulo).toBe('Novo agendamento');
    const agenda = await request(app).get(`/api/portal/agenda?data=${data}`).set(auth(profToken));
    expect(agenda.body).toHaveLength(1);
    // Gestor não usa o portal do profissional.
    expect((await request(app).get('/api/portal/agenda').set(auth(dono.token))).status).toBe(403);
  });
});
