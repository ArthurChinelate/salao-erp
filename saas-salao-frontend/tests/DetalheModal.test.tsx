import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import DetalheModal from '../src/pages/Agenda/DetalheModal';
import { api } from '../src/services/api';
import { useAuth } from '../src/contexts/AuthContext';

vi.mock('../src/services/api', () => ({
  api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() },
}));

vi.mock('../src/contexts/AuthContext', () => ({
  useAuth: vi.fn(),
}));

const agendamento = {
  id: 6,
  inicio: new Date(Date.now() + 3_600_000).toISOString(),
  fim: new Date(Date.now() + 7_200_000).toISOString(),
  valor: '50.00',
  status: 'confirmado',
  origem: 'recepcao',
  cliente: { id: 1, nome: 'Carla Mendes', telefone: '11999990000' },
  servico: { id: 2, nome: 'Escova', categoria: null },
  profissional: { id: 1, nome: 'Ana Ferreira', cor: '#2a78d6' },
  pagamentos: [],
};

const servicos = [
  { id: 2, nome: 'Escova', categoria: null, duracao_minutos: 60, valor: '50.00', tempo_retorno_dias: null, ativo: true },
  { id: 4, nome: 'Esmaltação em Gel', categoria: null, duracao_minutos: 60, valor: '70.00', tempo_retorno_dias: null, ativo: true },
];

const profissionaisPorServico: Record<string, { id: number; nome: string; cor: string }[]> = {
  '/servicos/2/profissionais': [
    { id: 1, nome: 'Ana Ferreira', cor: '#2a78d6' },
    { id: 3, nome: 'Camila Souza', cor: '#1baf7a' },
  ],
  '/servicos/4/profissionais': [{ id: 2, nome: 'Beatriz Costa', cor: '#e8730c' }],
};

describe('DetalheModal — Editar', () => {
  beforeEach(() => {
    vi.mocked(useAuth).mockReturnValue({ usuario: { id: 1, nome: 'Gestora', papel: 'gestor' } } as any);
    vi.mocked(api.put).mockReset();
    vi.mocked(api.get).mockImplementation((url: string) => {
      if (url === '/agendamentos/6') return Promise.resolve({ data: agendamento });
      if (url === '/servicos') return Promise.resolve({ data: servicos });
      return Promise.resolve({ data: profissionaisPorServico[url] ?? [] });
    });
  });

  it('switching to a serviço the current profissional does not perform saves the profissional the dropdown shows', async () => {
    vi.mocked(api.put).mockResolvedValue({ data: {} });
    const onAtualizado = vi.fn();
    render(<DetalheModal agendamentoId={6} onClose={vi.fn()} onAtualizado={onAtualizado} onListaAtualizada={vi.fn()} />);

    await userEvent.click(await screen.findByText('Editar'));
    const [servicoSelect] = await screen.findAllByRole('combobox');
    await screen.findByRole('option', { name: 'Esmaltação em Gel' });
    await userEvent.selectOptions(servicoSelect, '4');
    await screen.findByRole('option', { name: 'Beatriz Costa' });

    expect(screen.getByText(/Novo valor/).textContent).toContain('70,00');

    await userEvent.click(screen.getByText('Salvar'));
    expect(api.put).toHaveBeenCalledWith('/agendamentos/6', { servicoId: 4, profissionalId: 2 });
    expect(onAtualizado).toHaveBeenCalled();
  });

  it('surfaces the backend error message when saving fails', async () => {
    vi.mocked(api.put).mockRejectedValue({ response: { data: { error: 'Este profissional não atende este serviço.' } } });
    render(<DetalheModal agendamentoId={6} onClose={vi.fn()} onAtualizado={vi.fn()} onListaAtualizada={vi.fn()} />);

    await userEvent.click(await screen.findByText('Editar'));
    await screen.findByRole('option', { name: 'Camila Souza' });
    await userEvent.click(screen.getByText('Salvar'));
    await screen.findByText('Este profissional não atende este serviço.');
  });
});

describe('DetalheModal — Excluir agendamento concluído', () => {
  const concluido = { ...agendamento, status: 'concluido' };

  beforeEach(() => {
    vi.mocked(api.post).mockReset();
    vi.mocked(api.get).mockImplementation((url: string) => {
      if (url === '/agendamentos/6') return Promise.resolve({ data: concluido });
      return Promise.resolve({ data: [] });
    });
  });

  it('gestor confirms and deletes; the agenda reloads', async () => {
    vi.mocked(useAuth).mockReturnValue({ usuario: { id: 1, nome: 'Gestora', papel: 'gestor' } } as any);
    vi.mocked(api.post).mockResolvedValue({ data: null });
    const confirmar = vi.spyOn(window, 'confirm').mockReturnValue(true);
    const onAtualizado = vi.fn();
    render(<DetalheModal agendamentoId={6} onClose={vi.fn()} onAtualizado={onAtualizado} onListaAtualizada={vi.fn()} />);

    await userEvent.click(await screen.findByText('Excluir agendamento'));
    expect(confirmar).toHaveBeenCalled();
    expect(api.post).toHaveBeenCalledWith('/agendamentos/6/excluir');
    expect(onAtualizado).toHaveBeenCalled();
    confirmar.mockRestore();
  });

  it('does nothing when the gestor cancels the confirmation', async () => {
    vi.mocked(useAuth).mockReturnValue({ usuario: { id: 1, nome: 'Gestora', papel: 'gestor' } } as any);
    const confirmar = vi.spyOn(window, 'confirm').mockReturnValue(false);
    render(<DetalheModal agendamentoId={6} onClose={vi.fn()} onAtualizado={vi.fn()} onListaAtualizada={vi.fn()} />);

    await userEvent.click(await screen.findByText('Excluir agendamento'));
    expect(api.post).not.toHaveBeenCalled();
    confirmar.mockRestore();
  });

  it('recepção does not see the button', async () => {
    vi.mocked(useAuth).mockReturnValue({ usuario: { id: 2, nome: 'Recepção', papel: 'recepcao' } } as any);
    render(<DetalheModal agendamentoId={6} onClose={vi.fn()} onAtualizado={vi.fn()} onListaAtualizada={vi.fn()} />);

    await screen.findByText('Comanda');
    expect(screen.queryByText('Excluir agendamento')).not.toBeInTheDocument();
  });
});
