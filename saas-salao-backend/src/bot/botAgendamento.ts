import { pool, queryWithTenant, withTenantTransaction } from '../config/db';
import {
  OpcaoHorario,
  criarAgendamento as criarAgendamentoCliente,
  deData,
  encontrarOuCriarCliente,
  horariosLivres as horariosLivresCliente,
  paraData,
  profissionaisDoServico,
  servicosAgendaveis,
} from '../agendamento/autoatendimento';
import {
  EMAIL_RE,
  POLITICA_PRIVACIDADE_VERSAO,
  cpfValido,
  linkAvisoPrivacidade,
  mensagemDeConflito,
  somenteDigitos,
} from '../contas/contaCliente';

// The WhatsApp booking bot's dialog. Deliberately a numbered-menu state
// machine (no AI): every answer maps to a choice it offered, so it can't
// invent a serviço, price or horário. Bookings go through the same slot
// calculation the Agenda uses (calcularSlots: the profissional's hours, else
// the salão's, minus existing agendamentos) and are saved with origem = 'bot'.
//
// Anything it can't handle becomes a transbordo (req. §6): the conversa
// goes to status 'aguardando_humano', shows up in Atendimentos, and the bot
// stays silent for that cliente until the recepção hands it back.
//
// No account is needed to book here, but the bot asks for the same data an
// account requires before the first booking: LGPD consent, nome completo,
// e-mail and CPF (the phone is WhatsApp's own), saved on the cliente.

const DIAS_OFERECIDOS = 6;
const JANELA_BUSCA_DIAS = 14;
const MAX_HORARIOS_LISTADOS = 12;
const MAX_ERROS = 3;
// A dialog left idle this long restarts from the menu on the next message.
const EXPIRACAO_MS = 2 * 60 * 60_000;

type Etapa =
  | 'menu'
  | 'cadastro_consentimento'
  | 'cadastro_nome'
  | 'cadastro_email'
  | 'cadastro_cpf'
  | 'servico'
  | 'profissional'
  | 'dia'
  | 'horario'
  | 'confirmar';

interface Estado {
  etapa?: Etapa;
  erros?: number;
  // Last question asked, re-sent after an answer the bot didn't understand.
  pergunta?: string;
  servicoId?: number;
  // null = "sem preferência": any capable profissional.
  profissionalId?: number | null;
  data?: string; // YYYY-MM-DD
  hora?: string; // HH:MM
  opcoes?: Array<number | string | OpcaoHorario>;
  // Typed so far during the first-booking cadastro.
  cadastroNome?: string;
  cadastroEmail?: string;
}

interface Transbordo {
  natureza: 'reclamacao' | 'impasse' | 'outros';
  gravidade: 'critico' | 'medio' | 'baixo';
  motivo: string;
}

interface Passo {
  respostas: string[];
  estado: Estado;
  transbordo?: Transbordo;
}

interface Contexto {
  salaoId: number;
  salaoNome: string;
  salaoSlug: string;
  exibicaoPrecos: string;
  clienteId: number;
  clienteNome: string;
  // Nome, e-mail, CPF and consent already on file (or a client account).
  dadosCompletos: boolean;
  agora: Date;
}

export interface EntradaBot {
  telefone: string; // digits, as WhatsApp sends it (e.g. 5511912345678)
  nome: string | null;
  texto: string | null;
  waMessageId?: string | null;
  agora?: Date;
}

export interface ResultadoBot {
  respostas: string[];
  conversaId: number;
  clienteId: number;
  duplicada: boolean;
}

// ---------- text helpers ----------

const normalizar = (t: string) =>
  t
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .trim();

const primeiroNome = (nome: string) => nome.trim().split(/\s+/)[0];

const DIAS_SEMANA = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];

const formatarDia = (data: string, agora: Date) => {
  const d = deData(data);
  const base = `${DIAS_SEMANA[d.getDay()]}, ${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}`;
  const hoje = paraData(agora);
  const amanha = paraData(new Date(agora.getFullYear(), agora.getMonth(), agora.getDate() + 1));
  if (data === hoje) return `hoje (${base})`;
  if (data === amanha) return `amanhã (${base})`;
  return base;
};

