import { PoolClient } from 'pg';
import { queryWithTenant } from '../config/db';

// Tempo de pausa (0033): durante [pausa_inicio, pausa_fim) o profissional
// está livre — o cliente está "processando" (ex.: tintura agindo). Então o
// que ocupa o profissional são até dois segmentos: antes e depois da pausa.
export interface Intervalo {
  inicio: Date;
  fim: Date;
}
export interface Ocupacao extends Intervalo {
  pausaInicio?: Date | null;
  pausaFim?: Date | null;
}

export const segmentosDoProfissional = (o: Ocupacao): Intervalo[] =>
  o.pausaInicio && o.pausaFim
    ? [
        { inicio: o.inicio, fim: o.pausaInicio },
        { inicio: o.pausaFim, fim: o.fim },
      ]
    : [{ inicio: o.inicio, fim: o.fim }];

export const ocupacoesConflitam = (a: Ocupacao, b: Ocupacao) =>
  segmentosDoProfissional(a).some((x) =>
    segmentosDoProfissional(b).some((y) => x.inicio < y.fim && y.inicio < x.fim)
  );

// A pausa que o gatilho do banco vai gravar para este serviço neste horário
// (mesma regra: só quando cabe inteira antes do fim).
export const pausaDoServico = (
  config: { pausa_inicio_minutos: number | null; pausa_duracao_minutos: number | null } | undefined,
  inicio: Date,
  fim: Date
): { pausaInicio: Date; pausaFim: Date } | null => {
  if (!config?.pausa_inicio_minutos || !config.pausa_duracao_minutos) return null;
  const pausaInicio = new Date(inicio.getTime() + config.pausa_inicio_minutos * 60_000);
  const pausaFim = new Date(pausaInicio.getTime() + config.pausa_duracao_minutos * 60_000);
  return pausaFim < fim ? { pausaInicio, pausaFim } : null;
};

const CONFIG_SQL = `SELECT pausa_inicio_minutos, pausa_duracao_minutos, recurso_tipo FROM servicos WHERE id = $1`;

export const configDoServico = async (alvo: PoolClient | number, servicoId: number) => {
  const r =
    typeof alvo === 'number' ? await queryWithTenant(alvo, CONFIG_SQL, [servicoId]) : await alvo.query(CONFIG_SQL, [servicoId]);
  return r.rows[0] as
    | { pausa_inicio_minutos: number | null; pausa_duracao_minutos: number | null; recurso_tipo: string | null }
    | undefined;
};

export const linhaParaOcupacao = (r: any): Ocupacao => ({
  inicio: new Date(r.inicio),
  fim: new Date(r.fim),
  pausaInicio: r.pausa_inicio ? new Date(r.pausa_inicio) : null,
  pausaFim: r.pausa_fim ? new Date(r.pausa_fim) : null,
});

// Erro do gatilho de alocação de recurso (0033) -> mensagem para 409.
export const mensagemRecursoOcupado = (error: any): string | null =>
  error?.code === 'P0001' && typeof error.message === 'string' && error.message.startsWith('RECURSO_OCUPADO:')
    ? 'Não há ' + error.message.replace(/^RECURSO_OCUPADO:\s*/, '').replace(/^nenhum /, 'nenhum ')
    : null;
