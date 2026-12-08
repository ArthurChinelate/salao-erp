import { Request, Response } from 'express';
import { auditar } from '../auditoria/auditoria';
import { queryWithTenant, withTenantTransaction } from '../config/db';
import { ordenarPorConsulta } from '../servicos/ordem';

// Staff-facing list. Only the nome de mostra is shown anywhere (`nome` is an
// alias of it, which the Agenda/Comanda selects use); the nome de consulta is
// the internal name that orders every serviço list (see servicos/ordem.ts)
// and that the Serviços search matches.
// sob_consulta: the price is agreed per client, so client views say "Sob
// consulta" instead of valor, and the comanda asks staff for the real price.
// a_partir_de: valor is a starting price, so client views say "a partir de
// R$ X" and the comanda lets staff raise it. Never both (DB check).
// tipo 'pacote': pacote_cargas atendimentos of pacote_servico_id for valor
// (see pacotes/pacotes.ts). A pacote isn't booked, it's sold on a comanda.
const COLUNAS = `id, nome_mostra AS nome, nome_mostra, nome_consulta, categoria, duracao_minutos, valor,
  sob_consulta, a_partir_de, tempo_retorno_dias, ativo, tipo, pacote_servico_id, pacote_cargas,
  recurso_tipo, pausa_inicio_minutos, pausa_duracao_minutos,
  (SELECT b.nome_mostra FROM servicos b WHERE b.id = servicos.pacote_servico_id) AS pacote_servico_nome`;