const formatarValor = (valor: number) =>
  `R$ ${Number(valor).toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))/g, '.')}`;

const lista = (itens: string[]) => itens.map((item, i) => `${i + 1}. ${item}`).join('\n');

// "3", "3.", "opção 3" → 3; anything else → null.
const numeroEscolhido = (texto: string) => {
  const m = normalizar(texto).match(/^(?:opcao\s*)?(\d{1,2})\.?$/);
  return m ? Number(m[1]) : null;
};

// "15:30", "15h30", "15h", "15" → "15:30"/"15:00"; null if not a time.
const horaDigitada = (texto: string) => {
  const m = normalizar(texto).match(/^(?:as\s*)?(\d{1,2})(?:\s*[:h]\s*(\d{2})?)?\s*h?$/);
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2] ?? 0);
  if (h > 23 || min > 59) return null;
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
};

// ---------- data access ----------

const horariosLivres = (ctx: Contexto, servicoId: number, profissionalId: number | null, data: string) =>
  horariosLivresCliente(ctx.salaoId, servicoId, profissionalId, data, ctx.agora);

const criarAgendamento = (ctx: Contexto, servicoId: number, profissionalId: number, data: string, hora: string) =>
  criarAgendamentoCliente(ctx.salaoId, ctx.clienteId, servicoId, profissionalId, data, hora, 'bot');

const nomeServico = async (salaoId: number, servicoId: number) =>
  (await queryWithTenant(salaoId, `SELECT nome_mostra FROM servicos WHERE id = $1`, [servicoId])).rows[0]?.nome_mostra as string;

const nomeProfissional = async (salaoId: number, profissionalId: number) =>
  (
    await queryWithTenant(
      salaoId,
      `SELECT u.nome FROM profissionais p JOIN usuarios u ON u.id = p.usuario_id WHERE p.id = $1`,
      [profissionalId]
    )
  ).rows[0]?.nome as string;

// Long days are sampled evenly (preferring round :00/:30 times) so the list
// stays readable; any other free time can still be typed.
const amostrar = (livres: OpcaoHorario[], max: number) => {
  if (livres.length <= max) return livres;
  const redondos = livres.filter((o) => o.hora.endsWith(':00') || o.hora.endsWith(':30'));
  const base = redondos.length >= max ? redondos : livres;
  if (base.length <= max) return base;
  return Array.from({ length: max }, (_, i) => base[Math.round((i * (base.length - 1)) / (max - 1))]);
};

// ---------- dialog ----------

const perguntar = (estado: Estado, respostas: string[]): Passo => ({
  respostas,
  estado: { ...estado, erros: 0, pergunta: respostas[respostas.length - 1] },
});

const transbordar = (ctx: Contexto, transbordo: Transbordo, prefixo?: string): Passo => ({
  respostas: [
    `${prefixo ? `${prefixo} ` : ''}Vou chamar alguém da equipe do ${ctx.salaoNome} para falar com você. ` +
      'Assim que possível, uma pessoa responde por aqui. 💬',
  ],
  estado: {},
  transbordo,
});

const MENU = 'Como posso ajudar? Responda com o número:\n1. Agendar um horário\n2. Ver meus agendamentos\n3. Falar com a equipe';

const menu = (ctx: Contexto, saudacao: boolean): Passo =>
  perguntar({ etapa: 'menu' }, [
    saudacao
      ? `Olá, ${primeiroNome(ctx.clienteNome)}! 👋 Aqui é o assistente virtual do ${ctx.salaoNome}.\n\n${MENU}`
      : MENU,
  ]);

const perguntarServico = async (ctx: Contexto): Promise<Passo> => {
  const servicos = await servicosAgendaveis(ctx.salaoId);
  if (servicos.length === 0) {
    return transbordar(ctx, { natureza: 'impasse', gravidade: 'medio', motivo: 'sem_servicos_disponiveis' });
  }
  const preco = ({ valor, sob_consulta, a_partir_de }: { valor: string; sob_consulta: boolean; a_partir_de: boolean }) =>
    ctx.exibicaoPrecos === 'ocultar'
      ? ''
      : sob_consulta
        ? ' · sob consulta'
        : ` · ${ctx.exibicaoPrecos === 'a_partir_de' || a_partir_de ? 'a partir de ' : ''}${formatarValor(Number(valor))}`;
  return perguntar({ etapa: 'servico', opcoes: servicos.map((s) => s.id) }, [
    `Qual serviço você quer agendar?\n\n${lista(servicos.map((s) => `${s.nome_mostra} (${s.duracao_minutos} min${preco(s)})`))}`,
  ]);
};

