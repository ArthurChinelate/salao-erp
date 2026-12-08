import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import ConversaCard from '../src/pages/Atendimentos/ConversaCard';
import { Conversa } from '../src/pages/Atendimentos/types';
import { api } from '../src/services/api';

vi.mock('../src/services/api', () => ({
  api: { put: vi.fn().mockResolvedValue({ data: {} }), get: vi.fn().mockResolvedValue({ data: {} }) },
}));

const conversaBase: Conversa = {
  id: 42,
  status: 'aguardando_humano',
  natureza: 'impasse',
  gravidade: 'medio',
  motivo: 'teste_motivo',
  ultimaMensagemEm: new Date().toISOString(),
  assumidoPor: null,
  cliente: { id: 1, nome: 'Cliente Teste', telefone: '11988886666' },
  totalMensagens: 2,
  totalAgendamentos: 0,
};

describe('ConversaCard', () => {
  beforeEach(() => {
    vi.mocked(api.put).mockClear();
  });

  it('renders WhatsApp, Resolver, and Devolver ao bot actions', () => {
    render(<ConversaCard conversa={conversaBase} onAssumido={vi.fn()} onResolvido={vi.fn()} onDevolvido={vi.fn()} />);
    expect(screen.getByText('WhatsApp')).toBeInTheDocument();
    expect(screen.getByText('Resolver')).toBeInTheDocument();
    expect(screen.getByText('Devolver ao bot')).toBeInTheDocument();
  });

  it('clicking Resolver calls PUT /conversas/:id/resolver and notifies the parent', async () => {
    const onResolvido = vi.fn();
    render(<ConversaCard conversa={conversaBase} onAssumido={vi.fn()} onResolvido={onResolvido} onDevolvido={vi.fn()} />);

    await userEvent.click(screen.getByText('Resolver'));

    expect(api.put).toHaveBeenCalledWith('/conversas/42/resolver');
    expect(onResolvido).toHaveBeenCalledOnce();
  });

  it('clicking Devolver ao bot calls the devolver-bot endpoint, not resolver', async () => {
    const onDevolvido = vi.fn();
    render(<ConversaCard conversa={conversaBase} onAssumido={vi.fn()} onResolvido={vi.fn()} onDevolvido={onDevolvido} />);

    await userEvent.click(screen.getByText('Devolver ao bot'));

    expect(api.put).toHaveBeenCalledWith('/conversas/42/devolver-bot');
    expect(onDevolvido).toHaveBeenCalledOnce();
  });

  it('Agendar opens the booking for this client without touching the conversa', async () => {
    const onAgendar = vi.fn();
    render(
      <ConversaCard conversa={conversaBase} onAssumido={vi.fn()} onResolvido={vi.fn()} onDevolvido={vi.fn()} onAgendar={onAgendar} />
    );
    await userEvent.click(screen.getByText('Agendar'));
    expect(onAgendar).toHaveBeenCalledTimes(1);
    expect(api.put).not.toHaveBeenCalled();
  });
});
