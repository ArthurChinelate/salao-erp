import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import WhatsappSection from '../src/pages/Configuracoes/WhatsappSection';
import SaudeBot from '../src/pages/Dashboard/SaudeBot';
import { api } from '../src/services/api';
import { useAuth } from '../src/contexts/AuthContext';

vi.mock('../src/services/api', () => ({
  api: { get: vi.fn(), post: vi.fn(), put: vi.fn() },
}));
vi.mock('../src/contexts/AuthContext', () => ({ useAuth: vi.fn() }));
const navigate = vi.fn();
vi.mock('react-router-dom', () => ({ useNavigate: () => navigate }));

describe('WhatsappSection (Configurações)', () => {
  beforeEach(() => {
    vi.mocked(api.put).mockReset();
    vi.mocked(api.post).mockReset();
    vi.mocked(api.get).mockResolvedValue({
      data: {
        telefone: null,
        conectado: false,
        atualizadoEm: null,
        botAtivo: false,
        phoneNumberId: null,
        tokenConfigurado: false,
      },
    });
  });

  it('records the number and connected status', async () => {
    vi.mocked(api.put).mockResolvedValue({
      data: {
        telefone: '+55 11 91234-5678',
        conectado: true,
        atualizadoEm: new Date().toISOString(),
        botAtivo: false,
        phoneNumberId: null,
        tokenConfigurado: false,
      },
    });
    render(<WhatsappSection />);

    await userEvent.type(await screen.findByPlaceholderText('+55 11 91234-5678'), '+55 11 91234-5678');
    await userEvent.click(screen.getByLabelText('Conectado'));
    await userEvent.click(screen.getByText('Salvar'));

    expect(api.put).toHaveBeenCalledWith('/whatsapp', {
      telefone: '+55 11 91234-5678',
      conectado: true,
      botAtivo: false,
      phoneNumberId: null,
    });
    await screen.findByText('Configuração do WhatsApp salva.');
    expect(screen.getByText(/Última atualização/)).toBeInTheDocument();
  });

  it('shows the backend validation message', async () => {
    vi.mocked(api.put).mockRejectedValue({ response: { data: { error: 'Informe o número do WhatsApp conectado.' } } });
    render(<WhatsappSection />);
    await userEvent.click(await screen.findByLabelText('Conectado'));
    await userEvent.click(screen.getByText('Salvar'));
    await screen.findByText('Informe o número do WhatsApp conectado.');
  });

  it('turns the bot on and sends the Meta ids, with the token only when one was typed', async () => {
    vi.mocked(api.put).mockResolvedValue({
      data: { telefone: null, conectado: false, atualizadoEm: null, botAtivo: true, phoneNumberId: '123', tokenConfigurado: true },
    });
    render(<WhatsappSection />);
    await userEvent.click(await screen.findByLabelText('Bot responde automaticamente'));
    await userEvent.type(screen.getByLabelText('Phone number ID'), '123');
    await userEvent.type(screen.getByLabelText('Token de acesso'), 'EAAG-abc');
    await userEvent.click(screen.getByText('Salvar'));

    expect(api.put).toHaveBeenCalledWith('/whatsapp', {
      telefone: null,
      conectado: false,
      botAtivo: true,
      phoneNumberId: '123',
      accessToken: 'EAAG-abc',
    });
    // Saved token is never shown back, only that one exists.
    expect(await screen.findByPlaceholderText('Token salvo (deixe em branco para manter)')).toHaveValue('');
  });

  it('chats with the bot through the simulator', async () => {
    vi.mocked(api.post).mockResolvedValue({ data: { respostas: ['Olá, Cliente! 👋', 'Como posso ajudar?'] } });
    render(<WhatsappSection />);
    await userEvent.type(await screen.findByLabelText('Mensagem para o bot'), 'oi');
    await userEvent.click(screen.getByText('Enviar'));

    expect(api.post).toHaveBeenCalledWith('/whatsapp/simular', { telefone: '11 90000-0000', nome: 'Cliente Teste', texto: 'oi' });
    expect(await screen.findByText('Olá, Cliente! 👋')).toBeInTheDocument();
    expect(screen.getByText('oi')).toBeInTheDocument();
  });
});

describe('SaudeBot card', () => {
  const dados = { conectado: false, telefone: null, agendamentosCriadosHoje: 0, atualizadoEm: null };

  beforeEach(() => navigate.mockReset());

  it('Configurar takes a gestor to the WhatsApp section', async () => {
    vi.mocked(useAuth).mockReturnValue({ usuario: { id: 1, nome: 'G', papel: 'gestor' } } as any);
    render(<SaudeBot dados={dados} />);
    expect(screen.getByText('Status ainda não informado')).toBeInTheDocument();
    await userEvent.click(screen.getByText('Configurar'));
    expect(navigate).toHaveBeenCalledWith('/configuracoes#whatsapp');
  });

  it('hides Configurar from recepção, who cannot open Configurações', () => {
    vi.mocked(useAuth).mockReturnValue({ usuario: { id: 2, nome: 'R', papel: 'recepcao' } } as any);
    render(<SaudeBot dados={dados} />);
    expect(screen.queryByText('Configurar')).not.toBeInTheDocument();
  });
});
