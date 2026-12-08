import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import PerfilPublicoEditor from '../src/components/PerfilPublicoEditor';
import { api } from '../src/services/api';

vi.mock('../src/services/api', () => ({
  api: { get: vi.fn(), put: vi.fn() },
}));

describe('PerfilPublicoEditor', () => {
  beforeEach(() => {
    vi.mocked(api.get).mockReset();
    vi.mocked(api.put).mockReset();
  });

  it('loads and saves the Instagram and bio', async () => {
    vi.mocked(api.get).mockResolvedValue({ data: { profissionalId: 3, instagram: null, bio: 'Cachos.' } });
    vi.mocked(api.put).mockResolvedValue({ data: { profissionalId: 3, instagram: 'ana.cabelos', bio: 'Cachos e cor.' } });
    render(<PerfilPublicoEditor profissionalId="me" />);

    const bio = (await screen.findByLabelText('Bio')) as HTMLTextAreaElement;
    expect(api.get).toHaveBeenCalledWith('/profissionais/me/perfil');
    expect(bio.value).toBe('Cachos.');
    fireEvent.change(screen.getByLabelText('Instagram'), { target: { value: '@ana.cabelos' } });
    fireEvent.change(bio, { target: { value: 'Cachos e cor.' } });
    expect(screen.getByText('13/500')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Salvar perfil' }));

    expect(await screen.findByText('Perfil salvo com sucesso.')).toBeTruthy();
    expect(api.put).toHaveBeenCalledWith('/profissionais/me/perfil', { instagram: '@ana.cabelos', bio: 'Cachos e cor.' });
    expect((screen.getByLabelText('Instagram') as HTMLInputElement).value).toBe('ana.cabelos');
  });

  it("shows the server's error", async () => {
    vi.mocked(api.get).mockResolvedValue({ data: { profissionalId: 3, instagram: null, bio: null } });
    vi.mocked(api.put).mockRejectedValue({ response: { data: { error: 'Instagram inválido.' } } });
    render(<PerfilPublicoEditor profissionalId={3} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Salvar perfil' }));
    expect(await screen.findByText('Instagram inválido.')).toBeTruthy();
  });
});
