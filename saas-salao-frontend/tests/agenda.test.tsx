import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import DayGrid from '../src/pages/Agenda/DayGrid';
import { Agendamento, HorarioDia, Profissional, diaInicialDaAgenda, janelaDoProfissional } from '../src/pages/Agenda/types';

// Seg–Sáb 09:00–18:00, domingo fechado.
const HORARIOS: HorarioDia[] = Array.from({ length: 7 }, (_, d) => ({
  diaSemana: d,
  aberto: d !== 0,
  abertura: d !== 0 ? '09:00:00' : null,
  fechamento: d !== 0 ? '18:00:00' : null,
}));

const ANA: Profissional = { id: 1, nome: 'Ana', cor: '#2563eb', atendimentosRecentes: 0, horarios: null };

// Her own hours: domingo 10:00–14:00 (salão closed), segunda 07:00–21:00
// (beyond the salão's 09:00–18:00), off the rest of the week.
const BIA: Profissional = {
  id: 2,
  nome: 'Bia',
  cor: '#db2777',
  atendimentosRecentes: 0,
  horarios: Array.from({ length: 7 }, (_, d) => ({
    diaSemana: d,
    trabalha: d <= 1,
    inicio: d === 0 ? '10:00:00' : d === 1 ? '07:00:00' : null,
    fim: d === 0 ? '14:00:00' : d === 1 ? '21:00:00' : null,
  })),
};

describe('janelaDoProfissional', () => {
  it("uses a profissional's own hours over the salão's, even on a closed day", () => {
    expect(janelaDoProfissional(BIA, 0, HORARIOS)).toEqual({ inicio: 10 * 60, fim: 14 * 60 });
    expect(janelaDoProfissional(BIA, 1, HORARIOS)).toEqual({ inicio: 7 * 60, fim: 21 * 60 });
    expect(janelaDoProfissional(BIA, 2, HORARIOS)).toBeNull();
  });

  it("follows the salão's hours for one who never set any", () => {
    expect(janelaDoProfissional(ANA, 0, HORARIOS)).toBeNull();
    expect(janelaDoProfissional(ANA, 1, HORARIOS)).toEqual({ inicio: 9 * 60, fim: 18 * 60 });
  });
});

const agendamento = (id: number, inicio: Date, minutos: number): Agendamento =>
  ({
    id,
    inicio: inicio.toISOString(),
    fim: new Date(inicio.getTime() + minutos * 60_000).toISOString(),
    valor: '80.00',
    status: 'confirmado',
    origem: 'online',
    cliente: { id: 1, nome: `Cliente ${id}`, telefone: '' },
    servico: { id: 1, nome: 'Corte', categoria: null },
    profissional: { id: ANA.id, nome: ANA.nome, cor: ANA.cor },
  }) as Agendamento;

describe('diaInicialDaAgenda', () => {
  it('keeps today when the salão is open', () => {
    const terca = new Date(2026, 9, 27, 10);
    expect(diaInicialDaAgenda(terca, HORARIOS).toDateString()).toBe(terca.toDateString());
  });

  it('moves a closed Sunday to Monday, so the week view shows the coming week', () => {
    const domingo = new Date(2026, 9, 25, 17);
    expect(diaInicialDaAgenda(domingo, HORARIOS).toDateString()).toBe(new Date(2026, 9, 26).toDateString());
  });

  it('keeps a closed Sunday when a profissional works their own hours on it', () => {
    const domingo = new Date(2026, 9, 25, 9);
    expect(diaInicialDaAgenda(domingo, HORARIOS, [ANA, BIA]).toDateString()).toBe(domingo.toDateString());
  });

  it('falls back to today before the hours are configured', () => {
    const domingo = new Date(2026, 9, 25, 17);
    expect(diaInicialDaAgenda(domingo, []).toDateString()).toBe(domingo.toDateString());
  });
});

describe('DayGrid', () => {
  it('shows "Fechado." on a closed day with nothing booked', () => {
    render(<DayGrid dia={new Date(2026, 9, 25)} profissionais={[ANA]} agendamentos={[]} horarios={HORARIOS} onSelecionar={() => {}} />);
    expect(screen.getByText('Fechado.')).toBeTruthy();
  });

  it('opens a closed day for a profissional working their own hours on it', () => {
    render(<DayGrid dia={new Date(2026, 9, 25)} profissionais={[ANA, BIA]} agendamentos={[]} horarios={HORARIOS} onSelecionar={() => {}} />);
    expect(screen.queryByText('Fechado.')).toBeNull();
    expect(screen.getByText(/atende quem tem horário próprio/)).toBeTruthy();
    expect(screen.getByText('10:00')).toBeTruthy();
    expect(screen.getByText('14:00')).toBeTruthy();
    expect(screen.getByText('Folga')).toBeTruthy(); // Ana follows the closed salão
  });

  it('stretches the grid to hours a profissional works beyond the salão', () => {
    render(<DayGrid dia={new Date(2026, 9, 26)} profissionais={[ANA, BIA]} agendamentos={[]} horarios={HORARIOS} onSelecionar={() => {}} />);
    expect(screen.getByText('07:00')).toBeTruthy();
    expect(screen.getByText('21:00')).toBeTruthy();
  });

  it('still shows agendamentos booked on a closed day', () => {
    const ag = agendamento(1, new Date(2026, 9, 25, 10), 60);
    render(<DayGrid dia={new Date(2026, 9, 25)} profissionais={[ANA]} agendamentos={[ag]} horarios={HORARIOS} onSelecionar={() => {}} />);
    expect(screen.queryByText('Fechado.')).toBeNull();
    expect(screen.getByText('Cliente 1')).toBeTruthy();
  });

  it('stretches the grid to an agendamento after closing time instead of pushing it off the edge', () => {
    const ag = agendamento(2, new Date(2026, 9, 27, 18, 30), 60);
    render(<DayGrid dia={new Date(2026, 9, 27)} profissionais={[ANA]} agendamentos={[ag]} horarios={HORARIOS} onSelecionar={() => {}} />);
    const botao = screen.getByText('Cliente 2').closest('button')!;
    expect(parseFloat(botao.style.left) + parseFloat(botao.style.width)).toBeLessThanOrEqual(100);
    expect(screen.getByText('19:00')).toBeTruthy();
  });
});