export const listServicos = async (req: Request, res: Response) => {
  try {
    const incluirInativos = req.query.incluirInativos === 'true';
    // Pacotes only where they're sold or set up (Serviços, comanda): every
    // booking screen keeps getting bookable serviços only.
    const incluirPacotes = req.query.incluirPacotes === 'true';
    const result = await queryWithTenant(
      req.user!.tenantId,
      `SELECT ${COLUNAS}
       FROM servicos
       WHERE removido_em IS NULL AND (ativo = true OR $1 = true) AND (tipo = 'servico' OR $2 = true)`,
      [incluirInativos, incluirPacotes]
    );
    res.json(ordenarPorConsulta(result.rows));
  } catch (error) {
    console.error('[ERROR] Falha ao listar serviços:', error);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};

export const listProfissionaisDoServico = async (req: Request, res: Response) => {
  try {
    const result = await queryWithTenant(
      req.user!.tenantId,
      `SELECT p.id, u.nome, p.cor, COALESCE(sp.duracao_minutos, s.duracao_minutos) AS duracao_minutos
       FROM servicos_profissionais sp
       JOIN servicos s ON s.id = sp.servico_id
       JOIN profissionais p ON p.id = sp.profissional_id
       JOIN usuarios u ON u.id = p.usuario_id
       WHERE sp.servico_id = $1 AND p.ativo = true
       ORDER BY u.nome`,
      [req.params.id]
    );
    res.json(result.rows);
  } catch (error) {
    console.error('[ERROR] Falha ao listar profissionais do serviço:', error);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};

// Produtos do estoque que este serviço consome por uso (0 ou mais —
// req.'s "use an item from estoque or not"), mirroring
// listProfissionaisDoServico's shape/pattern.
export const listProdutosDoServico = async (req: Request, res: Response) => {
  try {
    const result = await queryWithTenant(
      req.user!.tenantId,
      `SELECT p.id, p.nome, p.unidade, sp.quantidade_consumida
       FROM servico_produtos sp
       JOIN produtos p ON p.id = sp.produto_id
       WHERE sp.servico_id = $1
       ORDER BY p.nome`,
      [req.params.id]
    );
    res.json(result.rows);
  } catch (error) {
    console.error('[ERROR] Falha ao listar produtos do serviço:', error);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};

const texto = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);

const lerCargas = (v: unknown) => {
  const n = Number(v);
  return Number.isInteger(n) && n >= 1 && n <= 100 ? n : null;
};

// The serviço a pacote covers: an existing, not removed serviço (never
// another pacote). Returns its duração and categoria, or null.
const servicoBaseDoPacote = async (tenantId: number, servicoId: unknown) => {
  if (!Number.isInteger(Number(servicoId))) return null;
  const { rows } = await queryWithTenant(
    tenantId,
    `SELECT duracao_minutos, categoria FROM servicos WHERE id = $1 AND tipo = 'servico' AND removido_em IS NULL`,
    [servicoId]
  );
  return rows[0] ?? null;
};

// Pacote: nome, serviço incluído, cargas and the pacote's price. Its duração
// is the serviço's (one atendimento), and it never has a price mode.
const createPacote = async (req: Request, res: Response) => {
  const tenantId = req.user!.tenantId;
  const nomeMostra = texto(req.body.nomeMostra) ?? texto(req.body.nome);
  const nomeConsulta = texto(req.body.nomeConsulta) ?? nomeMostra;
  const cargas = lerCargas(req.body.pacoteCargas);
  const valor = Number(req.body.valor);
  if (!nomeMostra || !nomeConsulta) {
    return res.status(400).json({ error: 'Dê um nome ao pacote.' });
  }
  if (cargas === null) {
    return res.status(400).json({ error: 'O pacote precisa de 1 a 100 cargas.' });
  }
  if (!Number.isFinite(valor) || valor <= 0) {
    return res.status(400).json({ error: 'Informe o valor do pacote.' });
  }
  const base = await servicoBaseDoPacote(tenantId, req.body.pacoteServicoId);
  if (!base) {
    return res.status(400).json({ error: 'Escolha o serviço incluído no pacote.' });
  }
  const result = await queryWithTenant(
    tenantId,
    `INSERT INTO servicos (salao_id, nome_mostra, nome_consulta, categoria, duracao_minutos, valor, tipo, pacote_servico_id, pacote_cargas)
     VALUES ($1, $2, $3, $4, $5, $6, 'pacote', $7, $8) RETURNING ${COLUNAS}`,
    [tenantId, nomeMostra, nomeConsulta, texto(req.body.categoria) ?? base.categoria, base.duracao_minutos, valor, req.body.pacoteServicoId, cargas]
  );
  res.status(201).json(result.rows[0]);
};

export const createServico = async (req: Request, res: Response) => {
  if (req.body.tipo === 'pacote') {
    try {
      return await createPacote(req, res);
    } catch (error) {
      console.error('[ERROR] Falha ao criar pacote:', error);
      return res.status(500).json({ error: 'Erro interno no servidor.' });
    }
  }
  const { categoria, duracaoMinutos, tempoRetornoDias } = req.body;
  const sobConsulta = req.body.sobConsulta === true;
  const aPartirDe = req.body.aPartirDe === true;
  if (sobConsulta && aPartirDe) {
    return res.status(400).json({ error: 'Escolha só um: preço sob consulta ou a partir de.' });
  }
  // A sob consulta serviço has no fixed price; valor is just a reference.
  const valor = req.body.valor ?? (sobConsulta ? 0 : undefined);
  // A single `nome` still works and fills both names.
  const nomeMostra = texto(req.body.nomeMostra) ?? texto(req.body.nome);
  const nomeConsulta = texto(req.body.nomeConsulta) ?? texto(req.body.nome) ?? nomeMostra;

  if (!nomeMostra || !nomeConsulta || !duracaoMinutos || valor === undefined) {
    return res.status(400).json({ error: 'nomeMostra, nomeConsulta, duracaoMinutos e valor são obrigatórios.' });
  }

  try {
    const result = await queryWithTenant(
      req.user!.tenantId,
      `INSERT INTO servicos (salao_id, nome_mostra, nome_consulta, categoria, duracao_minutos, valor, sob_consulta, a_partir_de, tempo_retorno_dias)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING ${COLUNAS}`,
      [req.user!.tenantId, nomeMostra, nomeConsulta, categoria ?? null, duracaoMinutos, valor, sobConsulta, aPartirDe, tempoRetornoDias ?? null]
    );
    res.status(201).json(result.rows[0]);
  } catch (error) {
    console.error('[ERROR] Falha ao criar serviço:', error);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};

export const updateServico = async (req: Request, res: Response) => {
  const { categoria, duracaoMinutos, valor, tempoRetornoDias, ativo } = req.body;
  let { sobConsulta, aPartirDe } = req.body;
  if (sobConsulta === true && aPartirDe === true) {
    return res.status(400).json({ error: 'Escolha só um: preço sob consulta ou a partir de.' });
  }
  // Turning one mode on turns the other off, so the client can send just one.
  if (sobConsulta === true && aPartirDe === undefined) aPartirDe = false;
  if (aPartirDe === true && sobConsulta === undefined) sobConsulta = false;
  const nomeMostra = texto(req.body.nomeMostra);
  const nomeConsulta = texto(req.body.nomeConsulta);
  // Pacote fields: only applied to a pacote (the tipo itself never changes).
  const pacoteCargas = req.body.pacoteCargas === undefined ? null : lerCargas(req.body.pacoteCargas);
  if (req.body.pacoteCargas !== undefined && pacoteCargas === null) {
    return res.status(400).json({ error: 'O pacote precisa de 1 a 100 cargas.' });
  }
  if (req.body.pacoteServicoId !== undefined && !(await servicoBaseDoPacote(req.user!.tenantId, req.body.pacoteServicoId))) {
    return res.status(400).json({ error: 'Escolha o serviço incluído no pacote.' });
  }
  if (Number(req.body.pacoteServicoId) === Number(req.params.id)) {
    return res.status(400).json({ error: 'Um pacote não pode incluir a si mesmo.' });
  }

  try {
    const anterior = await queryWithTenant(req.user!.tenantId, `SELECT valor FROM servicos WHERE id = $1`, [req.params.id]);
    const result = await queryWithTenant(
      req.user!.tenantId,
      `UPDATE servicos SET
         nome_mostra = COALESCE($1, nome_mostra),
         nome_consulta = COALESCE($2, nome_consulta),
         categoria = COALESCE($3, categoria),
         duracao_minutos = COALESCE($4, duracao_minutos),
         valor = COALESCE($5, valor),
         tempo_retorno_dias = COALESCE($6, tempo_retorno_dias),
         ativo = COALESCE($7, ativo),
         sob_consulta = CASE WHEN tipo = 'pacote' THEN false ELSE COALESCE($9, sob_consulta) END,
         a_partir_de = CASE WHEN tipo = 'pacote' THEN false ELSE COALESCE($10, a_partir_de) END,
         pacote_servico_id = CASE WHEN tipo = 'pacote' THEN COALESCE($11, pacote_servico_id) END,
         pacote_cargas = CASE WHEN tipo = 'pacote' THEN COALESCE($12, pacote_cargas) END
       WHERE id = $8 AND removido_em IS NULL
       RETURNING ${COLUNAS}`,
      [nomeMostra, nomeConsulta, categoria, duracaoMinutos, valor, tempoRetornoDias, ativo, req.params.id, sobConsulta, aPartirDe,
        req.body.pacoteServicoId ?? null, pacoteCargas]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Serviço não encontrado.' });
    }
    const valorAntes = anterior.rows[0] ? Number(anterior.rows[0].valor) : null;
    if (valor !== undefined && valor !== null && valorAntes !== Number(valor)) {
      await auditar(null, req, {
        acao: 'alterou_preco_servico',
        entidade: 'servico',
        entidadeId: req.params.id,
        detalhes: { de: valorAntes, para: Number(valor) },
      });
    }
    res.json(result.rows[0]);
  } catch (error) {
    console.error('[ERROR] Falha ao atualizar serviço:', error);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};

export const setProfissionaisDoServico = async (req: Request, res: Response) => {
  const { profissionalIds } = req.body;

  if (!Array.isArray(profissionalIds)) {
    return res.status(400).json({ error: 'profissionalIds deve ser um array de ids.' });
  }

  try {
    // One transaction: an invalid id must not leave the serviço with its
    // previous links already deleted. Links that stay keep their row, so a
    // profissional's own duração for this serviço survives the edit.
    await withTenantTransaction(req.user!.tenantId, async (client) => {
      await client.query(
        `DELETE FROM servicos_profissionais WHERE servico_id = $1 AND NOT (profissional_id = ANY($2::int[]))`,
        [req.params.id, profissionalIds]
      );
      for (const profissionalId of profissionalIds) {
        await client.query(
          `INSERT INTO servicos_profissionais (salao_id, servico_id, profissional_id) VALUES ($1, $2, $3)
           ON CONFLICT (servico_id, profissional_id) DO NOTHING`,
          [req.user!.tenantId, req.params.id, profissionalId]
        );
      }
    });

    res.status(204).send();
  } catch (error: any) {
    if (error?.code === '23503') {
      return res.status(400).json({ error: 'Profissional inválido.' });
    }
    console.error('[ERROR] Falha ao vincular profissionais ao serviço:', error);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};

// payload: { produtos: [{ produtoId, quantidadeConsumida }] } — full
// replace, same DELETE+reinsert shape as setProfissionaisDoServico.
export const setProdutosDoServico = async (req: Request, res: Response) => {
  const { produtos } = req.body;

  if (!Array.isArray(produtos)) {
    return res.status(400).json({ error: 'produtos deve ser um array de { produtoId, quantidadeConsumida }.' });
  }
  for (const item of produtos) {
    if (!item?.produtoId || !(Number(item.quantidadeConsumida) > 0)) {
      return res.status(400).json({ error: 'Cada produto precisa de produtoId e quantidadeConsumida maior que zero.' });
    }
  }

  try {
    await withTenantTransaction(req.user!.tenantId, async (client) => {
      await client.query(`DELETE FROM servico_produtos WHERE servico_id = $1`, [req.params.id]);
      for (const item of produtos) {
        await client.query(
          `INSERT INTO servico_produtos (salao_id, servico_id, produto_id, quantidade_consumida) VALUES ($1, $2, $3, $4)`,
          [req.user!.tenantId, req.params.id, item.produtoId, item.quantidadeConsumida]
        );
      }
    });

    res.status(204).send();
  } catch (error: any) {
    if (error?.code === '23503') {
      return res.status(400).json({ error: 'Produto inválido.' });
    }
    console.error('[ERROR] Falha ao vincular produtos ao serviço:', error);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};

// "Remover serviço". A serviço already used by agendamentos or comandas is
// only marked removido (and inativo): deleting it would break that history
// and the analytics on it. One that was never used is deleted for real,
// along with its profissionais/produtos links.
export const removeServico = async (req: Request, res: Response) => {
  try {
    const resultado = await withTenantTransaction(req.user!.tenantId, async (client) => {
      const existe = await client.query(`SELECT id FROM servicos WHERE id = $1 AND removido_em IS NULL FOR UPDATE`, [
        req.params.id,
      ]);
      if (existe.rows.length === 0) return null;

      const usado = await client.query(
        `SELECT EXISTS (SELECT 1 FROM agendamentos WHERE servico_id = $1)
             OR EXISTS (SELECT 1 FROM comanda_itens WHERE servico_id = $1)
             OR EXISTS (SELECT 1 FROM servicos WHERE pacote_servico_id = $1)
             OR EXISTS (SELECT 1 FROM cliente_pacotes WHERE servico_id = $1 OR pacote_id = $1) AS usado`,
        [req.params.id]
      );
      if (usado.rows[0].usado) {
        await client.query(`UPDATE servicos SET ativo = false, removido_em = now() WHERE id = $1`, [req.params.id]);
        return 'arquivado' as const;
      }
      await client.query(`DELETE FROM servicos_profissionais WHERE servico_id = $1`, [req.params.id]);
      await client.query(`DELETE FROM servico_produtos WHERE servico_id = $1`, [req.params.id]);
      await client.query(`DELETE FROM servicos WHERE id = $1`, [req.params.id]);
      return 'excluido' as const;
    });

    if (resultado === null) {
      return res.status(404).json({ error: 'Serviço não encontrado.' });
    }
    res.json({ resultado });
  } catch (error) {
    console.error('[ERROR] Falha ao remover serviço:', error);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};

const TIPOS_RECURSO = ['sala', 'lavatorio', 'cadeira', 'maca', 'outro'];

// Configuração operacional do serviço na agenda (0033): recurso físico
// exigido e tempo de pausa (ex.: ação da tintura), em que o profissional
// fica livre para outro cliente. null limpa.
export const setOperacaoServico = async (req: Request, res: Response) => {
  const { recursoTipo, pausaInicioMinutos, pausaDuracaoMinutos } = req.body ?? {};
  if (recursoTipo != null && !TIPOS_RECURSO.includes(recursoTipo)) {
    return res.status(400).json({ error: `recursoTipo deve ser ${TIPOS_RECURSO.join(', ')} ou null.` });
  }
  const temPausa = pausaInicioMinutos != null || pausaDuracaoMinutos != null;
  const ini = Number(pausaInicioMinutos);
  const dur = Number(pausaDuracaoMinutos);
  if (temPausa && (!Number.isInteger(ini) || ini <= 0 || !Number.isInteger(dur) || dur <= 0)) {
    return res.status(400).json({ error: 'Informe início e duração da pausa em minutos inteiros maiores que zero.' });
  }
  try {
    const atual = await queryWithTenant(req.user!.tenantId, `SELECT duracao_minutos FROM servicos WHERE id = $1 AND removido_em IS NULL`, [req.params.id]);
    if (!atual.rows[0]) return res.status(404).json({ error: 'Serviço não encontrado.' });
    if (temPausa && ini + dur >= atual.rows[0].duracao_minutos) {
      return res.status(400).json({ error: 'A pausa precisa terminar antes do fim do serviço.' });
    }
    const r = await queryWithTenant(
      req.user!.tenantId,
      `UPDATE servicos SET recurso_tipo = $2, pausa_inicio_minutos = $3, pausa_duracao_minutos = $4
       WHERE id = $1 RETURNING ${COLUNAS}`,
      [req.params.id, recursoTipo ?? null, temPausa ? ini : null, temPausa ? dur : null]
    );
    res.json(r.rows[0]);
  } catch (error) {
    console.error('[ERROR] Falha ao salvar operação do serviço:', error);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};
