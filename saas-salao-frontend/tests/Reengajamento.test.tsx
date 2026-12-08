import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import Reengajamento, { montarMensagem } from '../src/pages/Reengajamento';
import { api } from '../src/services/api';

vi.mock('../src/services/api', () => ({
  api: { get: vi.fn(), post: vi.fn(), put: vi.fn() },
}));

const ontem = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();

const vencidos = {
  mensagensEnviadasMes: 1,
  clientes: [
    {
      clienteId: 1,
      clienteNome: 'Marcos Almeida',
      clienteTelefone: '11988887777',
      servicoNome: 'Corte Masculino',
      ultimaVisita: '2026-07-01T10:00:00Z',
      diasDesdeUltimaVisita: 90,
      prioridade: 'alta',
      ultimoContato: null,
    },
    {
      clienteId: 2,
      clienteNome: 'Joana Lima',
      clienteTelefone: '11977776666',
      servicoNome: 'Escova',
      ultimaVisita: '2026-09-01T10:00:00Z',
      diasDesdeUltimaVisita: 31,
      prioridade: 'baixa',
      ultimoContato: ontem,
    },
  ],
};

describe('Reengajamento page', () => {
  beforeEach(() => {
    vi.mocked(api.get).mockReset();
    vi.mocked(api.post).mockReset();
    vi.mocked(api.get).mockImplementation((url: string) =>
      Promise.resolve({ data: url === '/salao' ? { nome: 'Salão Bella Vista' } : vencidos })
    );
  });

  it('lists vencidos with priority filter counts and contact status', async () => {
    render(<Reengajamento />);
    await screen.findByText('Marcos Almeida');
    expect(screen.getByText('Joana Lima')).toBeInTheDocument();
    expect(screen.getByText('Alta (1)')).toBeInTheDocument();
    expect(screen.getByText('Nunca contatado')).toBeInTheDocument();
    expect(screen.getByText('Enviar de novo')).toBeInTheDocument();

    await userEvent.click(screen.getByText('Alta (1)'));
    expect(screen.queryByText('Joana Lima')).not.toBeInTheDocument();
  });

  it('hides clientes already contacted this month when asked', async () => {
    render(<Reengajamento />);
    await screen.findByText('Joana Lima');
    await userEvent.click(screen.getByLabelText('Ocultar já contatados este mês'));
    expect(screen.queryByText('Joana Lima')).not.toBeInTheDocument();
    expect(screen.getByText('Marcos Almeida')).toBeInTheDocument();
  });

  it('opens wa.me with the filled-in message and records the contato', async () => {
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);
    vi.mocked(api.post).mockResolvedValue({ data: {} });
    render(<Reengajamento />);
    await screen.findByText('Marcos Almeida');

    await userEvent.click(screen.getByText('Enviar WhatsApp'));

    const url = open.mock.calls[0][0] as string;
    expect(url.startsWith('https://wa.me/5511988887777?text=')).toBe(true);
    const texto = decodeURIComponent(url.split('text=')[1]);
    expect(texto).toContain('Oi Marcos!');
    expect(texto).toContain('Corte Masculino');
    expect(api.post).toHaveBeenCalledWith('/crm/vencidos/1/contato');
    open.mockRestore();
  });

  it('montarMensagem substitutes every placeholder', () => {
    const texto = montarMensagem('{nome}/{servico}/{salao}/{nome}', vencidos.clientes[0] as any, 'Studio');
    expect(texto).toBe('Marcos/Corte Masculino/Studio/Marcos');
  });
});

describe('Reengajamento — busca', () => {
  beforeEach(() => {
    vi.mocked(api.get).mockReset();
    vi.mocked(api.get).mockImplementation((url: string) =>
      Promise.resolve({ data: url === '/salao' ? { nome: 'Salão Bella Vista' } : vencidos })
    );
  });

  it('filters by nome, serviço or telefone (with or without mask)', async () => {
    render(<Reengajamento />);
    await screen.findByText('Marcos Almeida');
    const campo = screen.getByLabelText('Buscar cliente, telefone ou serviço');

    await userEvent.type(campo, 'escova');
    expect(screen.queryByText('Marcos Almeida')).not.toBeInTheDocument();
    expect(screen.getByText('Joana Lima')).toBeInTheDocument();

    await userEvent.clear(campo);
    await userEvent.type(campo, '98888-7777');
    expect(screen.getByText('Marcos Almeida')).toBeInTheDocument();
    expect(screen.queryByText('Joana Lima')).not.toBeInTheDocument();
  });
});
