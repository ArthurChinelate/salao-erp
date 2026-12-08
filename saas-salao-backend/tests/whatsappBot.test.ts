import { describe, it, expect, beforeAll, afterAll, afterEach } from 'vitest';
import crypto from 'crypto';
import request from 'supertest';
import { app } from '../src/app';
import { pool, queryWithTenant } from '../src/config/db';
import { setEnviador } from '../src/bot/whatsappCloud';
import {
  createTestSalao,
  destroyTestSalao,
  createTestUsuario,
  createTestProfissional,
  createTestServico,
  createTestCliente,
  gerarCpf,
  seedHorarioPadrao,
  signTestToken,
} from './helpers/tenant';

const APP_SECRET = 'segredo-de-teste';
const VERIFY_TOKEN = 'verificacao-de-teste';

const assinar = (body: string) => `sha256=${crypto.createHmac('sha256', APP_SECRET).update(body).digest('hex')}`;

const payloadMeta = (phoneNumberId: string, waId: string, texto: string, messageId: string, nome = 'Marina Lopes') => ({
  object: 'whatsapp_business_account',
  entry: [
    {
      id: 'WABA',
      changes: [
        {
          field: 'messages',
          value: {
            messaging_product: 'whatsapp',
            metadata: { display_phone_number: '5511900000000', phone_number_id: phoneNumberId },
            contacts: [{ profile: { name: nome }, wa_id: waId }],
            messages: [{ from: waId, id: messageId, timestamp: '0', type: 'text', text: { body: texto } }],
          },
        },
      ],
    },
  ],
});

// Lines like "3. 14:30" → ["14:30", ...]; "1. ter, 21/10" → ["ter, 21/10", ...].
const opcoesListadas = (resposta: string) =>
  resposta
    .split('\n')
    .map((l) => l.match(/^\d+\. (.+)$/)?.[1])
    .filter((x): x is string => !!x);