const perguntarProfissional = async (ctx: Contexto, servicoId: number): Promise<Passo> => {
  const profissionais = await profissionaisDoServico(ctx.salaoId, servicoId);
  if (profissionais.length === 1) {
    return perguntarDia(ctx, servicoId, profissionais[0].id);
  }
  return perguntar({ etapa: 'profissional', servicoId, opcoes: profissionais.map((p) => p.id) }, [
    `Tem preferência de profissional?\n\n${lista([...profissionais.map((p) => p.nome), 'Sem preferência'])}`,
  ]);
};

const perguntarDia = async (
  ctx: Contexto,
  servicoId: number,
  profissionalId: number | null,
  prefixo?: string
): Promise<Passo> => {
  const dias: string[] = [];
  for (let i = 0; i < JANELA_BUSCA_DIAS && dias.length < DIAS_OFERECIDOS; i++) {
    const data = paraData(new Date(ctx.agora.getFullYear(), ctx.agora.getMonth(), ctx.agora.getDate() + i));
    if ((await horariosLivres(ctx, servicoId, profissionalId, data)).length > 0) dias.push(data);
  }
  if (dias.length === 0) {
    return transbordar(
      ctx,
      { natureza: 'impasse', gravidade: 'medio', motivo: 'sem_horario_disponivel' },
      'Não encontrei horários livres nas próximas duas semanas. 😕'
    );
  }
  return perguntar({ etapa: 'dia', servicoId, profissionalId, opcoes: dias }, [
    `${prefixo ? `${prefixo}\n\n` : ''}Para qual dia?\n\n${lista(dias.map((d) => formatarDia(d, ctx.agora)))}`,
  ]);
};

const perguntarHorario = async (
  ctx: Contexto,
  servicoId: number,
  profissionalId: number | null,
  data: string,
  prefixo?: string
): Promise<Passo> => {
  const livres = await horariosLivres(ctx, servicoId, profissionalId, data);
  if (livres.length === 0) {
    return perguntarDia(ctx, servicoId, profissionalId, `${prefixo ? `${prefixo} ` : ''}Esse dia não tem mais horários livres.`);
  }
  const opcoes = amostrar(livres, MAX_HORARIOS_LISTADOS);
  const outros = opcoes.length < livres.length ? '\n\nOu digite outro horário (ex: 15:30).' : '';
  return perguntar({ etapa: 'horario', servicoId, profissionalId, data, opcoes }, [
    `${prefixo ? `${prefixo}\n\n` : ''}Horários livres ${formatarDia(data, ctx.agora)}:\n\n${lista(opcoes.map((o) => o.hora))}${outros}`,
  ]);
};

const perguntarConfirmacao = async (ctx: Contexto, servicoId: number, profissionalId: number, data: string, hora: string) =>
  perguntar({ etapa: 'confirmar', servicoId, profissionalId, data, hora }, [
    `Confirma o agendamento?\n\n` +
      `✂️ ${await nomeServico(ctx.salaoId, servicoId)}\n` +
      `👤 com ${await nomeProfissional(ctx.salaoId, profissionalId)}\n` +
      `📅 ${formatarDia(data, ctx.agora)} às ${hora}\n\n` +
      '1. Sim, confirmar\n2. Não, escolher outro horário',
  ]);

// ---------- first-booking cadastro ----------

const pedirConsentimento = (ctx: Contexto): Passo =>
  perguntar({ etapa: 'cadastro_consentimento' }, [
    `Antes do primeiro agendamento, preciso de alguns dados seus: nome completo, e-mail e CPF (seu telefone já vem do WhatsApp). ` +
      `O ${ctx.salaoNome} usa esses dados só para gerenciar seus agendamentos, conforme a LGPD.\n\n` +
      `Aviso de privacidade: ${linkAvisoPrivacidade(ctx.salaoSlug)}\n\n` +
      'Você concorda?\n1. Sim, concordo\n2. Não',
  ]);

