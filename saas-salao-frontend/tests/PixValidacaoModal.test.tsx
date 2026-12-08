import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import PixValidacaoModal from '../src/pages/Dashboard/PixValidacaoModal';
import { api } from '../src/services/api';

vi.mock('../src/services/api', () => ({
  api: { get: vi.fn(), put: vi.fn() },
}));

const pagamentoPendente = {
  id: 7,
  tipo: 'fechamento' as const,
  forma: 'pix',
  valor: '80.00',
  status: 'aguardando_validacao' as const,
  registradoEm: '2026-08-10T10:00:00.000Z',
  validadoEm: null,
  cliente: { nome: 'Cliente Teste', origem: 'comanda' as const, id: 5 },
};

describe('PixValidacaoModal', () => {
  beforeEach(() => {
    vi.mocked(api.get).mockReset();
    vi.mocked(api.put).mockReset();
  });

  it('lists pending PIX payments', async () => {
    vi.mocked(api.get).mockResolvedValue({ data: [pagamentoPendente] });
    render(<PixValidacaoModal onClose={vi.fn()} onValidado={vi.fn()} />);

    await screen.findByText('Cliente Teste');
    expect(api.get).toHaveBeenCalledWith('/pagamentos', { params: { status: 'aguardando_validacao' } });
  });

  it('shows an empty state when there is nothing to validate', async () => {
    vi.mocked(api.get).mockResolvedValue({ data: [] });
    render(<PixValidacaoModal onClose={vi.fn()} onValidado={vi.fn()} />);

    await screen.findByText('Nenhum PIX aguardando validação.');
  });

  it('clicking Validar calls PUT /pagamentos/:id/validar and notifies the parent', async () => {
    vi.mocked(api.get).mockResolvedValue({ data: [pagamentoPendente] });
    vi.mocked(api.put).mockResolvedValue({ data: {} });
    const onValidado = vi.fn();
    render(<PixValidacaoModal onClose={vi.fn()} onValidado={onValidado} />);

    await screen.findByText('Cliente Teste');
    await userEvent.click(screen.getByText('Validar'));

    expect(api.put).toHaveBeenCalledWith('/pagamentos/7/validar');
    await waitFor(() => expect(onValidado).toHaveBeenCalledOnce());
  });
});
