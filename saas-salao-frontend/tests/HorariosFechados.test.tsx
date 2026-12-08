import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import HorariosFechadosEditor from '../src/components/HorariosFechadosEditor';
import DayGrid from '../src/pages/Agenda/DayGrid';
import { HorarioDia, Profissional, bloqueiosDoDia } from '../src/pages/Agenda/types';
import { api } from '../src/services/api';

vi.mock('../src/services/api', () => ({
  api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() },
}));

const ALMOCO_TERCA = { id: 1, diaSemana: 2, data: null, inicio: '12:00', fim: '14:00', motivo: 'Almoço' };
const CURSO = { id: 2, diaSemana: null, data: '2026-11-05', inicio: '15:00', fim: '19:00', motivo: null };

const ANA: Profissional = {
  id: 7,
  nome: 'Ana',
  cor: '#123456',
  atendimentosRecentes: 0,
  horarios: null,
  bloqueios: [ALMOCO_TERCA, CURSO],
};
const HORARIOS: HorarioDia[] = Array.from({ length: 7 }, (_, d) => ({
  diaSemana: d,
  aberto: d !== 0,
  abertura: '09:00:00',
  fechamento: '19:00:00',
}));

describe('bloqueiosDoDia', () => {
  it('applies a weekly block on every such weekday and a one-day block only on its date', () => {
    expect(bloqueiosDoDia(ANA, new Date(2026, 10, 3)).map((b) => b.id)).toEqual([1]); // terça
    expect(bloqueiosDoDia(ANA, new Date(2026, 10, 10)).map((b) => b.id)).toEqual([1]); // next terça
    expect(bloqueiosDoDia(ANA, new Date(2026, 10, 5)).map((b) => b.id)).toEqual([2]); // that quinta
    expect(bloqueiosDoDia(ANA, new Date(2026, 10, 12))).toEqual([]); // another quinta
    expect(bloqueiosDoDia(ANA, new Date(2026, 10, 3))[0]).toMatchObject({ inicioMin: 720, fimMin: 840 });
  });
});

describe('DayGrid with horários fechados', () => {
  it('shows the closed lunch, and opens it for editing when allowed', async () => {
    const onBloqueio = vi.fn();
    render(
      <DayGrid dia={new Date(2026, 10, 3)} profissionais={[ANA]} agendamentos={[]} horarios={HORARIOS} onSelecionar={() => {}} onBloqueio={onBloqueio} />
    );
    await userEvent.click(screen.getByText('Fechado · Almoço'));
    expect(onBloqueio).toHaveBeenCalledWith(7, new Date(2026, 10, 3));
  });
});

describe('HorariosFechadosEditor', () => {
  beforeEach(() => {
    vi.mocked(api.get).mockReset().mockResolvedValue({ data: [ALMOCO_TERCA] });
    vi.mocked(api.post).mockReset();
    vi.mocked(api.delete).mockReset();
  });

  it('lists the weekly lunch and closes a new weekly break', async () => {
    vi.mocked(api.post).mockResolvedValue({ data: { bloqueios: [], atendimentosNoHorario: [] } });
    render(<HorariosFechadosEditor profissionalId="me" />);

    await screen.findByText('Toda terça');
    expect(screen.getByText('12:00–14:00')).toBeTruthy();

    await userEvent.click(screen.getByRole('button', { name: 'Seg' }));
    await userEvent.click(screen.getByRole('button', { name: 'Qua' }));
    const inicio = screen.getByLabelText('Início');
    await userEvent.clear(inicio);
    await userEvent.type(inicio, '15:00');
    const fim = screen.getByLabelText('Fim');
    await userEvent.clear(fim);
    await userEvent.type(fim, '15:30');
    await userEvent.type(screen.getByLabelText('Motivo'), 'Pausa');
    await userEvent.click(screen.getByRole('button', { name: 'Fechar horário' }));

    expect(api.post).toHaveBeenCalledWith('/profissionais/me/bloqueios', {
      diasSemana: [1, 3],
      inicio: '15:00',
      fim: '15:30',
      motivo: 'Pausa',
    });
    await screen.findByText('Horário fechado. Ninguém consegue agendar nele.');
  });

  it('warns about atendimentos already booked in the closed time', async () => {
    vi.mocked(api.post).mockResolvedValue({
      data: {
        bloqueios: [],
        atendimentosNoHorario: [{ id: 9, inicio: '2026-11-10T15:30:00.000Z', fim: '2026-11-10T16:30:00.000Z', clienteNome: 'Marina' }],
      },
    });
    render(<HorariosFechadosEditor profissionalId={7} />);
    await screen.findByText('Toda terça');
    await userEvent.click(screen.getByRole('button', { name: 'Ter' }));
    await userEvent.click(screen.getByRole('button', { name: 'Fechar horário' }));
    await screen.findByText(/Já existe 1 atendimento nesse horário/);
    expect(screen.getByText(/Marina/)).toBeTruthy();
  });

  it('reopens a closed time', async () => {
    vi.mocked(api.delete).mockResolvedValue({});
    render(<HorariosFechadosEditor profissionalId="me" />);
    await screen.findByText('Toda terça');
    await userEvent.click(screen.getByRole('button', { name: 'Reabrir' }));
    expect(api.delete).toHaveBeenCalledWith('/profissionais/me/bloqueios/1');
    await screen.findByText('Horário reaberto para agendamentos.');
  });

  it('is read-only for the recepção', async () => {
    render(<HorariosFechadosEditor profissionalId={7} podeEditar={false} />);
    await screen.findByText('Toda terça');
    expect(screen.queryByRole('button', { name: 'Reabrir' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Fechar horário' })).toBeNull();
  });
});
