import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import AtencaoAgora from '../src/pages/Dashboard/AtencaoAgora';
import { DashboardData } from '../src/pages/Dashboard/types';
import { api } from '../src/services/api';

vi.mock('../src/services/api', () => ({
  api: { put: vi.fn() },
}));

type Dados = DashboardData['atencaoAgora'];

const vazio: Dados = {
  reclamacoes: [],
  pixMaisAntigoEm: null,
  fechamentosPendentes: 0,
  comissoesPendentes: { total: 0, profissionalComMaiorSaldo: null },
  produtosEstoqueBaixo: [],
  sobreposicoes: { total: 0, itens: [] },
  atrasosProfissionais: [],
};

const emMinutos = (min: number) => new Date(Date.now() + min * 60_000).toISOString();

const renderizar = (dados: Dados, onAtualizado = vi.fn()) =>
  render(
    <MemoryRouter>
      <AtencaoAgora dados={dados} onAtualizado={onAtualizado} />
    </MemoryRouter>
  );

describe('AtencaoAgora', () => {
  beforeEach(() => {
    vi.mocked(api.put).mockReset();
  });

  it('shows the empty state when there is nothing pending', () => {
    renderizar(vazio);
    expect(screen.getByText('Nenhuma pendência no momento.')).toBeTruthy();
  });

  it('lists agenda overlaps with both clients, a link to the agenda and the hidden count', () => {
    const inicioA = emMinutos(5);
    const inicioB = emMinutos(20);
    renderizar({
      ...vazio,
      sobreposicoes: {
        total: 3,
        itens: [
          {
            profissionalNome: 'Beatriz Costa',
            agendamentos: [
              { id: 1, inicio: inicioA, clienteNome: 'Ana Lima' },
              { id: 2, inicio: inicioB, clienteNome: 'Bruna Dias' },
            ],
          },
        ],
      },
    });

    expect(screen.queryByText('Nenhuma pendência no momento.')).toBeNull();
    expect(screen.getByText('Beatriz Costa')).toBeTruthy();
    expect(screen.getByText(/Ana Lima .* × Bruna Dias/)).toBeTruthy();
    expect(screen.getByText(/\+2 outras sobreposições/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Ver agenda' }).getAttribute('href')).toBe('/agenda');
  });

  it('shows a delay report with affected clients, and Resolver clears it and reloads', async () => {
    vi.mocked(api.put).mockResolvedValue({ data: null });
    const onAtualizado = vi.fn();
    renderizar(
      {
        ...vazio,
        atrasosProfissionais: [
          {
            alertaId: 9,
            profissionalId: 3,
            profissionalNome: 'Carla Souza',
            minutos: 20,
            mensagem: 'Carla avisou que vai atrasar 20 min.',
            criadoEm: emMinutos(-2),
            clientesAfetados: 2,
          },
        ],
      },
      onAtualizado
    );

    expect(screen.getByText('Carla Souza')).toBeTruthy();
    expect(screen.getByText(/avisou atraso de 20 min/)).toBeTruthy();
    expect(screen.getByText(/2 clientes ainda hoje/)).toBeTruthy();

    await userEvent.click(screen.getByText('Resolver'));
    expect(api.put).toHaveBeenCalledWith('/alertas/9/resolver');
    await waitFor(() => expect(onAtualizado).toHaveBeenCalled());
  });

  it('falls back to the stored message for a delay alert without a linked profissional', () => {
    renderizar({
      ...vazio,
      atrasosProfissionais: [
        {
          alertaId: 4,
          profissionalId: null,
          profissionalNome: null,
          minutos: null,
          mensagem: 'Beatriz avisou que vai chegar 15 minutos atrasada hoje.',
          criadoEm: emMinutos(-2),
          clientesAfetados: 0,
        },
      ],
    });
    expect(screen.getByText('Beatriz avisou que vai chegar 15 minutos atrasada hoje.')).toBeTruthy();
    expect(screen.queryByText(/ainda hoje/)).toBeNull();
  });
});
