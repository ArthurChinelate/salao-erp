import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import Inicio from '../src/pages/Inicio';

describe('Inicio (landing do Salão ERP)', () => {
  it('presents the product and links to the login', () => {
    render(
      <MemoryRouter>
        <Inicio />
      </MemoryRouter>
    );

    expect(screen.getByText('Agenda interativa')).toBeTruthy();
    for (const link of screen.getAllByRole('link', { name: 'Acesso da equipe' })) {
      expect(link.getAttribute('href')).toBe('/login');
    }
    expect(screen.getByRole('link', { name: 'Veja um salão no Salão ERP' }).getAttribute('href')).toBe('/s/salao-bella-vista');
  });
});
