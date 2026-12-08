import { PoolClient } from 'pg';

// Horários fechados (bloqueios_profissionais, migration 0020): parts of a
// profissional's working hours closed to bookings, recurring every week on
// one weekday or on a single date. Every booking path subtracts them the same
// way it subtracts existing agendamentos.

export interface BloqueioRow {
  id: number;
  profissional_id: number;
  dia_semana: number | null;
  data: string | null; // YYYY-MM-DD (selected with to_char, never a JS Date)
  inicio: string; // HH:MM[:SS]
  fim: string;
  motivo: string | null;
}

// Columns to select, with data as text so no timezone shifts it.
export const BLOQUEIO_COLUNAS = `id, profissional_id, dia_semana, to_char(data, 'YYYY-MM-DD') AS data,
  to_char(inicio, 'HH24:MI') AS inicio, to_char(fim, 'HH24:MI') AS fim, motivo`;

const paraMinutos = (hora: string) => {
  const [h, m] = hora.split(':').map(Number);
  return h * 60 + m;
};

const paraData = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

// The closed stretches (minutes since midnight) that apply on one day.
export const bloqueiosNoDia = (bloqueios: BloqueioRow[], dia: Date) => {
  const data = paraData(dia);
  const diaSemana = dia.getDay();
  return bloqueios
    .filter((b) => (b.data !== null ? b.data === data : b.dia_semana === diaSemana))
    .map((b) => ({ inicio: paraMinutos(b.inicio), fim: paraMinutos(b.fim), motivo: b.motivo }));
};

// The same, as real instants on that day (for overlap against Dates).
export const bloqueiosComoIntervalos = (bloqueios: BloqueioRow[], dia: Date) => {
  const base = new Date(dia.getFullYear(), dia.getMonth(), dia.getDate());
  return bloqueiosNoDia(bloqueios, base).map((b) => ({
    inicio: new Date(base.getFullYear(), base.getMonth(), base.getDate(), 0, b.inicio),
    fim: new Date(base.getFullYear(), base.getMonth(), base.getDate(), 0, b.fim),
    motivo: b.motivo,
  }));
};

// The first closed stretch [inicio, fim) runs into, or null. Checks every
// day the span touches (an atendimento past midnight is rare but possible).
export const bloqueioNoIntervalo = (bloqueios: BloqueioRow[], inicio: Date, fim: Date) => {
  const dia = new Date(inicio.getFullYear(), inicio.getMonth(), inicio.getDate());
  while (dia < fim) {
    const choque = bloqueiosComoIntervalos(bloqueios, dia).find((b) => inicio < b.fim && b.inicio < fim);
    if (choque) return choque;
    dia.setDate(dia.getDate() + 1);
  }
  return null;
};

export const bloqueiosDoProfissional = async (client: PoolClient, profissionalId: number) =>
  (await client.query(`SELECT ${BLOQUEIO_COLUNAS} FROM bloqueios_profissionais WHERE profissional_id = $1`, [
    profissionalId,
  ])).rows as BloqueioRow[];
