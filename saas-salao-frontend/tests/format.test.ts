import { describe, it, expect } from 'vitest';
import {
  buscaCombina,
  formatBRL,
  formatHora,
  formatDiaSemanaCurto,
  formatDataLonga,
  formatDataCurta,
  formatProximidade,
  formatEsperaDesde,
  formatTempoEspera,
  formatTelefone,
} from '../src/utils/format';

describe('formatBRL', () => {
  it('formats using Brazilian currency conventions', () => {
    expect(formatBRL(420)).toBe('R$ 420,00');
    expect(formatBRL(1234.5)).toBe('R$ 1.234,50');
    expect(formatBRL(0)).toBe('R$ 0,00');
  });
});

describe('formatHora', () => {
  it('formats an ISO datetime as HH:MM', () => {
    expect(formatHora('2026-08-13T09:00:00.000Z')).toMatch(/^\d{2}:\d{2}$/);
  });
});

describe('formatDiaSemanaCurto', () => {
  it('parses a plain YYYY-MM-DD date as local, not UTC midnight', () => {
    // 2026-08-13 is a Thursday
    expect(formatDiaSemanaCurto('2026-08-13')).toBe('Qui');
    // 2026-08-16 is a Sunday
    expect(formatDiaSemanaCurto('2026-08-16')).toBe('Dom');
  });
});

describe('formatDataLonga / formatDataCurta', () => {
  it('capitalizes the first letter', () => {
    const longa = formatDataLonga(new Date(2026, 7, 13));
    expect(longa[0]).toBe(longa[0].toUpperCase());

    const curta = formatDataCurta(new Date(2026, 7, 13));
    expect(curta).toContain('13');
  });
});

describe('formatProximidade', () => {
  it('labels today, tomorrow, and future dates distinctly', () => {
    const hoje = new Date();
    expect(formatProximidade(hoje.toISOString())).toBe('Hoje');

    const amanha = new Date();
    amanha.setDate(amanha.getDate() + 1);
    expect(formatProximidade(amanha.toISOString())).toBe('Amanhã');

    const emCinco = new Date();
    emCinco.setDate(emCinco.getDate() + 5);
    expect(formatProximidade(emCinco.toISOString())).toBe('Em 5 dias');

    const ontem = new Date();
    ontem.setDate(ontem.getDate() - 1);
    expect(formatProximidade(ontem.toISOString())).toBe('Já passou');
  });
});

describe('formatEsperaDesde / formatTempoEspera', () => {
  it('renders minutes/hours/days consistently between the two prose styles', () => {
    const duasHorasAtras = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();
    expect(formatEsperaDesde(duasHorasAtras)).toBe('há 2h');
    expect(formatTempoEspera(duasHorasAtras)).toBe('2h');

    const seteDiasAtras = new Date(Date.now() - (7 * 24 + 3) * 60 * 60 * 1000).toISOString();
    expect(formatEsperaDesde(seteDiasAtras)).toBe('há 7d 3h');
    expect(formatTempoEspera(seteDiasAtras)).toBe('7d 3h');
  });
});

describe('formatTelefone', () => {
  it('formats 11-digit (mobile) and 10-digit (landline) Brazilian numbers', () => {
    expect(formatTelefone('11988886666')).toBe('(11) 98888-6666');
    expect(formatTelefone('1133334444')).toBe('(11) 3333-4444');
  });

  it('leaves an unexpected digit count untouched rather than mangling it', () => {
    expect(formatTelefone('123')).toBe('123');
  });
});

describe('buscaCombina', () => {
  it('matches any given name, ignoring case and accents; empty search matches all', () => {
    expect(buscaCombina('', 'Corte')).toBe(true);
    expect(buscaCombina('finalizacao', 'Finalização (médio)', 'FIN 3')).toBe(true);
    expect(buscaCombina('fin 3', 'Finalização (médio)', 'FIN 3')).toBe(true);
    expect(buscaCombina('escova', 'Corte', undefined)).toBe(false);
  });
});

describe('formatDataCurtaComAno', () => {
  it('adds the year only outside the current one', async () => {
    const { formatDataCurtaComAno, formatDataCurta } = await import('../src/utils/format');
    const agora = new Date(2026, 10, 30);
    expect(formatDataCurtaComAno(new Date(2026, 2, 29), agora)).toBe(formatDataCurta(new Date(2026, 2, 29)));
    expect(formatDataCurtaComAno(new Date(2025, 2, 29), agora)).toMatch(/2025/);
  });
});
