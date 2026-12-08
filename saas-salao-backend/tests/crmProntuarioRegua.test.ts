import { describe, it, expect, beforeAll, afterAll, afterEach } from 'vitest';
import request from 'supertest';
import { app } from '../src/app';
import { pool, queryWithTenant } from '../src/config/db';
import {
  createTestSalao,
  destroyTestSalao,
  createTestUsuarioPerfil,
  createTestUsuario,
  createTestProfissional,
  createTestServico,
  createTestCliente,
  signTestToken,
} from './helpers/tenant';
import { rodarRegua, salaoDoToken, telefoneWhatsapp } from '../src/regua/regua';
import { setEnviador } from '../src/bot/whatsappCloud';

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const H = 3_600_000;

describe('CRM: prontuário, termos, fotos, régua e NPS', () => {
  let salaoId: number;
  let outroSalaoId: number;
  let dono: Awaited<ReturnType<typeof createTestUsuarioPerfil>>;
  let recep: Awaited<ReturnType<typeof createTestUsuarioPerfil>>;
  let profToken: string;
  let prof2Token: string;
  let profId: number;
  let clienteId: number;
  let servicoId: number;
  const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

  const agendar = async (inicio: Date, status = 'confirmado', cliente?: number) => {
    const minutos = 60;
    const { rows: [a] } = await queryWithTenant(
      salaoId,
      `INSERT INTO agendamentos (salao_id, cliente_id, servico_id, profissional_id, inicio, fim, valor, status)
       VALUES ($1, $2, $3, $4, $5, $6, 100, $7) RETURNING id`,
      [salaoId, cliente ?? clienteId, servicoId, profId, inicio, new Date(inicio.getTime() + minutos * 60_000), status]
    );
    return a.id as number;
  };

  beforeAll(async () => {
    salaoId = await createTestSalao('CRM ERP');
    outroSalaoId = await createTestSalao('CRM ERP outro');
    dono = await createTestUsuarioPerfil(salaoId, 'dono');
    recep = await createTestUsuarioPerfil(salaoId, 'recepcionista');
    const u = await createTestUsuario(salaoId, 'profissional', { nome: 'Bia Colorista' });
    profId = await createTestProfissional(salaoId, u.id);
    profToken = signTestToken({ id: u.id, tenantId: salaoId, papel: 'profissional', perfil: 'profissional' });
    const u2 = await createTestUsuario(salaoId, 'profissional', { nome: 'Outra Pro' });
    await createTestProfissional(salaoId, u2.id);
    prof2Token = signTestToken({ id: u2.id, tenantId: salaoId, papel: 'profissional', perfil: 'profissional' });
    clienteId = await createTestCliente(salaoId, { nome: 'Joana Lima', telefone: '11988887777' });
    servicoId = await createTestServico(salaoId, { nome: 'Coloração', valor: 180 });
    await queryWithTenant(salaoId, `UPDATE servicos SET tempo_retorno_dias = 30 WHERE id = $1`, [servicoId]);
  });

  afterEach(() => setEnviador(null));

  afterAll(async () => {
    await destroyTestSalao(salaoId);
    await destroyTestSalao(outroSalaoId);
  });

  it('helpers da régua', () => {
    expect(telefoneWhatsapp('(11) 98888-7777')).toBe('5511988887777');
    expect(salaoDoToken('12.abcdefghijklmnopqrstuvwx')).toBe(12);
    expect(salaoDoToken('x.y')).toBeNull();
  });

  it('anamnese com modelo configurável valida respostas', async () => {
    const m = await request(app).post('/api/prontuario/modelos-anamnese').set(auth(dono.token)).send({
      nome: 'Química capilar',
      campos: [
        { id: 'gestante', rotulo: 'Está gestante?', tipo: 'sim_nao', obrigatorio: true },
        { id: 'ultima_quimica', rotulo: 'Última química', tipo: 'escolha', opcoes: ['Nunca', 'Menos de 3 meses', 'Mais de 3 meses'] },
      ],
    });
    expect(m.status).toBe(201);
    const ruim = await request(app).post(`/api/prontuario/clientes/${clienteId}/registros`).set(auth(recep.token))
      .send({ tipo: 'anamnese', modeloId: m.body.id, respostas: { ultima_quimica: 'Nunca' } });
    expect(ruim.status).toBe(400);
    const ok = await request(app).post(`/api/prontuario/clientes/${clienteId}/registros`).set(auth(recep.token))
      .send({ tipo: 'anamnese', modeloId: m.body.id, respostas: { gestante: false, ultima_quimica: 'Menos de 3 meses', extra: 'x' } });
    expect(ok.status).toBe(201);
    const { rows: [r] } = await queryWithTenant(salaoId, `SELECT respostas FROM prontuario_registros WHERE id = $1`, [ok.body.id]);
    expect(r.respostas).toEqual({ gestante: false, ultima_quimica: 'Menos de 3 meses' });
  });

  it('fórmula e alergia; profissional só vê quem atende; invalidar exige motivo', async () => {
    expect((await request(app).get(`/api/prontuario/clientes/${clienteId}`).set(auth(profToken))).status).toBe(403);
    await agendar(new Date(Date.now() - 40 * 24 * H), 'concluido');
    const f = await request(app).post(`/api/prontuario/clientes/${clienteId}/registros`).set(auth(profToken)).send({
      tipo: 'formula',
      formula: { itens: [{ produto: 'Tinta 7.0', quantidade: 30, unidade: 'g' }, { produto: 'Tinta 7.1', quantidade: 15, unidade: 'g' }], oxidante: '20 vol 1:1,5', pausaMinutos: 35 },
    });
    expect(f.status).toBe(201);
    const al = await request(app).post(`/api/prontuario/clientes/${clienteId}/registros`).set(auth(profToken))
      .send({ tipo: 'alergia', texto: 'PPD (parafenilenodiamina)', gravidade: 'grave' });
    expect(al.status).toBe(201);
    expect((await request(app).get(`/api/prontuario/clientes/${clienteId}`).set(auth(prof2Token))).status).toBe(403);
    const p = await request(app).get(`/api/prontuario/clientes/${clienteId}`).set(auth(profToken));
    expect(p.status).toBe(200);
    expect(p.body.alergias[0]).toMatchObject({ texto: 'PPD (parafenilenodiamina)', gravidade: 'grave' });
    expect(p.body.formulas[0].formula.itens).toHaveLength(2);
    const { rows: [c] } = await queryWithTenant(salaoId, `SELECT atencao_especial FROM clientes WHERE id = $1`, [clienteId]);
    expect(c.atencao_especial).toBe(true);

    expect((await request(app).post(`/api/prontuario/registros/${al.body.id}/invalidar`).set(auth(profToken)).send({})).status).toBe(400);
    expect((await request(app).post(`/api/prontuario/registros/${al.body.id}/invalidar`).set(auth(profToken)).send({ motivo: 'lançado na cliente errada' })).status).toBe(204);
    const p2 = await request(app).get(`/api/prontuario/clientes/${clienteId}`).set(auth(recep.token));
    expect(p2.body.alergias).toHaveLength(0);
    // Outro salão não enxerga nada.
    const outro = await createTestUsuarioPerfil(outroSalaoId, 'dono');
    expect((await request(app).get(`/api/prontuario/clientes/${clienteId}`).set(auth(outro.token))).status).toBe(404);
  });

  it('termo assinado guarda texto, assinatura e hash verificável; nova versão não altera o antigo', async () => {
    const t = await request(app).post('/api/prontuario/termos').set(auth(dono.token))
      .send({ titulo: 'Termo de química', texto: 'Declaro que fui informada dos riscos do procedimento químico e do teste de mecha.' });
    expect(t.status).toBe(201);
    const a = await request(app).post(`/api/prontuario/clientes/${clienteId}/consentimentos`).set(auth(recep.token))
      .set('User-Agent', 'Tablet-recepcao').send({ termoId: t.body.id, assinaturaPng: PNG, nomeAssinante: 'Joana Lima' });
    expect(a.status).toBe(201);
    expect(a.body.hash).toMatch(/^[0-9a-f]{64}$/);
    await request(app).put(`/api/prontuario/termos/${t.body.id}`).set(auth(dono.token))
      .send({ titulo: 'Termo de química', texto: 'Texto novo: declaro que fui informada dos riscos, do teste de mecha e da pausa.' });
    const g = await request(app).get(`/api/prontuario/consentimentos/${a.body.id}`).set(auth(recep.token));
    expect(g.body).toMatchObject({ versao: 1, integridadeOk: true, userAgent: 'Tablet-recepcao' });
    expect(g.body.texto).toContain('dos riscos do procedimento');
    // Adulterar o registro quebra a integridade.
    await queryWithTenant(salaoId, `UPDATE consentimentos_assinados SET nome_assinante = 'Outra' WHERE id = $1`, [a.body.id]);
    expect((await request(app).get(`/api/prontuario/consentimentos/${a.body.id}`).set(auth(recep.token))).body.integridadeOk).toBe(false);
    expect((await request(app).post(`/api/prontuario/clientes/${clienteId}/consentimentos`).set(auth(recep.token))
      .send({ termoId: t.body.id, assinaturaPng: 'data:image/png;base64,<script>', nomeAssinante: 'X' })).status).toBe(400);
  });

  it('fotos antes/depois', async () => {
    const f = await request(app).post(`/api/prontuario/clientes/${clienteId}/fotos`).set(auth(profToken)).send({ imagem: PNG, momento: 'antes', legenda: 'Raiz' });
    expect(f.status).toBe(201);
    const g = await request(app).get(`/api/prontuario/fotos/${f.body.id}`).set(auth(profToken));
    expect(g.status).toBe(200);
    expect(g.headers['content-type']).toBe('image/png');
    expect((await request(app).post(`/api/prontuario/clientes/${clienteId}/fotos`).set(auth(profToken)).send({ imagem: PNG, momento: 'durante' })).status).toBe(400);
    expect((await request(app).delete(`/api/prontuario/fotos/${f.body.id}`).set(auth(profToken))).status).toBe(403);
    expect((await request(app).delete(`/api/prontuario/fotos/${f.body.id}`).set(auth(recep.token))).status).toBe(204);
  });

  it('régua: lembrete com confirmação em um clique, NPS e retorno; sem canal fica pronto para wa.me', async () => {
    const futuro = await agendar(new Date(Date.now() + 20 * H));
    const concluido = await agendar(new Date(Date.now() - 5 * H), 'concluido');

    // Sem WhatsApp configurado.
    let r = await rodarRegua(salaoId);
    expect(r.criados).toBe(2); // lembrete + NPS (retorno não: há horário futuro)
    const semCanal = await request(app).get('/api/crm/regua/envios?status=sem_canal').set(auth(recep.token));
    expect(semCanal.body).toHaveLength(2);
    expect(semCanal.body[0].waMe).toMatch(/^https:\/\/wa\.me\/5511988887777\?text=/);

    // Rodar de novo não duplica.
    expect((await rodarRegua(salaoId)).criados).toBe(0);

    const { rows: [lembrete] } = await queryWithTenant(salaoId, `SELECT token, texto FROM regua_envios WHERE tipo = 'lembrete'`);
    expect(lembrete.texto).toContain(`/r/${lembrete.token}`);
    const info = await request(app).get(`/api/public/r/${lembrete.token}`);
    expect(info.body).toMatchObject({ tipo: 'lembrete', cliente: 'Joana', servico: 'Coloração', confirmado: false });
    expect((await request(app).post(`/api/public/r/${lembrete.token}/confirmar`)).status).toBe(200);
    const { rows: [ag] } = await queryWithTenant(salaoId, `SELECT confirmado_cliente_em FROM agendamentos WHERE id = $1`, [futuro]);
    expect(ag.confirmado_cliente_em).not.toBeNull();
    expect((await request(app).get(`/api/public/r/${salaoId}.tokenquenaoexisteabcdefgh`)).status).toBe(404);

    const { rows: [nps] } = await queryWithTenant(salaoId, `SELECT token FROM regua_envios WHERE tipo = 'nps' AND agendamento_id = $1`, [concluido]);
    expect((await request(app).post(`/api/public/r/${nps.token}/nps`).send({ nota: 11 })).status).toBe(400);
    expect((await request(app).post(`/api/public/r/${nps.token}/nps`).send({ nota: 10, comentario: 'Amei a cor!' })).status).toBe(201);
    expect((await request(app).post(`/api/public/r/${nps.token}/nps`).send({ nota: 3 })).status).toBe(409);
    const resumo = await request(app).get('/api/crm/regua/nps').set(auth(dono.token));
    expect(resumo.body).toMatchObject({ respostas: 1, nps: 100, promotores: 1 });
    expect(resumo.body.porProfissional[0].profissionalId).toBe(profId);

    // Com canal: sai pela Cloud API. Marta fez coloração há 35 dias (ciclo de 30) e não tem horário marcado.
    const marta = await createTestCliente(salaoId, { nome: 'Marta Souza', telefone: '11977776666' });
    await agendar(new Date(Date.now() - 35 * 24 * H), 'concluido', marta);
    await queryWithTenant(salaoId, `UPDATE regua_envios SET status = 'enviado' WHERE status = 'sem_canal'`);
    await pool.query(`UPDATE saloes SET whatsapp_phone_number_id = $2 WHERE id = $1`, [salaoId, `pn-${salaoId}`]);
    const enviados: { para: string; texto: string }[] = [];
    setEnviador(async (_rem, para, texto) => { enviados.push({ para, texto }); });
    r = await rodarRegua(salaoId);
    expect(r.criados).toBe(1);
    expect(enviados).toHaveLength(1);
    expect(enviados[0]).toMatchObject({ para: '5511977776666' });
    expect(enviados[0].texto).toContain('renovar seu Coloração');
    await pool.query(`UPDATE saloes SET whatsapp_phone_number_id = NULL WHERE id = $1`, [salaoId]);

    // Opt-out: nada novo para a cliente.
    await request(app).put(`/api/crm/regua/clientes/${clienteId}/mensagens`).set(auth(recep.token)).send({ aceita: false });
    await agendar(new Date(Date.now() + 10 * H));
    expect((await rodarRegua(salaoId)).criados).toBe(0);
  });

  it('config da régua: só gestor altera e valida faixas', async () => {
    expect((await request(app).put('/api/crm/regua/config').set(auth(recep.token)).send({ lembreteHoras: 48 })).status).toBe(403);
    expect((await request(app).put('/api/crm/regua/config').set(auth(dono.token)).send({ lembreteHoras: 500 })).status).toBe(400);
    const ok = await request(app).put('/api/crm/regua/config').set(auth(dono.token)).send({ lembreteHoras: 48, npsAtivo: false });
    expect(ok.body).toMatchObject({ lembreteHoras: 48, npsAtivo: false, lembreteAtivo: true, whatsappConfigurado: false });
  });
});
