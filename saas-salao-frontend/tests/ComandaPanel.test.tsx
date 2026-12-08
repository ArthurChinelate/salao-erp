import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import ComandaPanel from '../src/pages/Agenda/ComandaPanel';
import { api } from '../src/services/api';

// Comissão is only shown to the gestor (and only sent to them by the API).
let papel: 'gestor' | 'recepcao' = 'gestor';
vi.mock('../src/contexts/AuthContext', () => ({
  useAuth: () => ({ usuario: { id: 1, nome: 'Equipe', papel } }),
}));

vi.mock('../src/services/api', () => ({
  api: { get: vi.fn(), post: vi.fn() },
}));

const COMANDA_ID = 5;
const SERVICO_ID = 11;
const PROFISSIONAL_ID = 20;

let comandaStatus: 'nenhuma' | 'aberta' | 'fechada';
let semProdutosAoFechar = false;

function comandaDetalhe() {
  return {
    id: COMANDA_ID,
    status: comandaStatus === 'fechada' ? 'fechada' : 'aberta',
    valorTotal: '80.00',
    abertaEm: '2026-08-17T10:00:00.000Z',
    fechadaEm: comandaStatus === 'fechada' ? '2026-08-17T10:30:00.000Z' : null,
    cliente: { id: 1, nome: 'Cliente Teste' },
    agendamentoId: 99,
    agendadoPara: '2026-08-17T13:00:00.000Z',
    agendamento: { id: 99, inicio: '2026-08-17T13:00:00.000Z', fim: '2026-08-17T13:30:00.000Z', status: 'confirmado' },
    itens: [
      {
        id: 1,
        valor: '80.00',
        semProdutos: comandaStatus === 'fechada' ? semProdutosAoFechar : false,
        servico: { id: SERVICO_ID, nome: 'Corte' },
        profissional: { id: PROFISSIONAL_ID, nome: 'Ana', comissaoPercentual: '40.00' },
        produtos:
          comandaStatus === 'fechada' && semProdutosAoFechar
            ? []
            : [{ id: 30, nome: 'Shampoo', unidade: 'ml', quantidadeConsumida: '15.00' }],
        comissao: comandaStatus === 'fechada' ? { valor: '32.00', percentual: '40.00' } : null,
      },
    ],
    pagamento:
      comandaStatus === 'fechada'
        ? { forma: 'dinheiro', valor: '80.00', status: 'confirmado' as const, registrado_em: '2026-08-17T10:30:00.000Z', validado_em: null }
        : null,
  };
}

function configurarMocks() {
  vi.mocked(api.get).mockImplementation((url: string) => {
    if (url === '/comandas') {
      return Promise.resolve({ data: comandaStatus === 'nenhuma' ? [] : [{ id: COMANDA_ID }] });
    }
    if (url === `/comandas/${COMANDA_ID}`) {
      return Promise.resolve({ data: comandaDetalhe() });
    }
    if (url === '/servicos') {
      return Promise.resolve({
        data: [{ id: SERVICO_ID, nome: 'Escova', categoria: null, duracao_minutos: 30, valor: '30.00', tempo_retorno_dias: null, ativo: true }],
      });
    }
    if (url === '/estoque') {
      return Promise.resolve({
        data: [
          { id: 30, nome: 'Shampoo', unidade: 'ml', quantidade_atual: '500.00', quantidade_minima: '50.00', ativo: true },
          { id: 31, nome: 'Máscara', unidade: 'g', quantidade_atual: '200.00', quantidade_minima: '20.00', ativo: true },
        ],
      });
    }
    if (url === `/servicos/${SERVICO_ID}/profissionais`) {
      return Promise.resolve({ data: [{ id: PROFISSIONAL_ID, nome: 'Ana', cor: '#000' }] });
    }
    return Promise.resolve({ data: [] });
  });

  vi.mocked(api.post).mockImplementation((url: string) => {
    if (url === '/comandas') comandaStatus = 'aberta';
    if (url === `/comandas/${COMANDA_ID}/fechar`) comandaStatus = 'fechada';
    return Promise.resolve({ data: {} });
  });
}

