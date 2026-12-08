import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import Estoque from '../src/pages/Estoque';
import { api } from '../src/services/api';

vi.mock('../src/services/api', () => ({
  api: { get: vi.fn(), post: vi.fn(), put: vi.fn() },
}));

const produtos = [
  { id: 1, nome: 'Tinta Loiro 7.0', unidade: 'ml', quantidade_atual: '500.00', quantidade_minima: '50.00', ativo: true },
  { id: 2, nome: 'Removedor', unidade: 'un', quantidade_atual: '2.00', quantidade_minima: '5.00', ativo: true },
  { id: 3, nome: 'Esmalte Antigo', unidade: 'un', quantidade_atual: '0.00', quantidade_minima: '1.00', ativo: false },
];

const movimentacoes = [
  {
    id: 10,
    tipo: 'consumo',
    quantidade: -60,
    saldoApos: 440,
    observacao: null,
    criadoEm: '2026-10-07T14:00:00Z',
    produto: { id: 1, nome: 'Tinta Loiro 7.0', unidade: 'ml' },
    usuarioNome: 'Juliana Alves',
    comanda: { id: 7, clienteNome: 'Carla Mendes' },
  },
  {
    id: 9,
    tipo: 'entrada',
    quantidade: 12.5,
    saldoApos: 500,
    observacao: 'Compra — NF 4821',
    criadoEm: '2026-10-06T14:00:00Z',
    produto: { id: 1, nome: 'Tinta Loiro 7.0', unidade: 'ml' },
    usuarioNome: 'Fernanda Lima',
    comanda: null,
  },
];

function mockGets() {
  vi.mocked(api.get).mockImplementation(async (url: string) => {
    if (url === '/estoque') return { data: produtos };
    if (url === '/estoque/movimentacoes') return { data: movimentacoes };
    throw new Error(`unexpected GET ${url}`);
  });
}

const linhaDo = (nome: string) => screen.getByText(nome, { selector: 'p' }).closest('div.p-4') as HTMLElement;

