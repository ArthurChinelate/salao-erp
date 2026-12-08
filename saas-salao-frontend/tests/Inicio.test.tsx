import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import Inicio from '../src/pages/Inicio';
import { api } from '../src/services/api';

vi.mock('../src/services/api', () => ({
  api: { get: vi.fn() },
}));

const renderInicio = () =>
  render(
    <MemoryRouter>
      <Inicio />
    </MemoryRouter>
  );

describe('Inicio (landing do Salão ERP)', () => {
  it('links to the login and showcases the salão from its public page data', async () => {
    vi.mocked(api.get).mockResolvedValueOnce({
      data: {
        nome: 'Nosso Ritual',
        slug: 'nosso-ritual',
        logoUrl: null,
        descricao: 'Cuidar de você, sem pressa.',
        endereco: null,
        exibicaoPrecos: 'exibir',
        servicos: [{ nome: 'Corte feminino', categoria: 'Cabelo', duracaoMinutos: 60, valor: 120 }],
      },
    });
    renderInicio();

    expect(api.get).toHaveBeenCalledWith('/public/saloes/nosso-ritual');
    expect(await screen.findByText('Corte feminino')).toBeTruthy();
    expect(screen.getByText('Cuidar de você, sem pressa.')).toBeTruthy();
    for (const link of screen.getAllByRole('link', { name: 'Acesso da equipe' })) {
      expect(link.getAttribute('href')).toBe('/login');
    }
    expect(screen.getByRole('link', { name: 'Conhecer o Nosso Ritual' }).getAttribute('href')).toBe('/s/nosso-ritual');
  });

  it('still shows the showcase link when the public page is unavailable', async () => {
    vi.mocked(api.get).mockRejectedValueOnce(new Error('404'));
    renderInicio();

    const link = await screen.findByRole('link', { name: 'Conhecer o Nosso Ritual' });
    expect(link.getAttribute('href')).toBe('/s/nosso-ritual');
    expect(screen.queryByText('Alguns serviços')).toBeNull();
  });
});
