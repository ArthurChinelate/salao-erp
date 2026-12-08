import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import SeletorDataHora from '../src/pages/Agenda/SeletorDataHora';
import { api } from '../src/services/api';

vi.mock('../src/services/api', () => ({ api: { get: vi.fn() } }));

// A weekday a few days out (SeletorDataHora greys out the past and domingos).
const dia = () => {
  const d = new Date();
  d.setDate(d.getDate() + 3);
  if (d.getDay() === 0) d.setDate(d.getDate() + 1);
  d.setHours(9, 0, 0, 0);
  return d;
};

describe('SeletorDataHora', () => {
  beforeEach(() => vi.mocked(api.get).mockReset());

  it('remarcando, sends the agendamento so its own time counts as free', async () => {
    vi.mocked(api.get).mockResolvedValue({ data: { slots: ['13:00', '15:30'] } });
    render(<SeletorDataHora servicoId={1} profissionalId={2} agendamentoId={9} dataSelecionada={dia()} onSelecionar={() => {}} />);

    expect(await screen.findByRole('button', { name: '15:30' })).toBeTruthy();
    expect(vi.mocked(api.get).mock.calls[0][1]).toEqual({
      params: expect.objectContaining({ servicoId: '1', profissionalId: 2, agendamentoId: 9 }),
    });
  });

  it('a new booking asks for the profissional’s free times only', async () => {
    vi.mocked(api.get).mockResolvedValue({ data: { slots: ['14:00'] } });
    render(<SeletorDataHora servicoId={1} profissionalId={2} dataSelecionada={dia()} onSelecionar={() => {}} />);
    expect(await screen.findByRole('button', { name: '14:00' })).toBeTruthy();
    expect(vi.mocked(api.get).mock.calls[0][1]!.params).not.toHaveProperty('agendamentoId');
    expect(vi.mocked(api.get).mock.calls[0][1]!.params).not.toHaveProperty('clienteId');
  });
});
