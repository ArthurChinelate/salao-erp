import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { AuthProvider, useAuth } from '../src/contexts/AuthContext';

const { get } = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('../src/services/api', () => ({ api: { get, post: vi.fn() } }));

function Estado() {
  const { usuario, loading } = useAuth();
  return <p>{loading ? 'carregando' : usuario ? usuario.nome : 'sem usuario'}</p>;
}

const renderizar = () =>
  render(
    <AuthProvider>
      <Estado />
    </AuthProvider>
  );

describe('AuthProvider', () => {
  beforeEach(() => {
    get.mockReset();
    localStorage.clear();
    localStorage.setItem('salao_token', 'tok');
  });

  it('keeps the staff token when /auth/me fails for a reason other than auth', async () => {
    get.mockRejectedValue({ response: { status: 502 } });
    renderizar();
    await screen.findByText('sem usuario');
    expect(localStorage.getItem('salao_token')).toBe('tok');
  });

  it('keeps the staff token on a network error', async () => {
    get.mockRejectedValue(new Error('Network Error'));
    renderizar();
    await screen.findByText('sem usuario');
    expect(localStorage.getItem('salao_token')).toBe('tok');
  });

  it('drops the token when the backend rejects it', async () => {
    get.mockRejectedValue({ response: { status: 403 } });
    renderizar();
    await waitFor(() => expect(localStorage.getItem('salao_token')).toBeNull());
  });

  it('loads the user from a valid token', async () => {
    get.mockResolvedValue({ data: { id: 1, nome: 'Ana', papel: 'gestor' } });
    renderizar();
    await screen.findByText('Ana');
  });
});
