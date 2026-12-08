import { Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { pool, withTransaction, setTenant } from '../config/db';
import { AuthPayload, PAPEL_DO_PERFIL, Perfil } from '../types/auth';
import { auditar, auditarSeguranca } from '../auditoria/auditoria';

// Multi-unidade: um salão (tenant) é uma unidade de uma empresa (rede).
// O usuário entra na sua unidade "de casa" (usuarios.salao_id) e pode
// trocar para outra da mesma empresa onde tenha acesso (usuario_unidades).
// Cada troca emite um token novo com o tenant da unidade escolhida, então
// o RLS continua isolando os dados por unidade.

const unidadesAcessiveis = async (usuarioId: number) => {
  const r = await pool.query(
    `SELECT s.id, s.nome, s.nome_unidade, s.empresa_id, u.perfil, true AS casa
       FROM usuarios u JOIN saloes s ON s.id = u.salao_id WHERE u.id = $1
     UNION ALL
     SELECT s.id, s.nome, s.nome_unidade, s.empresa_id, uu.perfil, false
       FROM usuario_unidades uu JOIN saloes s ON s.id = uu.salao_id
       JOIN usuarios u ON u.id = uu.usuario_id
      WHERE uu.usuario_id = $1 AND s.empresa_id = (SELECT empresa_id FROM saloes WHERE id = u.salao_id)
     ORDER BY casa DESC, nome_unidade, id`,
    [usuarioId]
  );
  return r.rows.map((u) => ({
    id: u.id,
    nome: u.nome,
    nomeUnidade: u.nome_unidade,
    empresaId: u.empresa_id,
    perfil: u.perfil as Perfil,
    principal: u.casa,
  }));
};

export const listUnidades = async (req: Request, res: Response) => {
  try {
    res.json(await unidadesAcessiveis(req.user!.id));
  } catch (error) {
    console.error('[ERROR] Falha ao listar unidades:', error);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};

export const trocarUnidade = async (req: Request, res: Response) => {
  const salaoId = Number(req.body?.salaoId);
  try {
    const destino = (await unidadesAcessiveis(req.user!.id)).find((u) => u.id === salaoId);
    if (!destino) return res.status(403).json({ error: 'Você não tem acesso a esta unidade.' });
    const payload: AuthPayload = {
      id: req.user!.id,
      tenantId: destino.id,
      papel: PAPEL_DO_PERFIL[destino.perfil],
      perfil: destino.perfil,
    };
    const token = jwt.sign(payload, process.env.JWT_SECRET as string, { expiresIn: '8h' });
    await auditarSeguranca(destino.id, req.user!.id, req, {
      acao: 'trocou_unidade',
      entidade: 'unidade',
      entidadeId: destino.id,
      detalhes: { de: req.user!.tenantId },
    });
    res.json({ token, unidade: destino });
  } catch (error) {
    console.error('[ERROR] Falha ao trocar de unidade:', error);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};

// Dono cria uma filial na mesma empresa. A filial nasce com o horário
// padrão e, se pedido, uma cópia do catálogo de serviços (sem
// profissionais, que são de cada unidade). O dono ganha acesso a ela.
export const criarUnidade = async (req: Request, res: Response) => {
  const nomeUnidade = String(req.body?.nomeUnidade ?? '').trim();
  const copiarServicos = req.body?.copiarServicos !== false;
  if (!nomeUnidade) return res.status(400).json({ error: 'Informe o nome da unidade.' });
  try {
    const origem = req.user!.tenantId;
    const nova = await withTransaction(async (client) => {
      const {
        rows: [base],
      } = await client.query(`SELECT nome, empresa_id FROM saloes WHERE id = $1`, [origem]);
      const {
        rows: [salao],
      } = await client.query(
        `INSERT INTO saloes (nome, empresa_id, nome_unidade) VALUES ($1, $2, $3) RETURNING id, nome, nome_unidade`,
        [`${base.nome} · ${nomeUnidade}`, base.empresa_id, nomeUnidade]
      );
      await setTenant(client, salao.id);
      await client.query(
        `INSERT INTO horarios_funcionamento (salao_id, dia_semana, aberto, abertura, fechamento)
         SELECT $1, dia, dia != 0, '09:00', '19:00' FROM generate_series(0, 6) AS dia`,
        [salao.id]
      );
      if (copiarServicos) {
        await setTenant(client, origem);
        const { rows: servicos } = await client.query(
          `SELECT nome_mostra, nome_consulta, categoria, duracao_minutos, valor, tempo_retorno_dias
           FROM servicos WHERE ativo AND removido_em IS NULL AND tipo = 'servico'`
        );
        await setTenant(client, salao.id);
        for (const s of servicos) {
          await client.query(
            `INSERT INTO servicos (salao_id, nome_mostra, nome_consulta, categoria, duracao_minutos, valor, tempo_retorno_dias)
             VALUES ($1, $2, $3, $4, $5, $6, $7)`,
            [salao.id, s.nome_mostra, s.nome_consulta, s.categoria, s.duracao_minutos, s.valor, s.tempo_retorno_dias]
          );
        }
      }
      await client.query(`INSERT INTO usuario_unidades (usuario_id, salao_id, perfil) VALUES ($1, $2, 'dono')`, [
        req.user!.id,
        salao.id,
      ]);
      return salao;
    });
    await auditar(null, req, { acao: 'criou_unidade', entidade: 'unidade', entidadeId: nova.id, detalhes: { nomeUnidade } });
    res.status(201).json({ id: nova.id, nome: nova.nome, nomeUnidade: nova.nome_unidade });
  } catch (error) {
    console.error('[ERROR] Falha ao criar unidade:', error);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};

// Dá (ou tira, com perfil null) acesso de um usuário desta empresa a uma unidade.
export const definirAcessoUnidade = async (req: Request, res: Response) => {
  const salaoId = Number(req.params.id);
  const usuarioId = Number(req.body?.usuarioId);
  const perfil = req.body?.perfil as Perfil | null;
  if (perfil !== null && !['dono', 'gerente', 'recepcionista', 'contador'].includes(perfil)) {
    return res.status(400).json({ error: 'perfil deve ser dono, gerente, recepcionista ou contador.' });
  }
  try {
    const minhas = await unidadesAcessiveis(req.user!.id);
    if (!minhas.some((u) => u.id === salaoId && u.perfil === 'dono')) {
      return res.status(403).json({ error: 'Só o dono da unidade concede acesso a ela.' });
    }
    const alvo = await pool.query(
      `SELECT u.id FROM usuarios u JOIN saloes s ON s.id = u.salao_id
       WHERE u.id = $1 AND u.removido_em IS NULL AND s.empresa_id = (SELECT empresa_id FROM saloes WHERE id = $2)`,
      [usuarioId, salaoId]
    );
    if (!alvo.rows[0]) return res.status(404).json({ error: 'Usuário não encontrado nesta empresa.' });
    if (perfil === null) {
      await pool.query(`DELETE FROM usuario_unidades WHERE usuario_id = $1 AND salao_id = $2`, [usuarioId, salaoId]);
    } else {
      await pool.query(
        `INSERT INTO usuario_unidades (usuario_id, salao_id, perfil) VALUES ($1, $2, $3)
         ON CONFLICT (usuario_id, salao_id) DO UPDATE SET perfil = EXCLUDED.perfil`,
        [usuarioId, salaoId, perfil]
      );
    }
    await auditarSeguranca(salaoId, req.user!.id, req, {
      acao: perfil ? 'concedeu_acesso_unidade' : 'revogou_acesso_unidade',
      entidade: 'usuario',
      entidadeId: usuarioId,
      detalhes: { perfil },
    });
    res.status(204).end();
  } catch (error) {
    console.error('[ERROR] Falha ao definir acesso à unidade:', error);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};
