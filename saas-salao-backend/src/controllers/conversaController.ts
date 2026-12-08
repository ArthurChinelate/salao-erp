import { Request, Response } from 'express';
import { queryWithTenant } from '../config/db';

// req. §6-9: central de triagem de transbordo. A fila em si é sempre
// status='aguardando_humano' — bot_ativo não precisa de atenção e
// resolvido já saiu da fila.
const LISTA_SELECT = `
  SELECT
    cv.id, cv.status, cv.natureza, cv.gravidade, cv.motivo, cv.ultima_mensagem_em, cv.assumido_por,
    c.id AS cliente_id, c.nome AS cliente_nome, c.telefone AS cliente_telefone,
    (SELECT COUNT(*) FROM mensagens m WHERE m.conversa_id = cv.id) AS total_mensagens,
    (SELECT COUNT(*) FROM agendamentos a WHERE a.cliente_id = c.id AND a.inicio >= now() AND a.status != 'cancelado') AS total_agendamentos
  FROM conversas cv
  JOIN clientes c ON c.id = cv.cliente_id
`;

const shapeConversa = (row: any) => ({
  id: row.id,
  status: row.status,
  natureza: row.natureza,
  gravidade: row.gravidade,
  motivo: row.motivo,
  ultimaMensagemEm: row.ultima_mensagem_em,
  assumidoPor: row.assumido_por,
  cliente: { id: row.cliente_id, nome: row.cliente_nome, telefone: row.cliente_telefone },
  totalMensagens: Number(row.total_mensagens),
  totalAgendamentos: Number(row.total_agendamentos),
});

export const listConversas = async (req: Request, res: Response) => {
  try {
    const status = typeof req.query.status === 'string' ? req.query.status : 'aguardando_humano';
    const natureza = typeof req.query.natureza === 'string' ? req.query.natureza : null;
    const busca = typeof req.query.busca === 'string' ? req.query.busca.trim() : '';
    const ordenar = req.query.ordenar === 'espera' ? 'espera' : 'urgencia';

    const ordem =
      ordenar === 'espera'
        ? 'cv.ultima_mensagem_em ASC'
        : `CASE cv.gravidade WHEN 'critico' THEN 3 WHEN 'medio' THEN 2 WHEN 'baixo' THEN 1 ELSE 0 END DESC, cv.ultima_mensagem_em ASC`;

    const result = await queryWithTenant(
      req.user!.tenantId,
      `${LISTA_SELECT}
       WHERE cv.status = $1
         AND ($2::text IS NULL OR cv.natureza = $2)
         AND ($3 = '' OR c.nome ILIKE '%' || $3 || '%' OR c.telefone ILIKE '%' || $3 || '%' OR cv.motivo ILIKE '%' || $3 || '%')
       ORDER BY ${ordem}`,
      [status, natureza, busca]
    );

    const contagensResult = await queryWithTenant(
      req.user!.tenantId,
      `SELECT natureza, COUNT(*) FROM conversas WHERE status = $1 GROUP BY natureza`,
      [status]
    );
    const contagens = { todos: 0, reclamacao: 0, impasse: 0, outros: 0 };
    for (const row of contagensResult.rows) {
      const n = Number(row.count);
      contagens.todos += n;
      if (row.natureza && row.natureza in contagens) (contagens as any)[row.natureza] = n;
    }

    res.json({
      conversas: result.rows.map(shapeConversa),
      contagens,
      criticos: result.rows.filter((r) => r.gravidade === 'critico').length,
    });
  } catch (error) {
    console.error('[ERROR] Falha ao listar conversas:', error);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};

export const getConversa = async (req: Request, res: Response) => {
  try {
    const conversaResult = await queryWithTenant(req.user!.tenantId, `${LISTA_SELECT} WHERE cv.id = $1`, [req.params.id]);
    if (conversaResult.rows.length === 0) {
      return res.status(404).json({ error: 'Atendimento não encontrado.' });
    }
    const conversa = shapeConversa(conversaResult.rows[0]);

    const [proximosAgendamentos, mensagens] = await Promise.all([
      queryWithTenant(
        req.user!.tenantId,
        `SELECT a.id, a.inicio, a.valor, a.status, s.nome_mostra AS servico_nome, u.nome AS profissional_nome
         FROM agendamentos a
         JOIN servicos s ON s.id = a.servico_id
         JOIN profissionais p ON p.id = a.profissional_id
         JOIN usuarios u ON u.id = p.usuario_id
         WHERE a.cliente_id = $1 AND a.inicio >= now() AND a.status != 'cancelado'
         ORDER BY a.inicio LIMIT 5`,
        [conversa.cliente.id]
      ),
      queryWithTenant(
        req.user!.tenantId,
        `SELECT remetente, texto, criado_em FROM mensagens WHERE conversa_id = $1 ORDER BY criado_em DESC LIMIT 10`,
        [req.params.id]
      ),
    ]);

    res.json({
      ...conversa,
      proximosAgendamentos: proximosAgendamentos.rows.map((r) => ({
        id: r.id,
        inicio: r.inicio,
        valor: r.valor,
        status: r.status,
        servicoNome: r.servico_nome,
        profissionalNome: r.profissional_nome,
      })),
      mensagens: mensagens.rows.reverse(),
    });
  } catch (error) {
    console.error('[ERROR] Falha ao buscar atendimento:', error);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};

// Botão "WhatsApp": registra quem assumiu o atendimento (a abertura do
// chat em si é um link wa.me tratado no frontend, sem API própria).
export const assumirConversa = async (req: Request, res: Response) => {
  try {
    const result = await queryWithTenant(
      req.user!.tenantId,
      `UPDATE conversas SET assumido_por = $1 WHERE id = $2 AND status = 'aguardando_humano' RETURNING id`,
      [req.user!.id, req.params.id]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Atendimento não encontrado ou já resolvido.' });
    }
    res.status(204).send();
  } catch (error) {
    console.error('[ERROR] Falha ao assumir atendimento:', error);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};

// Botão "Resolver": fecha o atendimento sem devolver ao bot — para
// quando a recepção resolveu o caso ela mesma (ex: por telefone) e não
// há necessidade de reativar a automação para essa cliente.
export const resolverConversa = async (req: Request, res: Response) => {
  try {
    const result = await queryWithTenant(
      req.user!.tenantId,
      `UPDATE conversas SET status = 'resolvido' WHERE id = $1 RETURNING id`,
      [req.params.id]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Atendimento não encontrado.' });
    }
    res.status(204).send();
  } catch (error) {
    console.error('[ERROR] Falha ao resolver atendimento:', error);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};

// Botão "Devolver ao bot": reativa a automação e tira o cliente da fila.
export const devolverAoBot = async (req: Request, res: Response) => {
  try {
    const result = await queryWithTenant(
      req.user!.tenantId,
      `UPDATE conversas SET status = 'bot_ativo', assumido_por = NULL WHERE id = $1 RETURNING id`,
      [req.params.id]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Atendimento não encontrado.' });
    }
    res.status(204).send();
  } catch (error) {
    console.error('[ERROR] Falha ao devolver ao bot:', error);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};
