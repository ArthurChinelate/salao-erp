import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import AlterarSenhaModal from '../src/components/AlterarSenhaModal';
import { api } from '../src/services/api';

vi.mock('../src/services/api', () => ({
  api: { put: vi.fn() },
}));

async function preencher(atual: string, nova: string, confirmacao: string) {
  await userEvent.type(screen.getByLabelText('Senha atual'), atual);
  await userEvent.type(screen.getByLabelText('Nova senha'), nova);
  await userEvent.type(screen.getByLabelText('Confirmar nova senha'), confirmacao);
  await userEvent.click(screen.getByRole('button', { name: 'Alterar senha' }));
}

describe('AlterarSenhaModal', () => {
  beforeEach(() => {
    vi.mocked(api.put).mockReset();
  });

  it('blocks a confirmation mismatch without calling the API', async () => {
    render(<AlterarSenhaModal onClose={() => {}} />);
    await preencher('antiga1', 'novaSenha1', 'outraSenha1');
    expect(screen.getByText('A confirmação não confere com a nova senha.')).toBeInTheDocument();
    expect(api.put).not.toHaveBeenCalled();
  });

  it('blocks a too-short new password', async () => {
    render(<AlterarSenhaModal onClose={() => {}} />);
    await preencher('antiga1', '123', '123');
    expect(screen.getByText('A nova senha deve ter pelo menos 6 caracteres.')).toBeInTheDocument();
    expect(api.put).not.toHaveBeenCalled();
  });

  it('sends the current and new password and confirms success', async () => {
    vi.mocked(api.put).mockResolvedValue({ data: null });
    render(<AlterarSenhaModal onClose={() => {}} />);
    await preencher('antiga1', 'novaSenha1', 'novaSenha1');
    await screen.findByText('Senha alterada. Use a nova senha no próximo login.');
    expect(api.put).toHaveBeenCalledWith('/auth/senha', { senhaAtual: 'antiga1', novaSenha: 'novaSenha1' });
  });

  it('shows the backend error (e.g. wrong current password)', async () => {
    vi.mocked(api.put).mockRejectedValue({ response: { data: { error: 'A senha atual está incorreta.' } } });
    render(<AlterarSenhaModal onClose={() => {}} />);
    await preencher('errada', 'novaSenha1', 'novaSenha1');
    await screen.findByText('A senha atual está incorreta.');
  });
});
