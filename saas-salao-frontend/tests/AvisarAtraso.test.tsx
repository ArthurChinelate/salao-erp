import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import AvisarAtraso from '../src/pages/Agenda/AvisarAtraso';
import { api } from '../src/services/api';

vi.mock('../src/services/api', () => ({
  api: { post: vi.fn() },
}));

describe('AvisarAtraso', () => {
  beforeEach(() => {
    vi.mocked(api.post).mockReset();
  });

  it('sends the chosen delay and confirms the front desk was told', async () => {
    vi.mocked(api.post).mockResolvedValue({ data: { id: 1 } });
    render(<AvisarAtraso />);

    await userEvent.selectOptions(screen.getByLabelText('Minutos de atraso'), '30');
    await userEvent.click(screen.getByText('Avisar atraso'));

    expect(api.post).toHaveBeenCalledWith('/alertas/atrasos', { minutos: 30 });
    await screen.findByText('Recepção avisada: atraso de 30 min.');
  });

  it('shows an error when the report fails', async () => {
    vi.mocked(api.post).mockRejectedValue(new Error('500'));
    render(<AvisarAtraso />);

    await userEvent.click(screen.getByText('Avisar atraso'));
    await screen.findByText('Não foi possível enviar o aviso.');
  });
});
