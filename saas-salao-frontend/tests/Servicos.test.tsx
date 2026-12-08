import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import Servicos from '../src/pages/Servicos';
import { api } from '../src/services/api';
import { useAuth } from '../src/contexts/AuthContext';

vi.mock('../src/services/api', () => ({
  api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() },
}));

vi.mock('../src/contexts/AuthContext', () => ({
  useAuth: vi.fn(),
}));

const comoPapel = (papel: 'gestor' | 'recepcao') =>
  vi.mocked(useAuth).mockReturnValue({
    usuario: { id: 1, nome: 'Teste', papel },
    loading: false,
    login: vi.fn(),
    logout: vi.fn(),
  });

const servicos = [
  { id: 1, nome: 'Corte', nome_mostra: 'Corte', nome_consulta: 'Corte', categoria: 'Cabelo', duracao_minutos: 30, valor: '50.00', tempo_retorno_dias: 30, ativo: true },
  { id: 3, nome: 'Coloração', nome_mostra: 'Coloração', nome_consulta: 'Coloração', categoria: 'Química', duracao_minutos: 90, valor: '150.00', tempo_retorno_dias: 45, ativo: true },
  { id: 2, nome: 'Escova modelada', nome_mostra: 'Escova modelada', nome_consulta: 'Escova', categoria: 'Cabelo', duracao_minutos: 45, valor: '40.00', tempo_retorno_dias: null, ativo: false },
];

const profissionais = [{ id: 9, nome: 'Ana Ferreira', cor: '#f472b6' }];
const produtosEstoque = [{ id: 4, nome: 'Tinta X', unidade: 'ml', quantidade_atual: '500.00', quantidade_minima: '50.00', ativo: true }];