describe('WhatsApp booking bot', () => {
  let salaoId: number;
  let gestorToken: string;
  let servicoId: number;
  let anaId: number;
  let biaId: number;
  const auth = () => ({ Authorization: `Bearer ${gestorToken}` });

  beforeAll(async () => {
    process.env.WHATSAPP_APP_SECRET = APP_SECRET;
    process.env.WHATSAPP_VERIFY_TOKEN = VERIFY_TOKEN;

    salaoId = await createTestSalao('Studio Bot');
    await seedHorarioPadrao(salaoId);
    const gestor = await createTestUsuario(salaoId, 'gestor');
    gestorToken = signTestToken({ id: gestor.id, tenantId: salaoId, papel: 'gestor' });

    const ana = await createTestUsuario(salaoId, 'profissional', { nome: 'Ana Souza' });
    anaId = await createTestProfissional(salaoId, ana.id);
    const bia = await createTestUsuario(salaoId, 'profissional', { nome: 'Bia Lima' });
    biaId = await createTestProfissional(salaoId, bia.id);

    servicoId = await createTestServico(salaoId, { nome: 'Corte feminino', duracaoMinutos: 30, valor: 80 });
    await queryWithTenant(
      salaoId,
      `INSERT INTO servicos_profissionais (salao_id, servico_id, profissional_id) VALUES ($1, $2, $3), ($1, $2, $4)`,
      [salaoId, servicoId, anaId, biaId]
    );
    // Bia only works tuesdays, 10:00-12:00.
    await queryWithTenant(
      salaoId,
      `INSERT INTO horarios_profissionais (salao_id, profissional_id, dia_semana, trabalha, inicio, fim)
       SELECT $1, $2, d, d = 2, CASE WHEN d = 2 THEN '10:00'::time END, CASE WHEN d = 2 THEN '12:00'::time END
       FROM generate_series(0, 6) AS d`,
      [salaoId, biaId]
    );
  });

  afterEach(() => setEnviador(null));

  afterAll(async () => {
    await destroyTestSalao(salaoId);
  });

  const simular = async (telefone: string, texto: string, nome = 'Marina Lopes') => {
    const res = await request(app).post('/api/whatsapp/simular').set(auth()).send({ telefone, nome, texto });
    expect(res.status).toBe(200);
    return res.body.respostas as string[];
  };

  // "1" (agendar) from the menu, going through the first-booking cadastro
  // (consent, nome, e-mail, CPF) when the bot asks for it; returns the
  // serviços list.
  const agendar = async (telefone: string, nome = 'Marina Lopes') => {
    const [primeira] = await simular(telefone, '1');
    if (!primeira.includes('Você concorda?')) return primeira;
    await simular(telefone, '1');
    await simular(telefone, nome);
    await simular(telefone, `${somenteNumeros(telefone)}@teste.com`);
    const respostas = await simular(telefone, gerarCpf());
    return respostas[respostas.length - 1];
  };
  const somenteNumeros = (t: string) => t.replace(/\D/g, '');

  // Walks the menu: agendar → Corte → profissional n → first day → first time.
  const ateConfirmacao = async (telefone: string, profissionalOpcao: string) => {
    const [menu] = await simular(telefone, 'oi');
    expect(menu).toContain('Studio Bot');
    const servicos = await agendar(telefone);
    expect(servicos).toContain('Corte feminino (30 min · R$ 80,00)');
    const [profissionais] = await simular(telefone, '1');
    expect(opcoesListadas(profissionais)).toEqual(['Ana Souza', 'Bia Lima', 'Sem preferência']);
    const [dias] = await simular(telefone, profissionalOpcao);
    const [horarios] = await simular(telefone, '1');
    const [confirmacao] = await simular(telefone, '1');
    return { dias: opcoesListadas(dias), horarios: opcoesListadas(horarios), confirmacao };
  };

  it('books a serviço end to end inside the salão hours, saved as origem bot', async () => {
    const { horarios, confirmacao } = await ateConfirmacao('11 98888-0001', '1');
    expect(confirmacao).toContain('Corte feminino');
    expect(confirmacao).toContain('com Ana Souza');

    const [feito] = await simular('11 98888-0001', '1');
    expect(feito).toContain('Prontinho, Marina!');

    const { rows } = await queryWithTenant(
      salaoId,
      `SELECT a.inicio, a.fim, a.valor, a.origem, a.profissional_id, c.nome, c.telefone
       FROM agendamentos a JOIN clientes c ON c.id = a.cliente_id WHERE c.telefone = '11988880001'`
    );
    expect(rows).toHaveLength(1);
    const ag = rows[0];
    expect(ag).toMatchObject({ origem: 'bot', profissional_id: anaId, nome: 'Marina Lopes', valor: '80.00' });
    const inicio = new Date(ag.inicio);
    expect(inicio.getTime()).toBeGreaterThan(Date.now());
    expect(inicio.getDay()).not.toBe(0); // domingo fechado
    expect(`${String(inicio.getHours()).padStart(2, '0')}:${String(inicio.getMinutes()).padStart(2, '0')}`).toBe(horarios[0]);
    expect(new Date(ag.fim).getTime() - inicio.getTime()).toBe(30 * 60_000);
  });

  it('does not offer a time that is already booked', async () => {
    const primeiro = (await queryWithTenant(salaoId, `SELECT inicio FROM agendamentos WHERE profissional_id = $1`, [anaId]))
      .rows[0].inicio as Date;
    const { horarios } = await ateConfirmacao('11 98888-0002', '1');
    const ocupado = `${String(primeiro.getHours()).padStart(2, '0')}:${String(primeiro.getMinutes()).padStart(2, '0')}`;
    expect(horarios).not.toContain(ocupado);
  });

  it("only offers the profissional's own working days and hours", async () => {
    const { dias, horarios } = await ateConfirmacao('11 98888-0003', '2');
    expect(dias.length).toBeGreaterThan(0);
    for (const dia of dias) expect(dia).toMatch(/ter, /);
    for (const hora of horarios) {
      expect(hora >= '10:00' && hora <= '11:30').toBe(true);
    }
  });

  it('a typed time that is not free is refused and the free times re-listed', async () => {
    const tel = '11 98888-0004';
    await simular(tel, 'oi');
    await agendar(tel);
    await simular(tel, 'corte');
    await simular(tel, 'Bia');
    await simular(tel, '1');
    const [resposta] = await simular(tel, '18:00');
    expect(resposta).toContain('18:00 não está livre');
  });

  it('hands the conversa to a human on request, then stays quiet', async () => {
    const tel = '11 98888-0005';
    await simular(tel, 'oi');
    const [resposta] = await simular(tel, 'quero falar com uma atendente');
    expect(resposta).toContain('alguém da equipe');

    const fila = await request(app).get('/api/conversas').set(auth());
    const conversa = fila.body.conversas.find((c: any) => c.cliente.telefone === '11988880005');
    expect(conversa).toMatchObject({ status: 'aguardando_humano', motivo: 'pedido_atendente_humano' });

    expect(await simular(tel, 'alô?')).toEqual([]);

    // Devolver ao bot → it answers again, from the menu.
    await request(app).put(`/api/conversas/${conversa.id}/devolver-bot`).set(auth());
    const [menu] = await simular(tel, 'oi');
    expect(menu).toContain('Agendar um horário');
  });

  it('sends a complaint straight to the queue as crítico', async () => {
    const tel = '11 98888-0006';
    await simular(tel, 'oi');
    await simular(tel, 'fiquei muito insatisfeita com o corte');
    const { rows } = await queryWithTenant(
      salaoId,
      `SELECT cv.status, cv.natureza, cv.gravidade FROM conversas cv JOIN clientes c ON c.id = cv.cliente_id
       WHERE c.telefone = '11988880006'`
    );
    expect(rows[0]).toEqual({ status: 'aguardando_humano', natureza: 'reclamacao', gravidade: 'critico' });
  });

  it('after three answers it cannot understand, hands over as impasse', async () => {
    const tel = '11 98888-0007';
    await simular(tel, 'oi');
    const [primeira] = await simular(tel, 'banana');
    expect(primeira).toContain('Não entendi');
    await simular(tel, 'banana');
    const [terceira] = await simular(tel, 'banana');
    expect(terceira).toContain('alguém da equipe');
    const { rows } = await queryWithTenant(
      salaoId,
      `SELECT cv.motivo FROM conversas cv JOIN clientes c ON c.id = cv.cliente_id WHERE c.telefone = '11988880007'`
    );
    expect(rows[0].motivo).toBe('impasse_nas_alternativas');
  });

  it('recognizes an existing cliente from a wa_id without the mobile 9', async () => {
    await createTestCliente(salaoId, { nome: 'Joana Prado', telefone: '(21) 98765-4321' });
    const [menu] = await simular('552187654321', 'oi', 'Jo');
    expect(menu).toContain('Olá, Joana!');
    const { rows } = await queryWithTenant(salaoId, `SELECT count(*) FROM clientes WHERE regexp_replace(telefone, '\\D', '', 'g') LIKE '%87654321'`);
    expect(rows[0].count).toBe('1');
  });

  it('asks for consent, nome completo, e-mail and CPF before the first booking, and saves them', async () => {
    const tel = '11 98888-0010';
    await simular(tel, 'oi', 'Mari');
    const [aviso] = await simular(tel, '1');
    expect(aviso).toContain('nome completo, e-mail e CPF');
    expect(aviso).toMatch(/\/s\/[^/]+\/privacidade/);

    // Declining goes back to the menu without asking anything.
    const recusa = await simular(tel, '2');
    expect(recusa[0]).toContain('Sem esses dados');
    await simular(tel, '1');
    expect((await simular(tel, '1'))[0]).toContain('nome completo');
    await simular(tel, 'Mariana Torres');
    expect((await simular(tel, 'nao-e-email'))[0]).toContain('não parece válido');
    await simular(tel, 'Mariana@Teste.com');
    expect((await simular(tel, '123.456.789-00'))[0]).toContain('CPF não parece válido');
    const cpf = gerarCpf();
    const respostas = await simular(tel, cpf);
    expect(respostas[0]).toContain('Obrigado, Mariana!');
    expect(respostas[1]).toContain('Qual serviço');

    const { rows } = await queryWithTenant(
      salaoId,
      `SELECT nome, email, cpf, consentimento_em, consentimento_versao FROM clientes WHERE telefone = '11988880010'`
    );
    expect(rows[0]).toMatchObject({ nome: 'Mariana Torres', email: 'mariana@teste.com', cpf });
    expect(rows[0].consentimento_em).toBeTruthy();
    expect(rows[0].consentimento_versao).toBeTruthy();

    // Next time it goes straight to the serviços.
    await simular(tel, 'menu');
    expect((await simular(tel, '1'))[0]).toContain('Qual serviço');
  });

  it('hands over when the CPF is already on another cliente', async () => {
    const cpf = gerarCpf();
    const outro = await createTestCliente(salaoId, { telefone: '11977770099' });
    await queryWithTenant(salaoId, `UPDATE clientes SET cpf = $1 WHERE id = $2`, [cpf, outro]);
    const tel = '11 98888-0011';
    await simular(tel, 'oi');
    await simular(tel, '1');
    await simular(tel, '1');
    await simular(tel, 'Teresa Lima');
    await simular(tel, 'teresa@teste.com');
    const [resposta] = await simular(tel, cpf);
    expect(resposta).toContain('outro cadastro');
    expect(resposta).toContain('alguém da equipe');
  });

  it('lists the cliente own upcoming agendamentos', async () => {
    await simular('11 98888-0001', 'oi');
    const [lista] = await simular('11 98888-0001', '2');
    expect(lista).toContain('Corte feminino com Ana Souza');
  });

  describe('Meta webhook', () => {
    const phoneNumberId = String(Date.now());

    beforeAll(async () => {
      const res = await request(app)
        .put('/api/whatsapp')
        .set(auth())
        .send({ telefone: '+55 11 90000-0000', conectado: true, botAtivo: true, phoneNumberId, accessToken: 'EAAG-teste' });
      expect(res.status).toBe(200);
    });

    const postar = (body: object, assinatura?: string) => {
      const raw = JSON.stringify(body);
      return request(app)
        .post('/api/webhooks/whatsapp')
        .set('Content-Type', 'application/json')
        .set('X-Hub-Signature-256', assinatura ?? assinar(raw))
        .send(raw);
    };

    it('answers the subscription handshake only with the right verify token', async () => {
      const ok = await request(app)
        .get('/api/webhooks/whatsapp')
        .query({ 'hub.mode': 'subscribe', 'hub.verify_token': VERIFY_TOKEN, 'hub.challenge': '12345' });
      expect(ok.status).toBe(200);
      expect(ok.text).toBe('12345');
      const errado = await request(app)
        .get('/api/webhooks/whatsapp')
        .query({ 'hub.mode': 'subscribe', 'hub.verify_token': 'x', 'hub.challenge': '12345' });
      expect(errado.status).toBe(403);
    });

    it('rejects a request without a valid signature', async () => {
      const res = await postar(payloadMeta(phoneNumberId, '5511977770001', 'oi', 'wamid.x'), 'sha256=00');
      expect(res.status).toBe(401);
    });

    it('replies through the Cloud API with the salão token, once per message id', async () => {
      const enviados: Array<{ para: string; texto: string; token: string | null; phoneNumberId: string }> = [];
      setEnviador(async (remetente, para, texto) => {
        enviados.push({ para, texto, token: remetente.accessToken, phoneNumberId: remetente.phoneNumberId });
      });

      const body = payloadMeta(phoneNumberId, '5511977770001', 'oi', `wamid.${Date.now()}`);
      expect((await postar(body)).status).toBe(200);
      expect(enviados).toHaveLength(1);
      expect(enviados[0]).toMatchObject({ para: '5511977770001', token: 'EAAG-teste', phoneNumberId });
      expect(enviados[0].texto).toContain('Olá, Marina!');

      // Meta redelivers the same message: no second reply.
      expect((await postar(body)).status).toBe(200);
      expect(enviados).toHaveLength(1);
    });

    it('ignores numbers that belong to no salão', async () => {
      const enviados: string[] = [];
      setEnviador(async (_r, _p, texto) => {
        enviados.push(texto);
      });
      const res = await postar(payloadMeta('999999999999999', '5511977770002', 'oi', `wamid.o${Date.now()}`));
      expect(res.status).toBe(200);
      expect(enviados).toEqual([]);
    });

    it('with the bot switched off, queues the message for the team without replying', async () => {
      await request(app).put('/api/whatsapp').set(auth()).send({ telefone: '+55 11 90000-0000', conectado: true, botAtivo: false });
      const enviados: string[] = [];
      setEnviador(async (_r, _p, texto) => {
        enviados.push(texto);
      });
      await postar(payloadMeta(phoneNumberId, '5511977770003', 'oi, tem horário amanhã?', `wamid.off${Date.now()}`));
      expect(enviados).toEqual([]);
      const { rows } = await queryWithTenant(
        salaoId,
        `SELECT cv.status, cv.motivo FROM conversas cv JOIN clientes c ON c.id = cv.cliente_id WHERE c.telefone = '11977770003'`
      );
      expect(rows[0]).toEqual({ status: 'aguardando_humano', motivo: 'bot_desligado' });
    });
  });

  describe('configuration', () => {
    it('never returns the token, only whether one is set; keeps it when omitted', async () => {
      await request(app).put('/api/whatsapp').set(auth()).send({ telefone: null, conectado: false, accessToken: 'EAAG-x' });
      const res = await request(app).put('/api/whatsapp').set(auth()).send({ telefone: null, conectado: false });
      expect(res.body.tokenConfigurado).toBe(true);
      expect(JSON.stringify(res.body)).not.toContain('EAAG');

      const limpo = await request(app).put('/api/whatsapp').set(auth()).send({ telefone: null, conectado: false, accessToken: '' });
      expect(limpo.body.tokenConfigurado).toBe(false);
    });

    it('refuses a phone number id already used by another salão, or one that is not numeric', async () => {
      const outro = await createTestSalao();
      try {
        await pool.query(`UPDATE saloes SET whatsapp_phone_number_id = '424242424242' WHERE id = $1`, [outro]);
        const conflito = await request(app)
          .put('/api/whatsapp')
          .set(auth())
          .send({ telefone: null, conectado: false, phoneNumberId: '424242424242' });
        expect(conflito.status).toBe(409);
      } finally {
        await destroyTestSalao(outro);
      }
      const invalido = await request(app).put('/api/whatsapp').set(auth()).send({ conectado: false, phoneNumberId: 'abc' });
      expect(invalido.status).toBe(400);
    });

    it('only gestor can run the simulator', async () => {
      const recepcao = await createTestUsuario(salaoId, 'recepcao');
      const token = signTestToken({ id: recepcao.id, tenantId: salaoId, papel: 'recepcao' });
      const res = await request(app)
        .post('/api/whatsapp/simular')
        .set({ Authorization: `Bearer ${token}` })
        .send({ telefone: '11999990000', texto: 'oi' });
      expect(res.status).toBe(403);
    });
  });
});
