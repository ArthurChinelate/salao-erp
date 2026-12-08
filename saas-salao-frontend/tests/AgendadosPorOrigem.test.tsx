import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import AgendadosPorOrigem from '../src/pages/Atendimentos/AgendadosPorOrigem';
import { api } from '../src/services/api';

vi.mock('../src/services/api', () => ({
  api: { get: vi.fn() },
}));

const doSite = () => (
  <AgendadosPorOrigem
    origem="online"
    titulo="Agendados pelo site"
    descricao="Próximos horários que as clientes marcaram na página do salão."
    vazio="Nenhum agendamento pelo site por enquanto."
  />
);

const agendamento = (id: number, status: string, origem = 'online') => ({
  id,
  inicio: new Date(2026, 9, 27, 10).toISOString(),
  fim: new Date(2026, 9, 27, 11).toISOString(),
  valor: '80.00',
  status,
  origem,
  cliente: { id, nome: `Cliente ${id}`, telefone: '' },
  servico: { id: 1, nome: 'Corte Feminino', categoria: null },
  profissional: { id: 1, nome: 'Ana Ferreira', cor: '#2563eb' },
});

describe('AgendadosPorOrigem', () => {
  it('asks for upcoming online bookings and lists them, leaving out cancelled ones', async () => {
    vi.mocked(api.get).mockResolvedValue({ data: [agendamento(1, 'confirmado'), agendamento(2, 'cancelado')] });
    render(doSite());

    expect(await screen.findByText('Cliente 1')).toBeInTheDocument();
    expect(screen.queryByText('Cliente 2')).not.toBeInTheDocument();
    expect(screen.getByText('Agendados pelo site (1)')).toBeInTheDocument();
    expect(screen.getByText('Ana Ferreira')).toBeInTheDocument();

    const [url, config] = vi.mocked(api.get).mock.calls[0];
    expect(url).toBe('/agendamentos');
    expect(config?.params).toMatchObject({ origem: 'online' });
  });

  it('says so when nobody booked on the site', async () => {
    vi.mocked(api.get).mockResolvedValue({ data: [] });
    render(doSite());
    expect(await screen.findByText('Nenhum agendamento pelo site por enquanto.')).toBeInTheDocument();
  });

  it('the WhatsApp list asks for bot and team bookings and tells them apart', async () => {
    vi.mocked(api.get).mockResolvedValue({
      data: [agendamento(3, 'confirmado', 'bot'), agendamento(4, 'confirmado', 'whatsapp')],
    });
    render(
      <AgendadosPorOrigem origem="bot,whatsapp" titulo="Agendados pelo WhatsApp" descricao="" vazio="Nenhum." />
    );

    expect(await screen.findByText('Agendados pelo WhatsApp (2)')).toBeInTheDocument();
    expect(screen.getByText('Agendado pelo bot do WhatsApp')).toBeInTheDocument();
    expect(screen.getByText('Agendado pelo WhatsApp (equipe)')).toBeInTheDocument();
    expect(vi.mocked(api.get).mock.calls.at(-1)?.[1]?.params).toMatchObject({ origem: 'bot,whatsapp' });
  });
});