describe('Servicos', () => {
  beforeEach(() => {
    vi.mocked(api.get).mockReset();
    vi.mocked(api.post).mockReset();
    vi.mocked(api.put).mockReset();
    vi.mocked(api.delete).mockReset();
    comoPapel('gestor');
  });

  it('lists serviços with valor and status', async () => {
    vi.mocked(api.get).mockResolvedValue({ data: servicos });
    render(<Servicos />);

    await screen.findByText('Corte');
    expect(screen.getByText('R$ 50,00')).toBeInTheDocument();
    expect(screen.getByText('Inativo')).toBeInTheDocument();
    // Only the nome de mostra shows, never the nome de consulta.
    expect(screen.getByText('Escova modelada')).toBeInTheDocument();
    expect(screen.queryByText('Escova')).not.toBeInTheDocument();
  });

  it('search matches either name, ignoring case and accents', async () => {
    vi.mocked(api.get).mockResolvedValue({ data: servicos });
    render(<Servicos />);

    await screen.findByText('Corte');
    await userEvent.type(screen.getByLabelText('Buscar serviço'), 'COLORACAO');
    expect(screen.getByText('Coloração')).toBeInTheDocument();
    expect(screen.queryByText('Corte')).not.toBeInTheDocument();
    expect(screen.getByText('1 de 3')).toBeInTheDocument();

    // "modelada" is only in the nome de mostra, "escova" in both.
    await userEvent.clear(screen.getByLabelText('Buscar serviço'));
    await userEvent.type(screen.getByLabelText('Buscar serviço'), 'modelada');
    expect(screen.getByText('Escova modelada')).toBeInTheDocument();
    expect(screen.getByText('1 de 3')).toBeInTheDocument();

    await userEvent.clear(screen.getByLabelText('Buscar serviço'));
    await userEvent.type(screen.getByLabelText('Buscar serviço'), 'xyz');
    expect(screen.getByText('Nenhum serviço encontrado.')).toBeInTheDocument();
  });

  it('filters by categoria', async () => {
    vi.mocked(api.get).mockResolvedValue({ data: servicos });
    render(<Servicos />);

    await screen.findByText('Corte');
    await userEvent.selectOptions(screen.getByLabelText('Filtrar por categoria'), 'Química');
    expect(screen.getByText('Coloração')).toBeInTheDocument();
    expect(screen.queryByText('Corte')).not.toBeInTheDocument();
    expect(screen.queryByText('Escova modelada')).not.toBeInTheDocument();
  });

  it('creating a serviço posts both names, the nome de consulta following the nome de mostra by default', async () => {
    vi.mocked(api.get).mockResolvedValue({ data: servicos });
    vi.mocked(api.post).mockResolvedValue({ data: { id: 3 } });
    render(<Servicos />);

    await screen.findByText('Corte');
    await userEvent.click(screen.getByText('+ Novo serviço'));

    await userEvent.type(screen.getByText('Nome de mostra').parentElement!.querySelector('input')!, 'Manicure');
    const numeroInputs = screen.getAllByRole('spinbutton');
    await userEvent.clear(numeroInputs[0]);
    await userEvent.type(numeroInputs[0], '20');
    await userEvent.clear(numeroInputs[1]);
    await userEvent.type(numeroInputs[1], '35');
    await userEvent.click(screen.getByText('Cadastrar'));

    expect(api.post).toHaveBeenCalledWith(
      '/servicos',
      expect.objectContaining({ nomeMostra: 'Manicure', nomeConsulta: 'Manicure', duracaoMinutos: 20, valor: 35 })
    );
  });

  it('removing a serviço asks for confirmation, then deletes it', async () => {
    vi.mocked(api.get).mockResolvedValue({ data: servicos });
    vi.mocked(api.delete).mockResolvedValue({ data: { resultado: 'arquivado' } });
    render(<Servicos />);

    await userEvent.click(await screen.findByText('Corte'));
    await userEvent.click(screen.getByText('Remover serviço'));
    expect(api.delete).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Remover' }));

    expect(api.delete).toHaveBeenCalledWith('/servicos/1');
  });

  it('editing a serviço loads its profissionais habilitados', async () => {
    vi.mocked(api.get).mockImplementation((url: string) => {
      if (url === '/servicos') return Promise.resolve({ data: servicos });
      if (url === '/profissionais') return Promise.resolve({ data: profissionais });
      if (url === '/servicos/1/profissionais') return Promise.resolve({ data: [{ id: 9 }] });
      return Promise.resolve({ data: [] });
    });
    render(<Servicos />);

    await screen.findByText('Corte');
    await userEvent.click(screen.getByText('Corte'));

    await screen.findByText('Profissionais habilitados');
    expect(await screen.findByText('Ana Ferreira')).toBeInTheDocument();
    expect(screen.getByText('Serviço ativo (desmarcar remove das opções de agendamento)')).toBeInTheDocument();
  });

  it('editing a serviço loads and saves its produtos do estoque consumidos', async () => {
    vi.mocked(api.get).mockImplementation((url: string) => {
      if (url === '/servicos') return Promise.resolve({ data: servicos });
      if (url === '/estoque') return Promise.resolve({ data: produtosEstoque });
      if (url === '/servicos/1/produtos') return Promise.resolve({ data: [{ id: 4, nome: 'Tinta X', unidade: 'ml', quantidade_consumida: '60.00' }] });
      return Promise.resolve({ data: [] });
    });
    vi.mocked(api.put).mockResolvedValue({ data: {} });
    render(<Servicos />);

    await screen.findByText('Corte');
    await userEvent.click(screen.getByText('Corte'));

    await screen.findByText('Produtos do estoque consumidos');
    const checkbox = await screen.findByRole('checkbox', { name: /Tinta X/ });
    expect(checkbox).toBeChecked();

    await userEvent.click(screen.getByText('Salvar'));

    expect(api.put).toHaveBeenCalledWith('/servicos/1/produtos', {
      produtos: [{ produtoId: 4, quantidadeConsumida: 60 }],
    });
  });

  it('recepção sees the catálogo read-only: no Novo, no Salvar, no Remover, fields disabled', async () => {
    comoPapel('recepcao');
    vi.mocked(api.get).mockImplementation(async (url: string) => {
      if (url === '/profissionais') return { data: profissionais };
      if (url === '/estoque') return { data: produtosEstoque };
      if (url === '/servicos/1/profissionais') return { data: [{ id: 9 }] };
      if (url === '/servicos/1/produtos') return { data: [] };
      return { data: servicos };
    });
    render(<Servicos />);

    await screen.findByText('Corte');
    expect(screen.queryByText('+ Novo serviço')).not.toBeInTheDocument();

    await userEvent.click(screen.getByText('Corte'));
    await screen.findByText('Ana Ferreira');
    expect(screen.getAllByText(/Somente leitura/).length).toBeGreaterThan(0);
    for (const campo of screen.getAllByDisplayValue('Corte')) expect(campo).toBeDisabled();
    expect(screen.getByRole('checkbox', { name: /Ana Ferreira/ })).toBeDisabled();
    expect(screen.queryByText('Salvar')).not.toBeInTheDocument();
    expect(screen.queryByText('Remover serviço')).not.toBeInTheDocument();
    expect(api.put).not.toHaveBeenCalled();
    expect(api.post).not.toHaveBeenCalled();
    expect(api.delete).not.toHaveBeenCalled();
  });
});
