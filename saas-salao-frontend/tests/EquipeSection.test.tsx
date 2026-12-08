import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import EquipeSection from '../src/pages/Configuracoes/EquipeSection';
import { api } from '../src/services/api';

vi.mock('../src/services/api', () => ({
  api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() },
}));

const membros = [
  { id: 1, nome: 'Ana Ferreira', email: 'ana@teste.com', papel: 'gestor', ativo: true, profissionalId: null, cor: null, comissaoPercentual: null },
  {
    id: 2,
    nome: 'Camila Souza',
    email: 'camila@teste.com',
    papel: 'profissional',
    ativo: false,
    profissionalId: 9,
    cor: '#f472b6',
    comissaoPercentual: 40,
  },
];

describe('EquipeSection', () => {
  beforeEach(() => {
    vi.mocked(api.get).mockReset();
    vi.mocked(api.post).mockReset();
    vi.mocked(api.put).mockReset();
    vi.mocked(api.delete).mockReset();
  });

  it('lists members with papel and status', async () => {
    vi.mocked(api.get).mockResolvedValue({ data: membros });
    render(<EquipeSection />);

    await screen.findByText('Ana Ferreira');
    expect(screen.getByText('Camila Souza')).toBeInTheDocument();
    expect(screen.getByText('Inativo')).toBeInTheDocument();
    expect(screen.getByText('Ativo')).toBeInTheDocument();
  });

  it('creating a member shows the generated temporary password', async () => {
    vi.mocked(api.get).mockResolvedValue({ data: membros });
    vi.mocked(api.post).mockResolvedValue({ data: { id: 3, senhaTemporaria: 'ab12CD34' } });
    render(<EquipeSection />);

    await screen.findByText('Ana Ferreira');
    await userEvent.click(screen.getByText('+ Novo membro'));

    await userEvent.type(screen.getByText('Nome').parentElement!.querySelector('input')!, 'Beatriz Lima');
    await userEvent.type(screen.getByText('E-mail').parentElement!.querySelector('input')!, 'beatriz@teste.com');
    await userEvent.click(screen.getByText('Criar conta'));

    await screen.findByText('ab12CD34');
    expect(api.post).toHaveBeenCalledWith('/equipe', expect.objectContaining({ nome: 'Beatriz Lima', email: 'beatriz@teste.com' }));
  });

  it('clicking a member opens the edit modal with ativo toggle', async () => {
    vi.mocked(api.get).mockResolvedValue({ data: membros });
    render(<EquipeSection />);

    await screen.findByText('Camila Souza');
    await userEvent.click(screen.getByText('Camila Souza'));

    await screen.findByText('Conta ativa (desmarcar bloqueia o login)');
    expect(screen.getByText('Gerar nova senha')).toBeInTheDocument();
  });

  it('gestor can set a chosen password for a member', async () => {
    vi.mocked(api.get).mockResolvedValue({ data: membros });
    vi.mocked(api.put).mockResolvedValue({ data: { senhaTemporaria: 'escolhida9' } });
    render(<EquipeSection />);

    await screen.findByText('Camila Souza');
    await userEvent.click(screen.getByText('Camila Souza'));
    await userEvent.type(await screen.findByLabelText(/Nova senha/), 'escolhida9');
    await userEvent.click(screen.getByText('Definir esta senha'));

    await screen.findByText('Senha redefinida');
    expect(api.put).toHaveBeenCalledWith('/equipe/2/redefinir-senha', { novaSenha: 'escolhida9' });
  });

  it('only profissionais get "Remover profissional"', async () => {
    vi.mocked(api.get).mockResolvedValue({ data: membros });
    render(<EquipeSection />);

    await userEvent.click(await screen.findByText('Ana Ferreira'));
    await screen.findByText('Gerar nova senha');
    expect(screen.queryByText('Remover profissional')).not.toBeInTheDocument();
  });

  it('removing a profissional asks to confirm, then reports pending comissões', async () => {
    vi.mocked(api.get).mockResolvedValue({ data: membros });
    vi.mocked(api.delete).mockResolvedValue({ data: { resultado: 'arquivado', comissoesPendentes: 120 } });
    render(<EquipeSection />);

    await userEvent.click(await screen.findByText('Camila Souza'));
    await userEvent.click(await screen.findByText('Remover profissional'));
    expect(api.delete).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Remover' }));

    await screen.findByText('Camila Souza foi removido(a)');
    expect(api.delete).toHaveBeenCalledWith('/equipe/2');
    expect(screen.getByText(/R\$\s?120,00 em comissões pendentes/)).toBeInTheDocument();
  });

  it('shows the upcoming agendamentos that block a removal', async () => {
    vi.mocked(api.get).mockResolvedValue({ data: membros });
    vi.mocked(api.delete).mockRejectedValue({
      response: {
        status: 409,
        data: {
          error: 'Este profissional ainda tem 1 agendamento marcado. Passe-o para outro profissional ou cancele antes de remover.',
          agendamentosFuturos: [{ id: 5, inicio: '2026-11-10T13:00:00.000Z', cliente: 'Renata Alves' }],
        },
      },
    });
    render(<EquipeSection />);

    await userEvent.click(await screen.findByText('Camila Souza'));
    await userEvent.click(await screen.findByText('Remover profissional'));
    await userEvent.click(screen.getByRole('button', { name: 'Remover' }));

    await screen.findByText(/ainda tem 1 agendamento marcado/);
    expect(screen.getByText(/Renata Alves/)).toBeInTheDocument();
  });
});
