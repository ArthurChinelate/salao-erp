import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import Login from '../src/pages/Login';

vi.mock('../src/contexts/AuthContext', () => ({
  useAuth: () => ({ usuario: null, loading: false, login: vi.fn() }),
}));

describe('Login da equipe', () => {
  it('says it is the staff login and sends clients to their salão page', () => {
    render(
      <MemoryRouter>
        <Login />
      </MemoryRouter>
    );
    expect(screen.getByRole('heading', { name: 'Salão ERP · Acesso da equipe' })).toBeTruthy();
    expect(screen.getByText(/É cliente de um salão\? Este acesso é só para a equipe/)).toBeTruthy();
  });
});
