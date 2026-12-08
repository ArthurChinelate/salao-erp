import { describe, it, expect } from 'vitest';
import {
  diasQueAtende,
  horariosDoProfissional,
  mesesDaJanela,
  profissionaisDosServicos,
  proximoHorarioLivre,
  semanasDoMes,
  servicosQueCabem,
  slugDoNome,
  slugsDosProfissionais,
} from '../src/utils/agendaPublica';

const ana = {
  id: 10,
  expediente: { inicio: '09:00', fim: '11:00' },
  livres: [
    { inicio: '09:00', fim: '09:30' },
    { inicio: '10:00', fim: '11:00' },
  ],
};
const corte = { id: 1, duracaoMinutos: 30, profissionais: [{ id: 10 }] };
const escova = { id: 2, duracaoMinutos: 60, profissionais: [{ id: 10 }] };
const daBia = { id: 3, duracaoMinutos: 15, profissionais: [{ id: 11 }] };

describe('agendaPublica', () => {
  it("fits only the profissional's own serviços inside a free stretch", () => {
    expect(servicosQueCabem([corte, escova, daBia], ana, '09:00').map((s) => s.id)).toEqual([1]);
    expect(servicosQueCabem([corte, escova, daBia], ana, '10:00').map((s) => s.id)).toEqual([1, 2]);
    expect(servicosQueCabem([corte, escova], ana, '10:45')).toEqual([]);
    expect(servicosQueCabem([corte], ana, '09:15')).toEqual([]);
  });

  it("uses the profissional's own time for a serviço over its default", () => {
    const escovaRapidaDaAna = { id: 2, duracaoMinutos: 60, profissionais: [{ id: 10, duracaoMinutos: 30 }] };
    expect(servicosQueCabem([escovaRapidaDaAna], ana, '09:00').map((s) => s.id)).toEqual([2]);
    const corteLentoDaAna = { id: 1, duracaoMinutos: 30, profissionais: [{ id: 10, duracaoMinutos: 45 }] };
    expect(servicosQueCabem([corteLentoDaAna], ana, '09:00')).toEqual([]);
  });

  it('lays the expediente on a 30-minute grid, livre where something fits', () => {
    expect(horariosDoProfissional(ana, [corte, escova])).toEqual([
      { hora: '09:00', livre: true },
      { hora: '09:30', livre: false },
      { hora: '10:00', livre: true },
      { hora: '10:30', livre: true },
    ]);
    expect(horariosDoProfissional(ana, [escova]).filter((h) => h.livre).map((h) => h.hora)).toEqual(['10:00']);
  });

  it('lists each month the window touches, across the year', () => {
    expect(mesesDaJanela('2026-10-25', '2027-01-24')).toEqual([
      { ano: 2026, mes: 9 },
      { ano: 2026, mes: 10 },
      { ano: 2026, mes: 11 },
      { ano: 2027, mes: 0 },
    ]);
  });

  it('builds a domingo-first month grid', () => {
    // 1 Nov 2026 is a domingo; 30 days → 5 weeks.
    const semanas = semanasDoMes(2026, 10);
    expect(semanas[0][0]).toBe('2026-11-01');
    expect(semanas).toHaveLength(5);
    expect(semanas[4].filter(Boolean)).toEqual(['2026-11-29', '2026-11-30']);
    // 1 Oct 2026 is a quinta: four blanks before it.
    expect(semanasDoMes(2026, 9)[0].slice(0, 5)).toEqual([null, null, null, null, '2026-10-01']);
  });
});

describe('agendaPublica: profissionais', () => {
  const dia = (data: string, ...ids: number[]) => ({
    data,
    profissionais: ids.map((id) => ({ id, expediente: { inicio: '09:00', fim: '10:00' }, livres: [] as Array<{ inicio: string; fim: string }> })),
  });

  it('groups serviços by who performs them, A–Z', () => {
    const corte = { id: 1, profissionais: [{ id: 11, nome: 'Bia' }, { id: 10, nome: 'Ana' }] };
    const unha = { id: 2, profissionais: [{ id: 11, nome: 'Bia' }] };
    expect(profissionaisDosServicos([corte, unha]).map((p) => [p.nome, p.servicos.map((s) => s.id)])).toEqual([
      ['Ana', [1]],
      ['Bia', [1, 2]],
    ]);
  });

  it("finds a profissional's first free time for their serviços", () => {
    const corte = { id: 1, duracaoMinutos: 30, profissionais: [{ id: 10 }] };
    const agenda = {
      dias: [
        { data: '2026-11-17', profissionais: [{ ...ana, livres: [] }] },
        { data: '2026-11-18', profissionais: [ana] },
      ],
    };
    expect(proximoHorarioLivre(agenda, 10, [corte])).toEqual({ data: '2026-11-18', hora: '09:00' });
    expect(proximoHorarioLivre(agenda, 11, [corte])).toBeNull();
  });

  it('summarizes the weekdays a profissional works', () => {
    // 2026-11-16 is a Monday.
    const semana = ['2026-11-16', '2026-11-17', '2026-11-18', '2026-11-19', '2026-11-20', '2026-11-21', '2026-11-22'];
    const agenda = (trabalha: number[]) => ({ dias: semana.map((d, i) => (trabalha.includes(i) ? dia(d, 10) : dia(d))) });
    expect(diasQueAtende(agenda([1, 2, 3, 4, 5]), 10)).toBe('Ter a Sáb');
    expect(diasQueAtende(agenda([0, 2, 4]), 10)).toBe('Seg, Qua e Sex');
    expect(diasQueAtende(agenda([0, 1, 2, 5]), 10)).toBe('Seg a Qua e Sáb');
    expect(diasQueAtende(agenda([3]), 10)).toBe('Qui');
    expect(diasQueAtende(agenda([]), 10)).toBe('');
  });
});

describe('agendaPublica: links dos profissionais', () => {
  it('turns a name into a readable link, unique even for two with the same name', () => {
    expect(slugDoNome('  Ana Conceição D\'Ávila ')).toBe('ana-conceicao-d-avila');
    const slugs = slugsDosProfissionais([
      { id: 1, nome: 'Ana Ferreira' },
      { id: 2, nome: 'Bia Lima' },
      { id: 3, nome: 'Bia  Lima' },
      { id: 4, nome: '***' },
    ]);
    expect([...slugs.values()]).toEqual(['ana-ferreira', 'bia-lima-2', 'bia-lima-3', 'profissional-4']);
  });
});
