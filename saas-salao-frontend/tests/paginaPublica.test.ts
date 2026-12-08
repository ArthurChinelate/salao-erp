import { describe, it, expect } from 'vitest';
import {
  agruparPorCategoria,
  profissionaisDaCategoria,
  promocaoAte,
  estaAbertoAgora,
  formatDuracao,
  linkWhatsapp,
  mensagemAgendamento,
} from '../src/utils/paginaPublica';

const semana = [0, 1, 2, 3, 4, 5, 6].map((dia) => ({
  diaSemana: dia,
  aberto: dia !== 0,
  abertura: '09:00:00',
  fechamento: '19:00:00',
}));

describe('linkWhatsapp', () => {
  it('adds the Brazil country code to a DDD + number and encodes the message', () => {
    expect(linkWhatsapp('(11) 98765-4321', 'Olá! Escova & corte')).toBe(
      'https://wa.me/5511987654321?text=Ol%C3%A1!%20Escova%20%26%20corte'
    );
  });

  it('keeps a number that already has a country code', () => {
    expect(linkWhatsapp('5511987654321', 'oi')).toBe('https://wa.me/5511987654321?text=oi');
  });
});

describe('mensagemAgendamento', () => {
  it('names the service when the visitor clicked one', () => {
    expect(mensagemAgendamento('Studio Bella', 'Escova')).toBe(
      'Olá! Vi a página do Studio Bella e gostaria de agendar: Escova.'
    );
    expect(mensagemAgendamento('Studio Bella')).toContain('agendar um horário');
  });
});

describe('estaAbertoAgora (Brasília time)', () => {
  it('is open on a weekday inside hours', () => {
    // Monday 2026-10-05 13:00 UTC = 10:00 in Brasília
    expect(estaAbertoAgora(semana, new Date('2026-10-05T13:00:00Z'))).toBe(true);
  });

  it('uses Brasília, not UTC, near the closing time', () => {
    // 21:30 UTC = 18:30 in Brasília (still open); 22:30 UTC = 19:30 (closed)
    expect(estaAbertoAgora(semana, new Date('2026-10-05T21:30:00Z'))).toBe(true);
    expect(estaAbertoAgora(semana, new Date('2026-10-05T22:30:00Z'))).toBe(false);
  });

  it('is closed on a day marked fechado', () => {
    // Sunday 2026-10-04 15:00 UTC = 12:00 in Brasília
    expect(estaAbertoAgora(semana, new Date('2026-10-04T15:00:00Z'))).toBe(false);
  });
});

describe('formatDuracao', () => {
  it('formats minutes and hours', () => {
    expect(formatDuracao(45)).toBe('45 min');
    expect(formatDuracao(60)).toBe('1h');
    expect(formatDuracao(90)).toBe('1h30');
  });
});

describe('agruparPorCategoria', () => {
  it('groups in first-seen order and puts uncategorized under Outros', () => {
    const grupos = agruparPorCategoria([
      { nome: 'Corte', categoria: 'Cabelo' },
      { nome: 'Mão', categoria: 'Unhas' },
      { nome: 'Escova', categoria: 'Cabelo' },
      { nome: 'Massagem', categoria: null },
    ]);
    expect(grupos.map(([c, itens]) => [c, itens.map((i) => i.nome)])).toEqual([
      ['Cabelo', ['Corte', 'Escova']],
      ['Unhas', ['Mão']],
      ['Outros', ['Massagem']],
    ]);
  });
});

describe('profissionaisDaCategoria', () => {
  it('lists each profissional of the categoria once, A–Z, with uncategorized under Outros', () => {
    const servicos = [
      { categoria: 'Cabelo', profissionais: [{ id: 2, nome: 'Bia' }, { id: 1, nome: 'Ana' }] },
      { categoria: ' Cabelo ', profissionais: [{ id: 1, nome: 'Ana' }] },
      { categoria: 'Unhas', profissionais: [{ id: 3, nome: 'Carla' }] },
      { categoria: null, profissionais: [{ id: 4, nome: 'Dani' }] },
    ];
    expect(profissionaisDaCategoria(servicos, 'Cabelo')).toEqual(['Ana', 'Bia']);
    expect(profissionaisDaCategoria(servicos, 'Outros')).toEqual(['Dani']);
    expect(profissionaisDaCategoria(servicos, 'Estética')).toEqual([]);
  });
});

describe('promocaoAte', () => {
  it('formats the last day, or nothing without one', () => {
    expect(promocaoAte('2026-11-28')).toBe('até 28/11');
    expect(promocaoAte(null)).toBeNull();
  });
});
