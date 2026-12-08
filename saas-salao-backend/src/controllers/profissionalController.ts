import { Request, Response } from 'express';
import { queryWithTenant } from '../config/db';
import { BLOQUEIO_COLUNAS, BloqueioRow } from '../agendamento/bloqueios';
import { shapeBloqueio } from './bloqueioController';

// Necessário para o eixo Y da agenda (req. §10, "profissionais
// ativos") e o filtro multi-seleção — não existia nenhum endpoint
// que listasse profissionais em geral (só o sub-recurso por serviço).
export const listProfissionais = async (req: Request, res: Response) => {
  try {
    const result = await queryWithTenant(
      req.user!.tenantId,
      `SELECT p.id, u.nome, p.cor,
              COUNT(a.id) FILTER (
                WHERE a.status != 'cancelado' AND a.inicio >= now() - interval '7 days'
              ) AS atendimentos_recentes
       FROM profissionais p
       JOIN usuarios u ON u.id = p.usuario_id
       LEFT JOIN agendamentos a ON a.profissional_id = p.id
       WHERE p.ativo = true
       GROUP BY p.id, u.nome, p.cor
       ORDER BY u.nome`
    );
    // Own working hours per profissional, so the Agenda grid can hatch
    // their days off / hours outside their shift. null = follows the salão.
    const horariosResult = await queryWithTenant(
      req.user!.tenantId,
      `SELECT profissional_id, dia_semana, trabalha, inicio, fim FROM horarios_profissionais ORDER BY dia_semana`
    );
    const horariosPorProfissional = new Map<number, any[]>();
    for (const h of horariosResult.rows) {
      const lista = horariosPorProfissional.get(h.profissional_id) ?? [];
      lista.push({ diaSemana: h.dia_semana, trabalha: h.trabalha, inicio: h.inicio, fim: h.fim });
      horariosPorProfissional.set(h.profissional_id, lista);
    }

    // Horários fechados, so the Agenda shows them closed: every weekly one,
    // and one-day ones from a while back on (the Agenda can page backwards).
    const bloqueiosResult = await queryWithTenant(
      req.user!.tenantId,
      `SELECT ${BLOQUEIO_COLUNAS} FROM bloqueios_profissionais
       WHERE data IS NULL OR data >= current_date - 120
       ORDER BY data NULLS FIRST, dia_semana, inicio`
    );
    const bloqueiosPorProfissional = new Map<number, ReturnType<typeof shapeBloqueio>[]>();
    for (const b of bloqueiosResult.rows as BloqueioRow[]) {
      const lista = bloqueiosPorProfissional.get(b.profissional_id) ?? [];
      lista.push(shapeBloqueio(b));
      bloqueiosPorProfissional.set(b.profissional_id, lista);
    }

    res.json(
      result.rows.map((r) => ({
        id: r.id,
        nome: r.nome,
        cor: r.cor,
        atendimentosRecentes: Number(r.atendimentos_recentes),
        horarios: horariosPorProfissional.get(r.id) ?? null,
        bloqueios: bloqueiosPorProfissional.get(r.id) ?? [],
      }))
    );
  } catch (error) {
    console.error('[ERROR] Falha ao listar profissionais:', error);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};