const salvarCadastro = async (ctx: Contexto, nome: string, email: string, cpf: string): Promise<Passo> => {
  try {
    await withTenantTransaction(ctx.salaoId, async (client) => {
      await client.query(
        `UPDATE clientes SET nome = $1, email = $2, cpf = $3, consentimento_em = now(), consentimento_versao = $4
         WHERE id = $5`,
        [nome, email, cpf, POLITICA_PRIVACIDADE_VERSAO, ctx.clienteId]
      );
      // An account logs in with the cliente's e-mail: keep them equal.
      await client.query(`UPDATE contas_clientes SET email = $1 WHERE cliente_id = $2`, [email, ctx.clienteId]);
    });
  } catch (error) {
    if (!mensagemDeConflito(error)) throw error;
    // The CPF or e-mail is already on another cliente of this salão: the
    // recepção sorts out which record is right.
    return transbordar(
      ctx,
      { natureza: 'impasse', gravidade: 'medio', motivo: 'dados_em_outro_cadastro' },
      'Esses dados já estão em outro cadastro do salão.'
    );
  }
  const passo = await perguntarServico({ ...ctx, clienteNome: nome, dadosCompletos: true });
  return { ...passo, respostas: [`Obrigado, ${primeiroNome(nome)}! Seus dados estão salvos. ✅`, ...passo.respostas] };
};

const meusAgendamentos = async (ctx: Contexto): Promise<Passo> => {
  const result = await queryWithTenant(
    ctx.salaoId,
    `SELECT a.inicio, s.nome_mostra AS servico, u.nome AS profissional
     FROM agendamentos a
     JOIN servicos s ON s.id = a.servico_id
     JOIN profissionais p ON p.id = a.profissional_id
     JOIN usuarios u ON u.id = p.usuario_id
     WHERE a.cliente_id = $1 AND a.status = 'confirmado' AND a.inicio >= $2
     ORDER BY a.inicio LIMIT 5`,
    [ctx.clienteId, ctx.agora]
  );
  if (result.rows.length === 0) {
    return perguntar({ etapa: 'menu' }, ['Você não tem agendamentos marcados no momento.', MENU]);
  }
  const itens = result.rows.map((r) => {
    const inicio = new Date(r.inicio);
    const hora = `${String(inicio.getHours()).padStart(2, '0')}:${String(inicio.getMinutes()).padStart(2, '0')}`;
    return `• ${r.servico} com ${r.profissional}, ${formatarDia(paraData(inicio), ctx.agora)} às ${hora}`;
  });
  return perguntar({ etapa: 'menu' }, [
    `Seus próximos agendamentos:\n\n${itens.join('\n')}\n\nPara remarcar ou cancelar, responda 3 para falar com a equipe.`,
    MENU,
  ]);
};

const naoEntendi = (ctx: Contexto, estado: Estado): Passo => {
  const erros = (estado.erros ?? 0) + 1;
  if (erros >= MAX_ERROS) {
    return transbordar(ctx, { natureza: 'impasse', gravidade: 'medio', motivo: 'impasse_nas_alternativas' });
  }
  return {
    respostas: [`Não entendi. 🤔 Responda com o número de uma das opções.${estado.pergunta ? `\n\n${estado.pergunta}` : ''}`],
    estado: { ...estado, erros },
  };
};

// Picks an option by its number, or by (part of) its name when that's
// unambiguous ("escova" for "Escova modelada").
const escolher = <T>(texto: string, opcoes: T[], nomes: string[]): T | null => {
  const n = numeroEscolhido(texto);
  if (n !== null) return n >= 1 && n <= opcoes.length ? opcoes[n - 1] : null;
  const alvo = normalizar(texto);
  if (alvo.length < 3) return null;
  const achados = opcoes.filter((_, i) => normalizar(nomes[i]).includes(alvo));
  return achados.length === 1 ? achados[0] : null;
};