describe('ComandaPanel', () => {
  beforeEach(() => {
    papel = 'gestor';
    semProdutosAoFechar = false;
    vi.mocked(api.get).mockReset();
    vi.mocked(api.post).mockReset();
  });

  it('offers to open a comanda when none exists yet, then shows it once opened', async () => {
    comandaStatus = 'nenhuma';
    configurarMocks();
    render(<ComandaPanel agendamentoId={99} />);

    await screen.findByText('Abrir comanda');
    await userEvent.click(screen.getByText('Abrir comanda'));

    expect(api.post).toHaveBeenCalledWith('/comandas', { agendamentoId: 99 });
    await waitFor(() => expect(screen.getByText('Corte')).toBeInTheDocument());
    expect(screen.getByText('Aberta')).toBeInTheDocument();
    // The serviço's default produto comes pre-filled, editable.
    expect(screen.getByLabelText('Quantidade usada')).toHaveValue('15');
    expect(screen.getByText(/Comissão de Ana: 40% · R\$\s?32,00/)).toBeInTheDocument();
  });

  it('closing requires confirming the price paid, then sends the confirmed produtos and total', async () => {
    comandaStatus = 'aberta';
    configurarMocks();
    const onFechada = vi.fn();
    render(<ComandaPanel agendamentoId={99} onFechada={onFechada} />);

    await screen.findByText('Corte');
    expect(screen.getByText('dinheiro')).toBeDisabled();
    expect(screen.getByText('Confirme o valor pago pelo cliente.')).toBeInTheDocument();

    const quantidade = screen.getByLabelText('Quantidade usada');
    await userEvent.clear(quantidade);
    await userEvent.type(quantidade, '20');
    await userEvent.click(screen.getByLabelText(/Confirmo que o cliente pagou/));
    await userEvent.click(screen.getByText('dinheiro'));

    expect(api.post).toHaveBeenCalledWith(`/comandas/${COMANDA_ID}/fechar`, {
      forma: 'dinheiro',
      valorConfirmado: 80,
      itens: [{ itemId: 1, semProdutos: false, produtos: [{ produtoId: 30, quantidade: 20 }] }],
    });
    await waitFor(() => expect(onFechada).toHaveBeenCalledOnce());
  });

  it('blocks closing an item with no produtos until "Nenhum produto usado" is ticked', async () => {
    comandaStatus = 'aberta';
    semProdutosAoFechar = true;
    configurarMocks();
    render(<ComandaPanel agendamentoId={99} />);

    await screen.findByText('Corte');
    await userEvent.click(screen.getByLabelText('Remover produto'));
    await userEvent.click(screen.getByLabelText(/Confirmo que o cliente pagou/));
    expect(screen.getByText(/Informe os produtos usados em "Corte"/)).toBeInTheDocument();
    expect(screen.getByText('pix')).toBeDisabled();

    await userEvent.click(screen.getByLabelText('Nenhum produto usado'));
    expect(screen.getByText('pix')).toBeEnabled();
    await userEvent.click(screen.getByText('pix'));

    expect(api.post).toHaveBeenCalledWith(`/comandas/${COMANDA_ID}/fechar`, {
      forma: 'pix',
      valorConfirmado: 80,
      itens: [{ itemId: 1, semProdutos: true, produtos: [] }],
    });
    await screen.findByText('Fechada');
    expect(screen.getByText('Nenhum produto usado')).toBeInTheDocument();
  });

  it('shows the backend error when fechar is refused', async () => {
    comandaStatus = 'aberta';
    configurarMocks();
    vi.mocked(api.post).mockRejectedValueOnce({ response: { data: { error: 'O valor confirmado não confere.' } } });
    render(<ComandaPanel agendamentoId={99} />);

    await screen.findByText('Corte');
    await userEvent.click(screen.getByLabelText(/Confirmo que o cliente pagou/));
    await userEvent.click(screen.getByText('cartao'));
    expect(await screen.findByText('O valor confirmado não confere.')).toBeInTheDocument();
  });

  it('shows a read-only summary for an already-closed comanda', async () => {
    comandaStatus = 'fechada';
    configurarMocks();
    render(<ComandaPanel agendamentoId={99} />);

    await screen.findByText('Fechada');
    expect(screen.getByText(/Confirmado/)).toBeInTheDocument();
    expect(screen.queryByText('Fechar com')).not.toBeInTheDocument();
    // The full record of the atendimento.
    expect(screen.getByText('Cliente Teste')).toBeInTheDocument();
    expect(screen.getByText(/Agosto de 2026 às/i)).toBeInTheDocument();
    expect(screen.getByText('Produtos usados: Shampoo (15ml)')).toBeInTheDocument();
    expect(screen.getByText(/Comissão de Ana: 40% · R\$\s?32,00/)).toBeInTheDocument();
    expect(screen.getByText(/R\$\s?80,00 pago via/)).toBeInTheDocument();
  });

  it('shows recepção no comissão, on an open or a closed comanda', async () => {
    papel = 'recepcao';
    // What the API sends recepção: no comissaoPercentual, no comissao.
    const semComissao = () => {
      const c = comandaDetalhe();
      return {
        ...c,
        itens: c.itens.map(({ comissao: _c, profissional: { comissaoPercentual: _p, ...profissional }, ...item }) => ({
          ...item,
          profissional,
        })),
      };
    };
    for (const status of ['aberta', 'fechada'] as const) {
      comandaStatus = status;
      configurarMocks();
      const getPadrao = vi.mocked(api.get).getMockImplementation()!;
      vi.mocked(api.get).mockImplementation((url: string) =>
        url === `/comandas/${COMANDA_ID}` ? Promise.resolve({ data: semComissao() }) : getPadrao(url)
      );
      const { unmount } = render(<ComandaPanel agendamentoId={99} />);
      await screen.findByText('Cliente Teste');
      expect(screen.getByText('Corte')).toBeInTheDocument();
      expect(screen.queryByText(/comiss/i)).not.toBeInTheDocument();
      unmount();
    }
  });
});
