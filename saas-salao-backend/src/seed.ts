import bcrypt from 'bcrypt';
import { randomBytes } from 'crypto';
import dotenv from 'dotenv';
import { pool, queryWithTenant } from './config/db';
import { POLITICA_PRIVACIDADE_VERSAO } from './contas/contaCliente';

dotenv.config();

// Anchors "today" so the seeded agenda/dashboard data always looks
// current no matter which day this script is run.
const hoursFromNow = (h: number) => new Date(Date.now() + h * 60 * 60 * 1000);
const daysFromNow = (d: number, hour: number, minute: number) => {
  const date = new Date();
  date.setDate(date.getDate() + d);
  date.setHours(hour, minute, 0, 0);
  return date;
};

async function seed() {
  await pool.query('TRUNCATE saloes RESTART IDENTITY CASCADE;');

  // Senha dos logins de demonstração: SEED_SENHA quando definida, senão uma
  // aleatória, mostrada só no fim deste comando (nunca fica no repositório).
  const senha = process.env.SEED_SENHA || randomBytes(9).toString('base64url');
  const senhaHash = await bcrypt.hash(senha, 10);

  const { rows: [salao] } = await pool.query(
    `INSERT INTO saloes (nome) VALUES ($1) RETURNING id`,
    ['Salão Bella Vista']
  );
  const salaoId: number = salao.id;

  // A Black Friday promoção, so the página pública shows its corner alert.
  await pool.query(
    `UPDATE saloes SET promocao_ativa = true, promocao_titulo = $1, promocao_texto = $2,
       promocao_ate = (CURRENT_DATE + 14) WHERE id = $3`,
    [
      'Black Friday',
      'Até 30% off em escova, hidratação e esmaltação em gel. Agende online ou pelo WhatsApp e mencione a Black Friday no atendimento.',
      salaoId,
    ]
  );

  await queryWithTenant(
    salaoId,
    `INSERT INTO horarios_funcionamento (salao_id, dia_semana, aberto, abertura, fechamento)
     SELECT $1, dia, dia != 0, '09:00', '19:00' FROM generate_series(0, 6) AS dia`,
    [salaoId]
  );

  const criarUsuario = async (nome: string, email: string, papel: string) => {
    const { rows: [u] } = await pool.query(
      `INSERT INTO usuarios (salao_id, nome, email, senha_hash, papel) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [salaoId, nome, email, senhaHash, papel]
    );
    return u.id as number;
  };

  const gestorId = await criarUsuario('Fernanda Lima', 'gestora@salaobellavista.com', 'gestor');
  const recepcaoId = await criarUsuario('Juliana Alves', 'recepcao@salaobellavista.com', 'recepcao');
  const anaUsuarioId = await criarUsuario('Ana Ferreira', 'ana@salaobellavista.com', 'profissional');
  const beatrizUsuarioId = await criarUsuario('Beatriz Costa', 'beatriz@salaobellavista.com', 'profissional');
  const camilaUsuarioId = await criarUsuario('Camila Souza', 'camila@salaobellavista.com', 'profissional');

  const criarProfissional = async (usuarioId: number, cor: string, comissao: number) => {
    const { rows } = await queryWithTenant(
      salaoId,
      `INSERT INTO profissionais (salao_id, usuario_id, cor, comissao_percentual) VALUES ($1, $2, $3, $4) RETURNING id`,
      [salaoId, usuarioId, cor, comissao]
    );
    return rows[0].id as number;
  };

  // Cores dos 3 primeiros slots categóricos validados (dataviz skill,
  // references/palette.md) — passam all-pairs CVD, não os hex ad hoc
  // (rosa/azul/verde) do exemplo ilustrativo em requisitos.md §10.
  const anaId = await criarProfissional(anaUsuarioId, '#2a78d6', 40); // azul
  const beatrizId = await criarProfissional(beatrizUsuarioId, '#eb6834', 40); // laranja
  const camilaId = await criarProfissional(camilaUsuarioId, '#1baf7a', 45); // água

  // Public profiles on the página pública (Camila left without one).
  await queryWithTenant(
    salaoId,
    `UPDATE profissionais SET instagram = $2, bio = $3 WHERE id = $1`,
    [anaId, 'ana.ferreira.hair', 'Cabeleireira há 12 anos, especialista em cortes femininos e escovas que duram a semana toda.']
  );
  await queryWithTenant(
    salaoId,
    `UPDATE profissionais SET instagram = $2, bio = $3 WHERE id = $1`,
    [beatrizId, 'bia.nails', 'Nail designer. Esmaltação em gel, pedicure e unhas com acabamento impecável.']
  );

  // Horário fechado: Ana's lunch every terça (Agenda shows it as "Fechado").
  await queryWithTenant(
    salaoId,
    `INSERT INTO bloqueios_profissionais (salao_id, profissional_id, dia_semana, inicio, fim, motivo)
     VALUES ($1, $2, 2, '12:00', '14:00', 'Almoço')`,
    [salaoId, anaId]
  );

  const criarServico = async (
    nome: string,
    categoria: string,
    duracaoMinutos: number,
    valor: number,
    tempoRetornoDias: number
  ) => {
    const { rows } = await queryWithTenant(
      salaoId,
      `INSERT INTO servicos (salao_id, nome_mostra, nome_consulta, categoria, duracao_minutos, valor, tempo_retorno_dias) VALUES ($1, $2, $2, $3, $4, $5, $6) RETURNING id`,
      [salaoId, nome, categoria, duracaoMinutos, valor, tempoRetornoDias]
    );
    return rows[0].id as number;
  };

  const corteFemininoId = await criarServico('Corte Feminino', 'CABELO', 60, 80, 30);
  const escovaId = await criarServico('Escova', 'CABELO', 45, 50, 15);
  const corteMasculinoId = await criarServico('Corte Masculino', 'CABELO', 30, 45, 30);
  const esmaltacaoGelId = await criarServico('Esmaltação em Gel', 'UNHAS', 60, 70, 21);
  const pedicureId = await criarServico('Pedicure', 'UNHAS', 50, 60, 21);

  const vincularServico = async (servicoId: number, profissionalId: number) =>
    queryWithTenant(
      salaoId,
      `INSERT INTO servicos_profissionais (salao_id, servico_id, profissional_id) VALUES ($1, $2, $3)`,
      [salaoId, servicoId, profissionalId]
    );

  // Corte Masculino/Esmaltação/Pedicure each served by only one of the
  // three profissionais, so the "Mostrando apenas profissionais que
  // atendem este serviço (1 de 3)" filter in módulo 11 has something real to show.
  await vincularServico(corteFemininoId, anaId);
  await vincularServico(corteFemininoId, camilaId);
  await vincularServico(escovaId, anaId);
  await vincularServico(escovaId, camilaId);
  await vincularServico(corteMasculinoId, camilaId);
  await vincularServico(esmaltacaoGelId, beatrizId);
  await vincularServico(pedicureId, beatrizId);

  const criarCliente = async (
    nome: string,
    telefone: string,
    opts: { observacoes?: string; atencaoEspecial?: boolean } = {}
  ) => {
    const { rows } = await queryWithTenant(
      salaoId,
      `INSERT INTO clientes (salao_id, nome, telefone, observacoes, atencao_especial) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [salaoId, nome, telefone, opts.observacoes ?? null, opts.atencaoEspecial ?? false]
    );
    return rows[0].id as number;
  };

  const patriciaId = await criarCliente('Patrícia Souza', '11988887777');
  const tatianeId = await criarCliente('Tatiane Vargas', '11988886666');
  const robertoId = await criarCliente('Roberto Lima', '11988885555', {
    observacoes: 'Cliente costuma atrasar - requer atenção',
    atencaoEspecial: true,
  });
  const julianaMartinsId = await criarCliente('Juliana Martins', '11988884444');
  const fernandoId = await criarCliente('Fernando Alves', '11988883333');
  const carlaId = await criarCliente('Carla Mendes', '11988882222');
  const rafaelId = await criarCliente('Rafael Santos', '11988881111');
  const marcosId = await criarCliente('Marcos Pereira', '11988880000');

  // One client account on the public page, to try "Minha conta" and
  // online booking (CPF is a made-up number with valid check digits).
  await queryWithTenant(salaoId, `UPDATE clientes SET email = $1, cpf = $2 WHERE id = $3`, [
    'patricia@exemplo.com',
    '52998224725',
    patriciaId,
  ]);
  await queryWithTenant(
    salaoId,
    `INSERT INTO contas_clientes (salao_id, cliente_id, email, senha_hash, consentimento_em, consentimento_versao)
     VALUES ($1, $2, $3, $4, now(), $5)`,
    [salaoId, patriciaId, 'patricia@exemplo.com', senhaHash, POLITICA_PRIVACIDADE_VERSAO]
  );

  const criarAgendamento = async (
    clienteId: number,
    servicoId: number,
    profissionalId: number,
    valor: number,
    inicio: Date,
    duracaoMinutos: number,
    status: string,
    origem: string = 'recepcao'
  ) => {
    const fim = new Date(inicio.getTime() + duracaoMinutos * 60 * 1000);
    const { rows } = await queryWithTenant(
      salaoId,
      `INSERT INTO agendamentos (salao_id, cliente_id, servico_id, profissional_id, inicio, fim, valor, status, origem)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
      [salaoId, clienteId, servicoId, profissionalId, inicio, fim, valor, status, origem]
    );
    return rows[0].id as number;
  };

  // Today's agenda. Juliana's service is done but her comanda is still
  // aberta (fechamento pendente), so the agendamento stays confirmado until
  // the comanda is closed, which is what flips it to concluido.
  const agJulianaMartins = await criarAgendamento(
    julianaMartinsId, corteFemininoId, camilaId, 80, daysFromNow(0, 8, 0), 60, 'confirmado'
  );
  await criarAgendamento(
    fernandoId, pedicureId, beatrizId, 60, daysFromNow(0, 7, 30), 50, 'concluido'
  );
  await criarAgendamento(
    patriciaId, corteFemininoId, anaId, 80, daysFromNow(0, 9, 0), 60, 'confirmado'
  );
  await criarAgendamento(
    rafaelId, corteMasculinoId, camilaId, 45, daysFromNow(0, 10, 30), 30, 'confirmado', 'bot'
  );
  await criarAgendamento(
    tatianeId, pedicureId, beatrizId, 60, daysFromNow(0, 11, 15), 50, 'confirmado'
  );
  await criarAgendamento(
    carlaId, escovaId, anaId, 50, daysFromNow(0, 14, 0), 45, 'confirmado', 'bot'
  );
  const agRoberto = await criarAgendamento(
    robertoId, corteMasculinoId, camilaId, 45, daysFromNow(0, 16, 0), 30, 'confirmado'
  );

  // Reschedule/upcoming scenario: Patrícia, ~2 days out, with a sinal já pago.
  const agPatriciaFutura = await criarAgendamento(
    patriciaId, corteFemininoId, anaId, 80, daysFromNow(2, 12, 45), 60, 'confirmado'
  );

  // Vencido scenario for reengajamento: Corte Masculino's retorno is 30
  // dias, Marcos's last visit was 45 dias atrás.
  await criarAgendamento(
    marcosId, corteMasculinoId, camilaId, 45,
    new Date(Date.now() - 45 * 24 * 60 * 60 * 1000), 30, 'concluido'
  );

  // Comandas / PDV informativo
  const criarComanda = async (
    clienteId: number,
    agendamentoId: number | null,
    status: string,
    valorTotal: number,
    fechadaEm: Date | null
  ) => {
    const { rows } = await queryWithTenant(
      salaoId,
      `INSERT INTO comandas (salao_id, cliente_id, agendamento_id, status, valor_total, fechada_em)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
      [salaoId, clienteId, agendamentoId, status, valorTotal, fechadaEm]
    );
    return rows[0].id as number;
  };

  const criarComandaItem = async (comandaId: number, servicoId: number, profissionalId: number, valor: number) => {
    const { rows } = await queryWithTenant(
      salaoId,
      `INSERT INTO comanda_itens (salao_id, comanda_id, servico_id, profissional_id, valor) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [salaoId, comandaId, servicoId, profissionalId, valor]
    );
    return rows[0].id as number;
  };

  const criarComissao = async (profissionalId: number, comandaItemId: number, valor: number, status: string, pagoEm: Date | null) =>
    queryWithTenant(
      salaoId,
      `INSERT INTO comissoes (salao_id, profissional_id, comanda_item_id, valor, status, pago_em) VALUES ($1, $2, $3, $4, $5, $6)`,
      [salaoId, profissionalId, comandaItemId, valor, status, pagoEm]
    );

  const criarPagamento = async (
    tipo: string,
    forma: string,
    valor: number,
    status: string,
    registradoEm: Date,
    opts: { agendamentoId?: number; comandaId?: number; validadoEm?: Date }
  ) =>
    queryWithTenant(
      salaoId,
      `INSERT INTO pagamentos (salao_id, tipo, agendamento_id, comanda_id, forma, valor, status, registrado_em, validado_em)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [
        salaoId, tipo, opts.agendamentoId ?? null, opts.comandaId ?? null,
        forma, valor, status, registradoEm, opts.validadoEm ?? null,
      ]
    );

  // Fechamento pendente: Juliana's comanda is still aberta.
  const comandaJuliana = await criarComanda(julianaMartinsId, agJulianaMartins, 'aberta', 80, null);
  const itemJuliana = await criarComandaItem(comandaJuliana, corteFemininoId, camilaId, 80);

  // PIX aguardando validação, backdated to reproduce the spec's own
  // "há 168h26" example.
  const comandaFernando = await criarComanda(fernandoId, null, 'fechada', 60, hoursFromNow(0));
  const itemFernando = await criarComandaItem(comandaFernando, pedicureId, beatrizId, 60);
  await criarComissao(beatrizId, itemFernando, 24, 'pendente', null);
  await criarPagamento(
    'fechamento', 'pix', 60, 'aguardando_validacao',
    hoursFromNow(-(168 * 60 + 26) / 60),
    { comandaId: comandaFernando }
  );

  // Fully resolved comanda, for contrast.
  const comandaRoberto = await criarComanda(robertoId, agRoberto, 'fechada', 45, hoursFromNow(-1));
  const itemRoberto = await criarComandaItem(comandaRoberto, corteMasculinoId, camilaId, 45);
  await criarComissao(camilaId, itemRoberto, 20.25, 'pago', hoursFromNow(-1));
  await criarPagamento(
    'fechamento', 'dinheiro', 45, 'confirmado',
    hoursFromNow(-1),
    { comandaId: comandaRoberto, validadoEm: hoursFromNow(-1) }
  );

  // Sinal (deposit) already paid for Patrícia's upcoming reschedule scenario.
  await criarPagamento(
    'sinal', 'pix', 30, 'confirmado',
    daysFromNow(0, 9, 0),
    { agendamentoId: agPatriciaFutura, validadoEm: daysFromNow(0, 9, 5) }
  );

  // Atendimentos humanos / transbordo do bot
  const criarConversa = async (
    clienteId: number,
    status: string,
    natureza: string | null,
    gravidade: string | null,
    motivo: string | null,
    ultimaMensagemEm: Date,
    assumidoPor: number | null = null
  ) => {
    const { rows } = await queryWithTenant(
      salaoId,
      `INSERT INTO conversas (salao_id, cliente_id, status, natureza, gravidade, motivo, ultima_mensagem_em, assumido_por)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
      [salaoId, clienteId, status, natureza, gravidade, motivo, ultimaMensagemEm, assumidoPor]
    );
    return rows[0].id as number;
  };

  const criarMensagem = async (conversaId: number, remetente: string, texto: string, criadoEm: Date) =>
    queryWithTenant(
      salaoId,
      `INSERT INTO mensagens (salao_id, conversa_id, remetente, texto, criado_em) VALUES ($1, $2, $3, $4, $5)`,
      [salaoId, conversaId, remetente, texto, criadoEm]
    );

  const conversaTatiane = await criarConversa(
    tatianeId, 'aguardando_humano', 'reclamacao', 'critico', 'reclamacao_qualidade',
    hoursFromNow(-(6 * 24 + 22))
  );
  await criarMensagem(
    conversaTatiane, 'cliente',
    'Estou muito insatisfeita com o serviço da última vez, o esmalte descascou em 2 dias!',
    hoursFromNow(-(6 * 24 + 22))
  );
  await criarMensagem(
    conversaTatiane, 'bot',
    'Sinto muito pelo ocorrido! Um de nossos atendentes vai assumir sua conversa em breve para resolver isso. 🙏',
    hoursFromNow(-(6 * 24 + 22) + 0.05)
  );

  const conversaRoberto = await criarConversa(
    robertoId, 'aguardando_humano', 'impasse', 'medio', 'impasse_nas_alternativas',
    hoursFromNow(-2)
  );
  await criarMensagem(
    conversaRoberto, 'cliente',
    'Não sei qual horário escolher, pode me ajudar a decidir entre os disponíveis?',
    hoursFromNow(-2)
  );
  await criarMensagem(
    conversaRoberto, 'bot',
    'Vou chamar alguém da nossa equipe para te ajudar a decidir! Só um momento. 😊',
    hoursFromNow(-1.95)
  );

  const conversaCarla = await criarConversa(
    carlaId, 'resolvido', 'outros', 'baixo', 'duvida_horario_funcionamento',
    hoursFromNow(-30), recepcaoId
  );
  await criarMensagem(conversaCarla, 'cliente', 'Vocês abrem aos domingos?', hoursFromNow(-30));
  await criarMensagem(conversaCarla, 'humano', 'Oi Carla! Não abrimos aos domingos, mas funcionamos de terça a sábado. 😊', hoursFromNow(-29.8));

  // Reengajamento: outreach already sent to the "vencido" client.
  await queryWithTenant(
    salaoId,
    `INSERT INTO mensagens_reengajamento (salao_id, cliente_id, prioridade, enviado_em) VALUES ($1, $2, $3, $4)`,
    [salaoId, marcosId, 'alta', hoursFromNow(-72)]
  );

  // Saúde do bot
  await queryWithTenant(
    salaoId,
    `INSERT INTO whatsapp_instancias (salao_id, telefone, status, atualizado_em) VALUES ($1, $2, $3, $4)`,
    [salaoId, '+55 11 91234-5678', 'conectado', hoursFromNow(0)]
  );

  // Módulo Estoque: produtos with a believable movimentação history (each
  // row's saldo_apos chains from the previous one, like the API writes them).
  // Esmalte and Removedor end below their mínimo, so "Atenção agora" and the
  // Estoque page's "Repor" filter have something real to show.
  type MovSeed = {
    tipo: 'entrada' | 'saida' | 'ajuste' | 'consumo';
    delta: number;
    quando: Date;
    observacao?: string;
    comandaId?: number;
    usuarioId?: number;
  };
  const criarProduto = async (
    nome: string,
    unidade: string,
    quantidadeMinima: number,
    movimentos: MovSeed[],
    consumoPorServico: [number, number][] = []
  ) => {
    const saldoFinal = movimentos.reduce((acc, m) => acc + m.delta, 0);
    const { rows: [produto] } = await queryWithTenant(
      salaoId,
      `INSERT INTO produtos (salao_id, nome, unidade, quantidade_atual, quantidade_minima, criado_em)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
      [salaoId, nome, unidade, saldoFinal, quantidadeMinima, movimentos[0]?.quando ?? new Date()]
    );
    let saldo = 0;
    for (const m of movimentos) {
      saldo += m.delta;
      await queryWithTenant(
        salaoId,
        `INSERT INTO estoque_movimentacoes (salao_id, produto_id, tipo, quantidade, saldo_apos, observacao, comanda_id, usuario_id, criado_em)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [salaoId, produto.id, m.tipo, m.delta, saldo, m.observacao ?? null, m.comandaId ?? null, m.usuarioId ?? gestorId, m.quando]
      );
    }
    for (const [servicoId, quantidade] of consumoPorServico) {
      await queryWithTenant(
        salaoId,
        `INSERT INTO servico_produtos (salao_id, servico_id, produto_id, quantidade_consumida) VALUES ($1, $2, $3, $4)`,
        [salaoId, servicoId, produto.id, quantidade]
      );
    }
    return produto.id as number;
  };

  await criarProduto(
    'Shampoo Profissional', 'ml', 1000,
    [
      { tipo: 'entrada', delta: 5000, quando: daysFromNow(-20, 10, 0), observacao: 'Estoque inicial' },
      { tipo: 'saida', delta: -800, quando: daysFromNow(-6, 18, 30), observacao: 'Uso nas lavagens da semana', usuarioId: recepcaoId },
    ],
    [[corteFemininoId, 20], [escovaId, 30]]
  );
  await criarProduto(
    'Removedor de Esmalte', 'ml', 200,
    [
      { tipo: 'entrada', delta: 500, quando: daysFromNow(-20, 10, 5), observacao: 'Estoque inicial' },
      { tipo: 'saida', delta: -280, quando: daysFromNow(-3, 17, 0), observacao: 'Frasco derramado', usuarioId: recepcaoId },
      { tipo: 'ajuste', delta: -20, quando: daysFromNow(-1, 19, 0), observacao: 'Contagem de fim de semana' },
      { tipo: 'consumo', delta: -15, quando: hoursFromNow(0), comandaId: comandaFernando, usuarioId: recepcaoId },
    ],
    [[pedicureId, 15]]
  );
  await criarProduto(
    'Lâmina de Navalha', 'un', 20,
    [
      { tipo: 'entrada', delta: 50, quando: daysFromNow(-20, 10, 10), observacao: 'Estoque inicial' },
      { tipo: 'saida', delta: -1, quando: daysFromNow(-2, 11, 0), observacao: 'Lâmina danificada' },
      { tipo: 'consumo', delta: -1, quando: hoursFromNow(-1), comandaId: comandaRoberto, usuarioId: recepcaoId },
    ],
    [[corteMasculinoId, 1]]
  );
  await criarProduto(
    'Esmalte em Gel Vermelho', 'un', 3,
    [
      { tipo: 'entrada', delta: 6, quando: daysFromNow(-20, 10, 15), observacao: 'Estoque inicial' },
      { tipo: 'saida', delta: -4, quando: daysFromNow(-4, 16, 0), observacao: 'Frascos acabaram', usuarioId: recepcaoId },
    ]
  );
  await criarProduto(
    'Luvas Descartáveis', 'par', 50,
    [
      { tipo: 'entrada', delta: 100, quando: daysFromNow(-20, 10, 20), observacao: 'Estoque inicial' },
      { tipo: 'entrada', delta: 100, quando: daysFromNow(-5, 14, 0), observacao: 'Compra — NF 4821' },
      { tipo: 'saida', delta: -60, quando: daysFromNow(-1, 18, 0), observacao: 'Uso interno da semana', usuarioId: recepcaoId },
    ]
  );

  // Juliana's open comanda starts with Corte Feminino's default produtos,
  // like a comanda opened from the Agenda (createComanda's snapshot).
  await queryWithTenant(
    salaoId,
    `INSERT INTO comanda_item_produtos (salao_id, comanda_item_id, produto_id, quantidade_consumida)
     SELECT $1, $2, produto_id, quantidade_consumida FROM servico_produtos WHERE servico_id = $3`,
    [salaoId, itemJuliana, corteFemininoId]
  );

  // Atenção agora: alertas manuais/ad hoc que não vêm de outra tabela.
  await queryWithTenant(
    salaoId,
    `INSERT INTO alertas (salao_id, tipo, mensagem, severidade, profissional_id, minutos_atraso, criado_por)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [salaoId, 'atraso_profissional', 'Beatriz avisou que vai atrasar 15 min.', 'medio', beatrizId, 15, beatrizUsuarioId]
  );

  console.log(`[seed] pronto — salão "Salão Bella Vista" (id ${salaoId})`);
  console.log(`[seed] conta de cliente na página pública: patricia@exemplo.com — senha: ${senha}`);
  console.log(`[seed] login: gestora@salaobellavista.com / recepcao@salaobellavista.com / ana@salaobellavista.com / beatriz@salaobellavista.com / camila@salaobellavista.com — senha: ${senha}`);
}

seed()
  .catch((err) => {
    console.error('[seed] falhou:', err);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
