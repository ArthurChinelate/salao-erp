import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import Clientes from '../src/pages/Clientes';
import { api } from '../src/services/api';

vi.mock('../src/services/api', () => ({
  api: { get: vi.fn(), post: vi.fn(), put: vi.fn() },
}));

const clientesList = [
  { id: 1, nome: 'Ana Beatriz', telefone: '11988887777', email: null, observacoes: null, atencao_especial: false },
  { id: 2, nome: 'Carlos Vencido', telefone: '11977776666', email: 'carlos@teste.com', observacoes: null, atencao_especial: true },
];

describe('Clientes list page', () => {
  beforeEach(() => {
    vi.mocked(api.get).mockReset();
  });

  it('lists clientes returned by the API, flagging atenção especial', async () => {
    vi.mocked(api.get).mockResolvedValue({ data: clientesList });
    render(<Clientes />);

    await screen.findByText('Ana Beatriz');
    expect(screen.getByText('Carlos Vencido')).toBeInTheDocument();
    expect(screen.getByText('ATENÇÃO ESPECIAL')).toBeInTheDocument();
  });

  it('shows an empty state when there are no matches', async () => {
    vi.mocked(api.get).mockResolvedValue({ data: [] });
    render(<Clientes />);

    await screen.findByText('Nenhum cliente encontrado.');
  });

  it('clicking a cliente opens the detail modal', async () => {
    vi.mocked(api.get).mockImplementation((url: string) => {
      if (url === '/clientes') return Promise.resolve({ data: clientesList });
      if (url === '/clientes/1') return Promise.resolve({ data: clientesList[0] });
      if (url === '/agendamentos') return Promise.resolve({ data: [] });
      return Promise.resolve({ data: [] });
    });
    render(<Clientes />);

    await screen.findByText('Ana Beatriz');
    await userEvent.click(screen.getByText('Ana Beatriz'));

    await screen.findByText('Próximos agendamentos');
  });
});