const responder = async (ctx: Contexto, estado: Estado, textoOriginal: string | null): Promise<Passo> => {
  if (textoOriginal === null || !textoOriginal.trim()) {
    return {
      respostas: ['Por enquanto eu só consigo ler mensagens de texto. 🙂 Pode me escrever?'],
      estado,
    };
  }
  const texto = normalizar(textoOriginal);

  if (/(reclama|insatisfeit|pessim|horrivel|absurdo|decepcion)/.test(texto)) {
    return transbordar(
      ctx,
      { natureza: 'reclamacao', gravidade: 'critico', motivo: 'reclamacao_cliente' },
      'Sinto muito por isso. 😔'
    );
  }
  if (/\b(atendente|humano|humana|pessoa|recepcao|recepcionista)\b/.test(texto)) {
    return transbordar(ctx, { natureza: 'outros', gravidade: 'medio', motivo: 'pedido_atendente_humano' }, 'Claro!');
  }
  if (!estado.etapa || /^(oi|ola|opa|bom dia|boa tarde|boa noite|menu|inicio|voltar|cancelar|sair)\b/.test(texto)) {
    return menu(ctx, true);
  }

  switch (estado.etapa) {
    case 'menu': {
      const n = numeroEscolhido(texto);
      if (n === 1 || /(agend|marcar|horario)/.test(texto)) {
        return ctx.dadosCompletos ? perguntarServico(ctx) : pedirConsentimento(ctx);
      }
      if (n === 2 || /\b(meus|minhas?|ver)\b/.test(texto)) return meusAgendamentos(ctx);
      if (n === 3 || /(equipe|falar)/.test(texto)) {
        return transbordar(ctx, { natureza: 'outros', gravidade: 'medio', motivo: 'pedido_atendente_humano' }, 'Claro!');
      }
      if (/^(obrigad|valeu|ok|blz|beleza|show|perfeito)/.test(texto)) {
        return { respostas: ['Imagina! Se precisar de algo, é só chamar. 💜'], estado };
      }
      return naoEntendi(ctx, estado);
    }

    case 'cadastro_consentimento': {
      if (/^(1|sim|s|concordo|aceito|ok)\b/.test(texto)) {
        return perguntar({ etapa: 'cadastro_nome' }, ['Qual é o seu nome completo?']);
      }
      if (/^(2|nao|n)\b/.test(texto)) {
        return perguntar({ etapa: 'menu' }, [
          'Tudo bem. Sem esses dados não consigo agendar por aqui, mas a equipe pode ajudar: responda 3.',
          MENU,
        ]);
      }
      return naoEntendi(ctx, estado);
    }

    case 'cadastro_nome': {
      const nome = textoOriginal.trim().replace(/\s+/g, ' ');
      if (nome.length < 2 || nome.length > 100 || !/\p{L}/u.test(nome)) {
        return { respostas: ['Não consegui entender. Qual é o seu nome completo?'], estado };
      }
      return perguntar({ etapa: 'cadastro_email', cadastroNome: nome }, ['Qual é o seu e-mail?']);
    }

    case 'cadastro_email': {
      const email = textoOriginal.trim().toLowerCase();
      if (!EMAIL_RE.test(email) || email.length > 200) {
        return { respostas: ['Esse e-mail não parece válido. Pode digitar de novo? (ex: nome@email.com)'], estado };
      }
      return perguntar({ ...estado, etapa: 'cadastro_cpf', cadastroEmail: email }, ['E o seu CPF? (só os números)']);
    }

    case 'cadastro_cpf': {
      const cpf = somenteDigitos(textoOriginal);
      if (!cpfValido(cpf)) {
        return { respostas: ['Esse CPF não parece válido. Pode conferir e digitar de novo?'], estado };
      }
      return salvarCadastro(ctx, estado.cadastroNome!, estado.cadastroEmail!, cpf);
    }

    case 'servico': {
      // Re-read so a serviço deactivated mid-dialog can't be booked.
      const servicos = await servicosAgendaveis(ctx.salaoId);
      const ofertados = (estado.opcoes as number[]).map((id) => servicos.find((s) => s.id === id) ?? null);
      const escolhido = escolher(textoOriginal, ofertados, ofertados.map((s) => s?.nome_mostra ?? ''));
      if (!escolhido) return naoEntendi(ctx, estado);
      return perguntarProfissional(ctx, escolhido.id);
    }

    case 'profissional': {
      const profissionais = await profissionaisDoServico(ctx.salaoId, estado.servicoId!);
      // 0 = the trailing "Sem preferência" option.
      const opcoes = [...(estado.opcoes as number[]), 0];
      const nomes = opcoes.map((id) => (id === 0 ? 'sem preferencia' : profissionais.find((p) => p.id === id)?.nome ?? ''));
      const escolhido = /(tanto faz|qualquer|sem prefer)/.test(texto) ? 0 : escolher(textoOriginal, opcoes, nomes);
      if (escolhido === null) return naoEntendi(ctx, estado);
      return perguntarDia(ctx, estado.servicoId!, escolhido === 0 ? null : escolhido);
    }

    case 'dia': {
      const data = escolher(textoOriginal, estado.opcoes as string[], (estado.opcoes as string[]).map((d) => formatarDia(d, ctx.agora)));
      if (data === null) return naoEntendi(ctx, estado);
      return perguntarHorario(ctx, estado.servicoId!, estado.profissionalId ?? null, data);
    }

    case 'horario': {
      const opcoes = estado.opcoes as OpcaoHorario[];
      const n = numeroEscolhido(textoOriginal);
      let escolhido: OpcaoHorario | null = null;
      if (n !== null && n >= 1 && n <= opcoes.length) {
        escolhido = opcoes[n - 1];
      } else {
        const hora = horaDigitada(textoOriginal);
        if (hora === null) return naoEntendi(ctx, estado);
        const livres = await horariosLivres(ctx, estado.servicoId!, estado.profissionalId ?? null, estado.data!);
        escolhido = livres.find((o) => o.hora === hora) ?? null;
        if (!escolhido) {
          return perguntarHorario(
            ctx, estado.servicoId!, estado.profissionalId ?? null, estado.data!, `${hora} não está livre nesse dia.`
          );
        }
      }
      return perguntarConfirmacao(ctx, estado.servicoId!, escolhido.profissionalId, estado.data!, escolhido.hora);
    }

    case 'confirmar': {
      if (/^(1|sim|s|confirm\w*|isso|pode)\b/.test(texto)) {
        const criado = await criarAgendamento(ctx, estado.servicoId!, estado.profissionalId!, estado.data!, estado.hora!);
        if (!criado.ok) {
          return perguntarHorario(
            ctx, estado.servicoId!, null, estado.data!, 'Poxa, esse horário acabou de ser ocupado. 😕'
          );
        }
        return {
          respostas: [
            `Prontinho, ${primeiroNome(ctx.clienteNome)}! ✅ Seu horário está confirmado:\n\n` +
              `${await nomeServico(ctx.salaoId, estado.servicoId!)} com ${await nomeProfissional(ctx.salaoId, estado.profissionalId!)}\n` +
              `${formatarDia(estado.data!, ctx.agora)} às ${estado.hora}\n\n` +
              'Se precisar remarcar ou cancelar, é só mandar uma mensagem por aqui.',
          ],
          estado: { etapa: 'menu' },
        };
      }
      if (/^(2|nao|n)\b/.test(texto)) {
        return perguntarDia(ctx, estado.servicoId!, null);
      }
      return naoEntendi(ctx, estado);
    }
  }
};

