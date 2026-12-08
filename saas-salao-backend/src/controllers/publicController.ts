import { NextFunction, Request, Response } from 'express';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import { pool, queryWithTenant, withTenantTransaction } from '../config/db';
import { ehTokenDaEquipe } from '../middlewares/authMiddleware';
import {
  SENHA_MINIMA_CLIENTE,
  assinarTokenCliente,
  cadastrarContaCliente,
  mensagemDeConflito,
  validarDadosConta,
  verificarTokenCliente,
} from '../contas/contaCliente';
import {
  agendaDoPeriodo,
  criarAgendamento,
  horariosLivres,
  paraData,
  profissionaisDoServico,
  servicosAgendaveis,
  telefoneParaSalvar,
} from '../agendamento/autoatendimento';
import { ordenarParaCliente } from '../servicos/ordem';

// Public, no-login salão page (req. módulo 14). Only institutional data
// leaves here: never clientes, agenda, comissões, receita or estoque.
// saloes has no RLS, so the slug lookup is a plain pool query; everything
// after that goes through the salão's own tenant context like any other
// RLS read, so a slug can only ever reach its own salão's rows.

// Staff of this same salão may preview the page before publishing it
// ("Ver como o cliente vê"). A missing, invalid or other-salão token is
// simply ignored — it never turns into a 401/403 on a public route.
const tenantDoToken = (req: Request): number | null => {
  const token = req.headers['authorization']?.split(' ')[1];
  if (!token) return null;
  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET as string);
    return ehTokenDaEquipe(decoded) ? decoded.tenantId : null;
  } catch {
    return null;
  }
};

// The salão behind :slug, if its page is published (or previewed by its
// own staff). Same null for "no such slug" and "not published", so the
// page doesn't reveal whether a salão exists in the system.
const salaoDoSlug = async (req: Request) => {
  const {
    rows: [salao],
  } = await pool.query(
    `SELECT id, nome, slug, logo_url, descricao, telefone, endereco, instagram, pagina_publicada, exibicao_precos,
            -- The promoção only while active and not past its last day (Brasília).
            CASE WHEN promocao_ativa AND promocao_titulo IS NOT NULL
                  AND (promocao_ate IS NULL OR promocao_ate >= (now() AT TIME ZONE 'America/Sao_Paulo')::date)
                 THEN json_build_object('titulo', promocao_titulo, 'texto', promocao_texto,
                                        'ate', to_char(promocao_ate, 'YYYY-MM-DD'))
            END AS promocao
     FROM saloes WHERE slug = $1`,
    [String(req.params.slug).toLowerCase()]
  );
  if (!salao) return null;
  const preview = !salao.pagina_publicada && tenantDoToken(req) === salao.id;
  if (!salao.pagina_publicada && !preview) return null;
  return { ...salao, preview };
};

const naoEncontrada = (res: Response) => res.status(404).json({ error: 'Página não encontrada.' });

