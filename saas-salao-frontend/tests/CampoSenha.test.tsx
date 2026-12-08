import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import CampoSenha from '../src/components/CampoSenha';

describe('CampoSenha', () => {
  it('toggles the password between hidden and visible', async () => {
    render(
      <label>
        Senha
        <CampoSenha defaultValue="segredo1" />
      </label>,
    );
    const campo = screen.getByLabelText('Senha');
    expect(campo).toHaveProperty('type', 'password');

    await userEvent.click(screen.getByRole('button', { name: 'Mostrar senha' }));
    expect(campo).toHaveProperty('type', 'text');

    await userEvent.click(screen.getByRole('button', { name: 'Ocultar senha' }));
    expect(campo).toHaveProperty('type', 'password');
  });
});
