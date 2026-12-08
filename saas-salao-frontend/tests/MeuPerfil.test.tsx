import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import MeuPerfil from '../src/pages/MeuPerfil';
import { api } from '../src/services/api';

vi.mock('../src/services/api', () => ({
  api: { get: vi.fn(), put: vi.fn() },
}));

const perfil = (paginaPublicada: boolean) => ({
  profissionalId: 11,
  instagram: 'bia.nails',
  bio: 'Nail designer.',
  salaoSlug: 'studio-bella',
  paginaPublicada,
});
const servicos = [
  { id: 1, nome: 'Manicure', categoria: 'Unhas', duracaoMinutos: 30, valor: 35, profissionais: [{ id: 11, nome: 'Bia Lima' }] },
];

describe('MeuPerfil', () => {
  beforeEach(() => vi.mocked(api.get).mockReset());

  it('shows their own page link and the Instagram/bio editor', async () => {
    vi.mocked(api.get).mockImplementation(async (url: string) =>
      String(url).startsWith('/public/') ? { data: { servicos } } : { data: perfil(true) }
    );
    render(<MeuPerfil />);
    const ver = await screen.findByRole('link', { name: 'Ver minha página' });
    expect(ver.getAttribute('href')).toBe('/s/studio-bella/profissionais/bia-lima');
    expect(api.get).toHaveBeenCalledWith('/public/saloes/studio-bella/agendamento');
    expect(((await screen.findByLabelText('Bio')) as HTMLTextAreaElement).value).toBe('Nail designer.');
    expect(screen.queryByText(/ainda não foi publicada/)).toBeNull();
  });

  it('warns while the salão page is unpublished, and explains when they have no page', async () => {
    vi.mocked(api.get).mockImplementation(async (url: string) =>
      String(url).startsWith('/public/') ? { data: { servicos } } : { data: perfil(false) }
    );
    const { unmount } = render(<MeuPerfil />);
    expect(await screen.findByText(/ainda não foi publicada/)).toBeTruthy();
    unmount();

    vi.mocked(api.get).mockImplementation(async (url: string) =>
      String(url).startsWith('/public/') ? { data: { servicos: [] } } : { data: perfil(true) }
    );
    render(<MeuPerfil />);
    expect(await screen.findByText(/Você ainda não tem uma página/)).toBeTruthy();
  });
});