export const getPaginaPublica = async (req: Request, res: Response) => {
  try {
    const salao = await salaoDoSlug(req);
    if (!salao) return naoEncontrada(res);
    const { preview } = salao;

    const { servicos, horarios } = await withTenantTransaction(salao.id, async (client) => {
      const servicos = await client.query(
        `SELECT id, nome_mostra, nome_consulta, categoria, duracao_minutos, valor, sob_consulta, a_partir_de FROM servicos WHERE ativo AND tipo = 'servico'`
      );
      const horarios = await client.query(
        `SELECT dia_semana, aberto, abertura, fechamento FROM horarios_funcionamento ORDER BY dia_semana`
      );
      return { servicos: ordenarParaCliente(servicos.rows), horarios: horarios.rows };
    });

    const ocultarPrecos = salao.exibicao_precos === 'ocultar';
    res.json({
      nome: salao.nome,
      slug: salao.slug,
      logoUrl: salao.logo_url,
      descricao: salao.descricao,
      telefone: salao.telefone,
      endereco: salao.endereco,
      instagram: salao.instagram,
      exibicaoPrecos: salao.exibicao_precos,
      preview,
      promocao: salao.promocao ?? null,
      servicos: servicos.map((s) => ({
        // Lets "Agendar" on a serviço open the online booking on it.
        id: s.id,
        nome: s.nome_mostra,
        categoria: s.categoria,
        duracaoMinutos: s.duracao_minutos,
        // Hidden prices aren't just hidden in the UI — they never leave the
        // server. A sob consulta serviço's valor is only a staff reference.
        valor: ocultarPrecos || s.sob_consulta ? null : Number(s.valor),
        sobConsulta: s.sob_consulta,
        // valor is a starting price: clients see "a partir de R$ X".
        aPartirDe: s.a_partir_de,
      })),
      horarios: horarios.map((h) => ({
        diaSemana: h.dia_semana,
        aberto: h.aberto,
        abertura: h.abertura,
        fechamento: h.fechamento,
      })),
    });
  } catch (error) {
    console.error('[ERROR] Falha ao buscar página pública:', error);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};

// ---------- Conta do cliente ----------
// A client signs up (nome, e-mail, telefone, CPF, password and LGPD
// consent) or logs in on the salão's own page; the account is only good
// at that salão. Online booking requires it.

declare global {
  namespace Express {
    interface Request {
      contaCliente?: { id: number; clienteId: number; salaoId: number };
    }
  }
}

const precisaEntrar = (res: Response) => res.status(401).json({ error: 'Entre na sua conta para continuar.' });

// Resolves :slug and the client's own token for it. A token from another
// salão, a staff token, or an account that was removed or asked to be
// deleted all get the same 401.
export const autenticarCliente = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const salao = await salaoDoSlug(req);
    if (!salao) return naoEncontrada(res);
    const token = req.headers['authorization']?.split(' ')[1];
    const payload = token ? verificarTokenCliente(token) : null;
    if (!payload || payload.tenantId !== salao.id) return precisaEntrar(res);
    const { rows } = await queryWithTenant(
      salao.id,
      `SELECT id, cliente_id FROM contas_clientes WHERE id = $1 AND exclusao_solicitada_em IS NULL`,
      [payload.contaId]
    );
    if (rows.length === 0) return precisaEntrar(res);
    req.contaCliente = { id: rows[0].id, clienteId: rows[0].cliente_id, salaoId: salao.id };
    next();
  } catch (error) {
    console.error('[ERROR] Falha ao autenticar conta de cliente:', error);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};

const resumoConta = async (salaoId: number, contaId: number) => {
  const {
    rows: [c],
  } = await queryWithTenant(
    salaoId,
    `SELECT cl.nome, cc.email, cl.telefone, cl.cpf, cc.consentimento_em, cc.consentimento_versao
     FROM contas_clientes cc JOIN clientes cl ON cl.id = cc.cliente_id
     WHERE cc.id = $1`,
    [contaId]
  );
  return {
    nome: c.nome,
    email: c.email,
    telefone: c.telefone,
    // The client's own CPF goes to the client; the page masks it on screen.
    cpf: c.cpf,
    consentimentoEm: c.consentimento_em,
    consentimentoVersao: c.consentimento_versao,
  };
};

