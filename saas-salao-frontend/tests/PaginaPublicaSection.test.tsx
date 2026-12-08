import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import PaginaPublicaSection from '../src/pages/Configuracoes/PaginaPublicaSection';
import { api } from '../src/services/api';

vi.mock('../src/services/api', () => ({
  api: { get: vi.fn(), put: vi.fn() },
}));

const config = {
  slug: 'studio-bella',
  descricao: null,
  telefone: '11987654321',
  endereco: null,
  instagram: null,
  publicada: false,
  exibicaoPrecos: 'exibir',
};

describe('PaginaPublicaSection', () => {
  beforeEach(() => {
    vi.mocked(api.get).mockReset().mockResolvedValue({ data: { paginaPublica: config } });
    vi.mocked(api.put).mockReset().mockResolvedValue({ data: { slug: 'studio-bella' } });
  });

  it('starts unpublished and publishes on "Publicar página"', async () => {
    render(<PaginaPublicaSection />);
    expect(await screen.findByText('Não publicada')).toBeTruthy();

    await userEvent.click(screen.getByRole('button', { name: 'Publicar página' }));

    expect(api.put).toHaveBeenCalledWith('/salao/pagina-publica', expect.objectContaining({ publicada: true }));
    expect(await screen.findByText('Publicada')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Despublicar página' })).toBeTruthy();
  });

  it('links the preview and warns that changing the slug breaks old links', async () => {
    render(<PaginaPublicaSection />);
    const preview = await screen.findByRole('link', { name: 'Ver como o cliente vê' });
    expect(preview.getAttribute('href')).toBe('/s/studio-bella');
    expect(screen.queryByText(/Links antigos/)).toBeNull();

    const slug = screen.getByDisplayValue('studio-bella');
    await userEvent.clear(slug);
    await userEvent.type(slug, 'studio-novo');
    expect(screen.getByText(/Links antigos já divulgados deixarão de funcionar/)).toBeTruthy();
  });

  it('shows the server error, e.g. a slug already in use', async () => {
    vi.mocked(api.put).mockRejectedValue({ response: { data: { error: 'Este endereço já está em uso por outro salão.' } } });
    render(<PaginaPublicaSection />);
    await userEvent.click(await screen.findByRole('button', { name: 'Salvar' }));
    expect(await screen.findByText('Este endereço já está em uso por outro salão.')).toBeTruthy();
  });
});