// ---------- entry point ----------

// Handles one inbound message end to end: finds/creates the cliente and
// their open conversa, stores the message, runs the dialog, stores the
// bot's replies and returns them for the caller to send. botAtivo = false
// (the gestor switched automatic replies off) sends every new message
// straight to the Atendimentos queue instead.
export const processarMensagem = async (
  salaoId: number,
  entrada: EntradaBot,
  { botAtivo }: { botAtivo: boolean }
): Promise<ResultadoBot> => {
  const agora = entrada.agora ?? new Date();
  const {
    rows: [salao],
  } = await pool.query(`SELECT nome, slug, exibicao_precos FROM saloes WHERE id = $1`, [salaoId]);
  if (!salao) throw new Error(`Salão ${salaoId} não encontrado.`);

  const cliente = await encontrarOuCriarCliente(salaoId, entrada.telefone, entrada.nome);

  let conversa = (
    await queryWithTenant(
      salaoId,
      `SELECT id, status, bot_estado, ultima_mensagem_em FROM conversas
       WHERE cliente_id = $1 AND status != 'resolvido'
       ORDER BY criado_em DESC LIMIT 1`,
      [cliente.id]
    )
  ).rows[0];
  if (!conversa) {
    conversa = (
      await queryWithTenant(
        salaoId,
        `INSERT INTO conversas (salao_id, cliente_id) VALUES ($1, $2)
         RETURNING id, status, bot_estado, ultima_mensagem_em`,
        [salaoId, cliente.id]
      )
    ).rows[0];
  }

  const inserida = await queryWithTenant(
    salaoId,
    `INSERT INTO mensagens (salao_id, conversa_id, remetente, texto, wa_message_id)
     VALUES ($1, $2, 'cliente', $3, $4)
     ON CONFLICT (salao_id, wa_message_id) WHERE wa_message_id IS NOT NULL DO NOTHING
     RETURNING id`,
    [salaoId, conversa.id, entrada.texto ?? '[mensagem sem texto]', entrada.waMessageId ?? null]
  );
  const base = { conversaId: conversa.id as number, clienteId: cliente.id };
  if (inserida.rows.length === 0) {
    return { ...base, respostas: [], duplicada: true };
  }

  // Bot paused for this cliente (req. §6). ultima_mensagem_em is left
  // alone: in the queue it's the start of the wait, which the SLA timer
  // counts from.
  if (conversa.status === 'aguardando_humano') {
    return { ...base, respostas: [], duplicada: false };
  }

  if (!botAtivo) {
    await queryWithTenant(
      salaoId,
      `UPDATE conversas SET status = 'aguardando_humano', natureza = 'outros', gravidade = 'baixo',
         motivo = 'bot_desligado', bot_estado = '{}', ultima_mensagem_em = now()
       WHERE id = $1`,
      [conversa.id]
    );
    return { ...base, respostas: [], duplicada: false };
  }

  const expirada = agora.getTime() - new Date(conversa.ultima_mensagem_em).getTime() > EXPIRACAO_MS;
  const estado: Estado = expirada ? {} : conversa.bot_estado ?? {};

  const {
    rows: [dados],
  } = await queryWithTenant(
    salaoId,
    `SELECT c.email, c.cpf, c.consentimento_em, cc.id AS conta_id
     FROM clientes c LEFT JOIN contas_clientes cc ON cc.cliente_id = c.id
     WHERE c.id = $1`,
    [cliente.id]
  );
  const ctx: Contexto = {
    salaoId,
    salaoNome: salao.nome,
    salaoSlug: salao.slug,
    exibicaoPrecos: salao.exibicao_precos,
    clienteId: cliente.id,
    clienteNome: cliente.nome,
    dadosCompletos: Boolean(dados.email && dados.cpf && (dados.consentimento_em || dados.conta_id)),
    agora,
  };
  const passo = await responder(ctx, estado, entrada.texto);

  await withTenantTransaction(salaoId, async (client) => {
    for (const texto of passo.respostas) {
      await client.query(
        `INSERT INTO mensagens (salao_id, conversa_id, remetente, texto) VALUES ($1, $2, 'bot', $3)`,
        [salaoId, conversa.id, texto]
      );
    }
    if (passo.transbordo) {
      await client.query(
        `UPDATE conversas SET status = 'aguardando_humano', natureza = $2, gravidade = $3, motivo = $4,
           assumido_por = NULL, bot_estado = '{}', ultima_mensagem_em = now()
         WHERE id = $1`,
        [conversa.id, passo.transbordo.natureza, passo.transbordo.gravidade, passo.transbordo.motivo]
      );
    } else {
      await client.query(`UPDATE conversas SET bot_estado = $2, ultima_mensagem_em = now() WHERE id = $1`, [
        conversa.id,
        JSON.stringify(passo.estado),
      ]);
    }
  });

  return { ...base, respostas: passo.respostas, duplicada: false };
};