// POST /api/public/saloes/:slug/conta
// { nome, email, telefone, cpf, senha, consentimento: true }
export const cadastrarConta = async (req: Request, res: Response) => {
  try {
    const salao = await salaoDoSlug(req);
    if (!salao) return naoEncontrada(res);

    const validacao = validarDadosConta(req.body);
    if ('erro' in validacao) return res.status(400).json({ error: validacao.erro });
    const { senha, consentimento } = req.body ?? {};
    if (typeof senha !== 'string' || senha.length < SENHA_MINIMA_CLIENTE) {
      return res.status(400).json({ error: `A senha deve ter pelo menos ${SENHA_MINIMA_CLIENTE} caracteres.` });
    }
    if (consentimento !== true) {
      return res.status(400).json({ error: 'Para criar a conta, é preciso concordar com o aviso de privacidade.' });
    }

    const resultado = await cadastrarContaCliente(salao.id, validacao.dados, await bcrypt.hash(senha, 10));
    if (!resultado.ok) return res.status(resultado.status).json({ error: resultado.erro });

    res.status(201).json({
      token: assinarTokenCliente({ contaId: resultado.contaId, clienteId: resultado.clienteId, tenantId: salao.id }),
      conta: await resumoConta(salao.id, resultado.contaId),
    });
  } catch (error) {
    console.error('[ERROR] Falha ao criar conta de cliente:', error);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};

// Compared against when the e-mail has no account, so a wrong e-mail
// takes as long as a wrong password and the timing doesn't tell them apart.
const HASH_FICTICIO = bcrypt.hashSync('senha-que-ninguem-tem', 10);

// POST /api/public/saloes/:slug/conta/login  { email, senha }
export const entrarNaConta = async (req: Request, res: Response) => {
  try {
    const salao = await salaoDoSlug(req);
    if (!salao) return naoEncontrada(res);

    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const senha = typeof req.body?.senha === 'string' ? req.body.senha : '';
    const {
      rows: [conta],
    } = await queryWithTenant(
      salao.id,
      `SELECT id, cliente_id, senha_hash, exclusao_solicitada_em FROM contas_clientes WHERE email = $1`,
      [email]
    );
    const senhaValida = await bcrypt.compare(senha, conta?.senha_hash ?? HASH_FICTICIO);
    if (!conta || !senhaValida) return res.status(401).json({ error: 'E-mail ou senha incorretos.' });
    if (conta.exclusao_solicitada_em) {
      return res.status(401).json({ error: 'Você pediu a exclusão desta conta. Para voltar a usá-la, fale com o salão.' });
    }

    res.json({
      token: assinarTokenCliente({ contaId: conta.id, clienteId: conta.cliente_id, tenantId: salao.id }),
      conta: await resumoConta(salao.id, conta.id),
    });
  } catch (error) {
    console.error('[ERROR] Falha ao entrar na conta de cliente:', error);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};

// GET /api/public/saloes/:slug/conta — the client's own data (LGPD access)
// and their upcoming agendamentos at this salão.
export const getMinhaConta = async (req: Request, res: Response) => {
  try {
    const { id, clienteId, salaoId } = req.contaCliente!;
    const { rows } = await queryWithTenant(
      salaoId,
      `SELECT a.id, a.inicio, s.nome_mostra AS servico, u.nome AS profissional
       FROM agendamentos a
       JOIN servicos s ON s.id = a.servico_id
       JOIN profissionais p ON p.id = a.profissional_id
       JOIN usuarios u ON u.id = p.usuario_id
       WHERE a.cliente_id = $1 AND a.status = 'confirmado' AND a.inicio > now()
       ORDER BY a.inicio`,
      [clienteId]
    );
    res.json({
      ...(await resumoConta(salaoId, id)),
      proximosAgendamentos: rows.map((r) => ({
        id: r.id,
        inicio: r.inicio,
        servico: r.servico,
        profissional: r.profissional,
      })),
    });
  } catch (error) {
    console.error('[ERROR] Falha ao buscar conta de cliente:', error);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};

// PUT /api/public/saloes/:slug/conta
// { nome, email, telefone, cpf, senhaAtual?, novaSenha? } — the client
// corrects their own data (LGPD). Changing the e-mail or the password asks
// for the current password.
export const atualizarMinhaConta = async (req: Request, res: Response) => {
  try {
    const { id, clienteId, salaoId } = req.contaCliente!;
    const validacao = validarDadosConta(req.body);
    if ('erro' in validacao) return res.status(400).json({ error: validacao.erro });
    const { dados } = validacao;
    const { senhaAtual, novaSenha } = req.body ?? {};
    if (novaSenha !== undefined && novaSenha !== '' && (typeof novaSenha !== 'string' || novaSenha.length < SENHA_MINIMA_CLIENTE)) {
      return res.status(400).json({ error: `A nova senha deve ter pelo menos ${SENHA_MINIMA_CLIENTE} caracteres.` });
    }

    const {
      rows: [conta],
    } = await queryWithTenant(salaoId, `SELECT email, senha_hash FROM contas_clientes WHERE id = $1`, [id]);
    const trocaSenha = typeof novaSenha === 'string' && novaSenha !== '';
    if (trocaSenha || dados.email !== conta.email) {
      if (typeof senhaAtual !== 'string' || !(await bcrypt.compare(senhaAtual, conta.senha_hash))) {
        return res.status(400).json({ error: 'Para trocar o e-mail ou a senha, informe sua senha atual corretamente.' });
      }
    }
    const novoHash = trocaSenha ? await bcrypt.hash(novaSenha, 10) : null;

    try {
      await withTenantTransaction(salaoId, async (client) => {
        const {
          rows: [atual],
        } = await client.query(`SELECT telefone FROM clientes WHERE id = $1`, [clienteId]);
        // Only a phone the client actually changed is re-saved, so the
        // salão's own formatting of an unchanged number stays put.
        const telefone =
          telefoneParaSalvar(atual.telefone) === telefoneParaSalvar(dados.telefone)
            ? atual.telefone
            : telefoneParaSalvar(dados.telefone);
        await client.query(`UPDATE clientes SET nome = $1, email = $2, telefone = $3, cpf = $4 WHERE id = $5`, [
          dados.nome,
          dados.email,
          telefone,
          dados.cpf,
          clienteId,
        ]);
        await client.query(
          `UPDATE contas_clientes SET email = $1, senha_hash = COALESCE($2, senha_hash) WHERE id = $3`,
          [dados.email, novoHash, id]
        );
      });
    } catch (error) {
      const mensagem = mensagemDeConflito(error);
      if (mensagem) return res.status(409).json({ error: mensagem });
      throw error;
    }
    res.json(await resumoConta(salaoId, id));
  } catch (error) {
    console.error('[ERROR] Falha ao atualizar conta de cliente:', error);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};

// POST /api/public/saloes/:slug/conta/exclusao  { senha }
// LGPD deletion request. Login stops working right away; the salão's
// recepção completes it from Clientes (which anonymizes the record).
export const solicitarExclusao = async (req: Request, res: Response) => {
  try {
    const { id, salaoId } = req.contaCliente!;
    const {
      rows: [conta],
    } = await queryWithTenant(salaoId, `SELECT senha_hash FROM contas_clientes WHERE id = $1`, [id]);
    const senha = typeof req.body?.senha === 'string' ? req.body.senha : '';
    if (!(await bcrypt.compare(senha, conta.senha_hash))) {
      return res.status(400).json({ error: 'Senha incorreta.' });
    }
    await queryWithTenant(salaoId, `UPDATE contas_clientes SET exclusao_solicitada_em = now() WHERE id = $1`, [id]);
    res.status(204).end();
  } catch (error) {
    console.error('[ERROR] Falha ao solicitar exclusão de conta:', error);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};

// ---------- Agendar online ----------
// Anyone can browse serviços and free times; booking one needs the
// client's account (autenticarCliente), whose cliente record the
// agendamento goes to. Same
// availability as the WhatsApp bot (agendamento/autoatendimento.ts); the
// agendamento lands in the Agenda with origem = 'online'.

// How far ahead a client can book: the Agenda shows up to 3 months (today
// through the day before the same date 3 months on). "Agendar" lists the
// first AGENDAR_DIAS of it and expands into the Agenda for the rest.
const JANELA_MESES = 3;
const AGENDAR_DIAS = 7;
// Upcoming online bookings one account may hold at a salão, so it can't
// be used to fill the Agenda.
const MAX_AGENDAMENTOS_POR_CONTA = 3;

const DATA_RE = /^\d{4}-\d{2}-\d{2}$/;
const HORA_RE = /^\d{2}:\d{2}$/;

const diasDaJanela = (agora: Date) => {
  const fim = new Date(agora.getFullYear(), agora.getMonth() + JANELA_MESES, agora.getDate());
  const dias: string[] = [];
  for (let d = new Date(agora.getFullYear(), agora.getMonth(), agora.getDate()); d < fim; d.setDate(d.getDate() + 1)) {
    dias.push(paraData(d));
  }
  return dias;
};

// ?de=&ate= (YYYY-MM-DD, both optional) narrowed to the window. null = malformed.
const diasPedidos = (req: Request, agora: Date) => {
  const { de, ate } = req.query;
  if ((de !== undefined && (typeof de !== 'string' || !DATA_RE.test(de))) ||
      (ate !== undefined && (typeof ate !== 'string' || !DATA_RE.test(ate)))) {
    return null;
  }
  const janela = diasDaJanela(agora);
  return janela.filter((d) => (de === undefined || d >= de) && (ate === undefined || d <= ate));
};

// GET /api/public/saloes/:slug/agendamento
// Bookable serviços, each with the profissionais who perform it, and those
// profissionais' public profiles (instagram, bio).
export const getOpcoesAgendamento = async (req: Request, res: Response) => {
  try {
    const salao = await salaoDoSlug(req);
    if (!salao) return naoEncontrada(res);

    const ocultarPrecos = salao.exibicao_precos === 'ocultar';
    const servicos = await servicosAgendaveis(salao.id);
    const comProfissionais = await Promise.all(
      servicos.map(async (s) => ({
        id: s.id,
        nome: s.nome_mostra,
        categoria: s.categoria,
        duracaoMinutos: s.duracao_minutos,
        valor: ocultarPrecos || s.sob_consulta ? null : Number(s.valor),
        sobConsulta: s.sob_consulta,
        // valor is a starting price: clients see "a partir de R$ X".
        aPartirDe: s.a_partir_de,
        // Each profissional's own time for it (duracaoMinutos above is the
        // serviço's default, shown before one is picked).
        profissionais: (await profissionaisDoServico(salao.id, s.id)).map((p) => ({
          id: p.id,
          nome: p.nome,
          duracaoMinutos: p.duracao_minutos,
        })),
      }))
    );
    // Their public profile (Profissionais section and their own page): only
    // what they chose to show — never contact details or anything internal.
    const ids = [...new Set(comProfissionais.flatMap((s) => s.profissionais.map((p) => p.id)))];
    const { rows: perfis } = await queryWithTenant(
      salao.id,
      `SELECT id, instagram, bio FROM profissionais WHERE id = ANY($1::int[])`,
      [ids]
    );
    res.json({
      servicos: comProfissionais,
      profissionais: perfis.map((p) => ({ id: p.id, instagram: p.instagram, bio: p.bio })),
    });
  } catch (error) {
    console.error('[ERROR] Falha ao listar opções de agendamento online:', error);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};

// GET /api/public/saloes/:slug/agendamento/horarios?servicoId=&profissionalId=
// Free start times over the next AGENDAR_DIAS days, for "Agendar" (days
// with none are left out; further out is the Agenda). No profissionalId =
// sem preferência. Which profissional takes a time is decided when it's
// booked, not revealed here.
export const getHorariosAgendamento = async (req: Request, res: Response) => {
  try {
    const salao = await salaoDoSlug(req);
    if (!salao) return naoEncontrada(res);

    const servicoId = Number(req.query.servicoId);
    const profissionalId = req.query.profissionalId ? Number(req.query.profissionalId) : null;
    if (!Number.isInteger(servicoId) || (profissionalId !== null && !Number.isInteger(profissionalId))) {
      return res.status(400).json({ error: 'Serviço inválido.' });
    }

    const agora = new Date();
    const dias: Array<{ data: string; horarios: string[] }> = [];
    for (const data of diasDaJanela(agora).slice(0, AGENDAR_DIAS)) {
      const livres = await horariosLivres(salao.id, servicoId, profissionalId, data, agora);
      if (livres.length > 0) dias.push({ data, horarios: livres.map((l) => l.hora) });
    }
    res.json({ dias });
  } catch (error) {
    console.error('[ERROR] Falha ao calcular horários do agendamento online:', error);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};

// GET /api/public/saloes/:slug/agenda?de=&ate=
// The Agenda: every bookable profissional's predicted expediente and free
// stretches per day, over the whole 3-month window by default. Only times
// and names — never who a time is booked for.
export const getAgendaPublica = async (req: Request, res: Response) => {
  try {
    const salao = await salaoDoSlug(req);
    if (!salao) return naoEncontrada(res);

    const agora = new Date();
    const datas = diasPedidos(req, agora);
    if (!datas) return res.status(400).json({ error: 'Período inválido.' });
    const janela = diasDaJanela(agora);
    res.json({
      de: janela[0],
      ate: janela[janela.length - 1],
      ...(await agendaDoPeriodo(salao.id, datas, agora)),
    });
  } catch (error) {
    console.error('[ERROR] Falha ao montar a agenda pública:', error);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};

// POST /api/public/saloes/:slug/agendamentos  (client account required)
// { servicoId, profissionalId (null = sem preferência), data, hora }
export const criarAgendamentoOnline = async (req: Request, res: Response) => {
  try {
    const { clienteId, salaoId } = req.contaCliente!;
    const salao = { id: salaoId };

    const { servicoId, profissionalId = null, data, hora } = req.body ?? {};
    if (
      !Number.isInteger(servicoId) ||
      (profissionalId !== null && !Number.isInteger(profissionalId)) ||
      typeof data !== 'string' ||
      !DATA_RE.test(data) ||
      typeof hora !== 'string' ||
      !HORA_RE.test(hora)
    ) {
      return res.status(400).json({ error: 'Escolha serviço, dia e horário.' });
    }

    const agora = new Date();
    const indisponivel = () =>
      res.status(409).json({ error: 'Esse horário não está mais disponível. Escolha outro, por favor.' });
    // Only times the page itself would offer: inside the window, free, with
    // a profissional who performs the serviço.
    if (!diasDaJanela(agora).includes(data)) return indisponivel();
    const escolhido = (await horariosLivres(salao.id, servicoId, profissionalId, data, agora)).find(
      (l) => l.hora === hora
    );
    if (!escolhido) return indisponivel();

    const {
      rows: [{ total }],
    } = await queryWithTenant(
      salao.id,
      `SELECT COUNT(*)::int AS total FROM agendamentos
       WHERE cliente_id = $1 AND origem = 'online' AND status = 'confirmado' AND inicio > $2`,
      [clienteId, agora]
    );
    if (total >= MAX_AGENDAMENTOS_POR_CONTA) {
      return res.status(429).json({
        error: 'Você já tem vários horários marcados por aqui. Para agendar mais, fale com o salão.',
      });
    }

    const criado = await criarAgendamento(
      salao.id, clienteId, servicoId, escolhido.profissionalId, data, hora, 'online'
    );
    if (!criado.ok) return indisponivel();

    const servico = (await servicosAgendaveis(salao.id)).find((s) => s.id === servicoId);
    const profissional = (await profissionaisDoServico(salao.id, servicoId)).find(
      (p) => p.id === escolhido.profissionalId
    );
    const {
      rows: [cliente],
    } = await queryWithTenant(salao.id, `SELECT nome FROM clientes WHERE id = $1`, [clienteId]);
    res.status(201).json({
      servico: servico?.nome_mostra ?? null,
      profissional: profissional?.nome ?? null,
      data,
      hora,
      nome: cliente.nome,
    });
  } catch (error) {
    console.error('[ERROR] Falha ao criar agendamento online:', error);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};