describe('Estoque page', () => {
  beforeEach(() => {
    vi.mocked(api.get).mockReset();
    vi.mocked(api.post).mockReset();
    vi.mocked(api.put).mockReset();
    mockGets();
  });

  it('lists active produtos with formatted saldo, flags low stock and filters by Repor/Inativos', async () => {
    render(<Estoque />);

    await screen.findByText('Removedor', { selector: 'p' });
    expect(screen.getByText('Tinta Loiro 7.0', { selector: 'p' })).toBeInTheDocument();
    expect(screen.getByText(/500 ml em estoque/)).toBeInTheDocument();
    expect(screen.queryByText('Esmalte Antigo', { selector: 'p' })).not.toBeInTheDocument();

    await userEvent.click(screen.getByText('Repor (1)'));
    expect(screen.getByText('Removedor', { selector: 'p' })).toBeInTheDocument();
    expect(screen.queryByText(/500 ml em estoque/)).not.toBeInTheDocument();

    await userEvent.click(screen.getByText('Inativos (1)'));
    expect(screen.getByText('Esmalte Antigo', { selector: 'p' })).toBeInTheDocument();
  });

  it('renders the movimentações history with sign, saldo, author and comanda', async () => {
    render(<Estoque />);

    await screen.findByText('Consumo');
    expect(screen.getByText('−60 ml')).toBeInTheDocument();
    expect(screen.getByText('saldo 440 ml')).toBeInTheDocument();
    expect(screen.getByText('+12,5 ml')).toBeInTheDocument();
    expect(screen.getByText(/Juliana Alves · Comanda de Carla Mendes/)).toBeInTheDocument();
    expect(screen.getByText(/Fernanda Lima · Compra — NF 4821/)).toBeInTheDocument();
  });

  it('filtering the history by produto refetches with produtoId', async () => {
    render(<Estoque />);
    await screen.findByText('Removedor', { selector: 'p' });

    await userEvent.selectOptions(screen.getByLabelText('Filtrar movimentações por produto'), '2');
    expect(api.get).toHaveBeenLastCalledWith('/estoque/movimentacoes', { params: { produtoId: 2 } });
  });

  it('registers an entrada with quantidade and observação, previewing the new saldo', async () => {
    vi.mocked(api.post).mockResolvedValue({ data: {} });
    render(<Estoque />);
    await screen.findByText('Removedor', { selector: 'p' });

    await userEvent.click(within(linhaDo('Removedor')).getByText('Entrada'));
    await userEvent.type(screen.getByLabelText(/Quantidade recebida/), '10');
    expect(screen.getByText('12 un')).toBeInTheDocument(); // 2 + 10
    await userEvent.type(screen.getByLabelText(/Observação/), 'Compra');
    await userEvent.click(screen.getByRole('button', { name: 'Registrar entrada' }));

    expect(api.post).toHaveBeenCalledWith('/estoque/2/movimentacoes', {
      tipo: 'entrada',
      quantidade: 10,
      observacao: 'Compra',
    });
  });

  it('blocks a saída larger than the saldo without calling the API', async () => {
    render(<Estoque />);
    await screen.findByText('Removedor', { selector: 'p' });

    await userEvent.click(within(linhaDo('Removedor')).getByText('Saída'));
    await userEvent.type(screen.getByLabelText(/Quantidade retirada/), '3');
    await userEvent.click(screen.getByRole('button', { name: 'Registrar saída' }));

    expect(screen.getByText(/não pode ser maior que o saldo atual \(2 un\)/)).toBeInTheDocument();
    expect(api.post).not.toHaveBeenCalled();
  });

  it('creating a produto posts the form fields including the quantidade inicial', async () => {
    vi.mocked(api.post).mockResolvedValue({ data: { id: 4 } });
    render(<Estoque />);
    await screen.findByText('Removedor', { selector: 'p' });

    await userEvent.click(screen.getByText('+ Novo produto'));
    await userEvent.type(screen.getByLabelText('Nome'), 'Esmalte');
    const quantidadeInicial = screen.getByLabelText('Quantidade inicial');
    await userEvent.clear(quantidadeInicial);
    await userEvent.type(quantidadeInicial, '30');
    const quantidadeMinima = screen.getByLabelText('Estoque mínimo');
    await userEvent.clear(quantidadeMinima);
    await userEvent.type(quantidadeMinima, '5');
    await userEvent.click(screen.getByText('Cadastrar'));

    expect(api.post).toHaveBeenCalledWith(
      '/estoque',
      expect.objectContaining({ nome: 'Esmalte', unidade: 'un', quantidadeAtual: 30, quantidadeMinima: 5 })
    );
  });

  it('editing a produto does not send the saldo and can deactivate it', async () => {
    vi.mocked(api.put).mockResolvedValue({ data: {} });
    render(<Estoque />);
    await screen.findByText('Removedor', { selector: 'p' });

    await userEvent.click(within(linhaDo('Tinta Loiro 7.0')).getByText('Editar'));
    expect(await screen.findByLabelText('Nome')).toHaveValue('Tinta Loiro 7.0');
    expect(screen.queryByLabelText('Quantidade inicial')).not.toBeInTheDocument();
    expect(screen.getByText(/Saldo atual: 500 ml/)).toBeInTheDocument();

    await userEvent.click(screen.getByText('Produto ativo (desmarcar remove das opções de vínculo com serviços)'));
    await userEvent.click(screen.getByText('Salvar'));

    const payload = vi.mocked(api.put).mock.calls[0][1] as Record<string, unknown>;
    expect(vi.mocked(api.put).mock.calls[0][0]).toBe('/estoque/1');
    expect(payload).toMatchObject({ ativo: false });
    expect(payload).not.toHaveProperty('quantidadeAtual');
  });
});

describe('Estoque — busca', () => {
  beforeEach(() => {
    vi.mocked(api.get).mockReset();
    mockGets();
  });

  it('finds a produto ignoring accents and case', async () => {
    render(<Estoque />);
    await screen.findByText('Removedor', { selector: 'p' });

    await userEvent.type(screen.getByLabelText('Buscar produto'), 'REMOVÉDOR');
    expect(screen.getByText('Removedor', { selector: 'p' })).toBeInTheDocument();
    expect(screen.queryByText('Tinta Loiro 7.0', { selector: 'p' })).not.toBeInTheDocument();
  });

  it('searches the movimentações by cliente da comanda, author or observação', async () => {
    render(<Estoque />);
    await screen.findByText('Consumo');

    await userEvent.type(screen.getByLabelText('Buscar movimentação'), 'carla');
    expect(screen.getByText('Consumo')).toBeInTheDocument();
    expect(screen.queryByText('+12,5 ml')).not.toBeInTheDocument();

    await userEvent.clear(screen.getByLabelText('Buscar movimentação'));
    await userEvent.type(screen.getByLabelText('Buscar movimentação'), 'nf 4821');
    expect(screen.getByText('+12,5 ml')).toBeInTheDocument();
    expect(screen.queryByText('−60 ml')).not.toBeInTheDocument();

    await userEvent.type(screen.getByLabelText('Buscar movimentação'), 'xyz');
    expect(screen.getByText('Nenhuma movimentação encontrada.')).toBeInTheDocument();
  });
});
