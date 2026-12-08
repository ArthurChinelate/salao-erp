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
  api: { get: vi.fn(), post: vi.fn(), put: vi.fn() },
}));

// Corte R$80 (Ana, 40%) + Escova R$30 (Bia, 50%); a desconto is set or not.
let desconto: { tipo: 'percentual' | 'valor'; valor: string; total: string } | null;
// The Corte's own desconto (this serviço only).
let descontoCorte: { tipo: 'percentual' | 'valor'; valor: string; total: string } | null;

function comandaDetalhe() {
  const total = desconto ? Number(desconto.total) : 0;
  const partes = desconto ? [(total * 80) / 110, (total * 30) / 110] : [0, 0];
  return {
    id: 5,
    status: 'aberta',
    subtotal: '110.00',
    desconto,
    valorTotal: (110 - total).toFixed(2),
    abertaEm: '2026-11-03T10:00:00.000Z',
    fechadaEm: null,
    cliente: { id: 1, nome: 'Cliente Teste' },
    agendamentoId: 99,
    agendadoPara: '2026-11-03T13:00:00.000Z',
    agendamento: { id: 99, inicio: '2026-11-03T13:00:00.000Z', fim: '2026-11-03T14:00:00.000Z', status: 'confirmado' },
    itens: [
      {
        id: 1, valor: '80.00', desconto: (partes[0] + Number(descontoCorte?.total ?? 0)).toFixed(2), semProdutos: false,
        descontoProprio: descontoCorte,
        servico: { id: 11, nome: 'Corte', sobConsulta: false },
        profissional: { id: 20, nome: 'Ana', comissaoPercentual: '40.00' },
        produtos: [], comissao: null,
      },
      {
        id: 2, valor: '30.00', desconto: partes[1].toFixed(2), semProdutos: false, descontoProprio: null,
        servico: { id: 12, nome: 'Escova', sobConsulta: false },
        profissional: { id: 21, nome: 'Bia', comissaoPercentual: '50.00' },
        produtos: [], comissao: null,
      },
    ],
    pagamento: null,
  };
}

describe('ComandaPanel — desconto', () => {
  beforeEach(() => {
    desconto = null;
    descontoCorte = null;
    vi.mocked(api.get).mockReset();
    vi.mocked(api.put).mockReset();
    vi.mocked(api.get).mockImplementation((url: string) =>
      Promise.resolve({ data: url === '/comandas/5' ? comandaDetalhe() : [] })
    );
    vi.mocked(api.put).mockImplementation((url: string, corpo?: any) => {
      if (url === '/comandas/5/itens/1/desconto') {
        descontoCorte = corpo.tipo ? { tipo: corpo.tipo, valor: corpo.valor.toFixed(2), total: (80 * corpo.valor / 100).toFixed(2) } : null;
        return Promise.resolve({ data: { ok: true } });
      }
      desconto = corpo.tipo ? { tipo: corpo.tipo, valor: corpo.valor.toFixed(2), total: (110 * corpo.valor / 100).toFixed(2) } : null;
      return Promise.resolve({ data: { ok: true } });
    });
  });

  it('applies a % desconto: shows subtotal, desconto and the new total, and commissions on the discounted valor', async () => {
    render(<ComandaPanel comandaId={5} />);
    await screen.findByText('Corte');
    expect(screen.getByText(/Comissão de Ana: 40% · R\$\s?32,00/)).toBeInTheDocument();

    await userEvent.type(screen.getByLabelText('Desconto em %'), '10');
    await userEvent.click(screen.getByText('Aplicar'));

    expect(api.put).toHaveBeenCalledWith('/comandas/5/desconto', { tipo: 'percentual', valor: 10 });
    await waitFor(() => expect(screen.getByText('Desconto na comanda (10%)')).toBeInTheDocument());
    expect(screen.getByText(/− R\$\s?11,00/)).toBeInTheDocument();
    expect(screen.getByText('Subtotal')).toBeInTheDocument();
    expect(screen.getByText(/Comissão de Ana: 40% de R\$\s?72,00 \(desconto de R\$\s?8,00\) · R\$\s?28,80/)).toBeInTheDocument();
    expect(screen.getByText(/Comissão de Bia: 50% de R\$\s?27,00 \(desconto de R\$\s?3,00\) · R\$\s?13,50/)).toBeInTheDocument();
    expect(screen.getByText(/Confirmo que o cliente pagou/).textContent).toMatch(/R\$\s?99,00/);
  });

  it('a R$ desconto can be picked, and an existing desconto removed', async () => {
    desconto = { tipo: 'percentual', valor: '10.00', total: '11.00' };
    render(<ComandaPanel comandaId={5} />);
    await screen.findByText('Desconto na comanda (10%)');
    expect(screen.getByLabelText('Desconto em %')).toHaveValue('10');

    await userEvent.click(screen.getByText('R$'));
    const campo = screen.getByLabelText('Desconto em R$');
    await userEvent.clear(campo);
    await userEvent.type(campo, '15,50');
    await userEvent.click(screen.getByText('Atualizar'));
    expect(api.put).toHaveBeenCalledWith('/comandas/5/desconto', { tipo: 'valor', valor: 15.5 });

    await userEvent.click(await screen.findByText('Remover desconto'));
    expect(api.put).toHaveBeenLastCalledWith('/comandas/5/desconto', { tipo: null });
    await waitFor(() => expect(screen.queryByText('Subtotal')).not.toBeInTheDocument());
  });

  it('a desconto on one serviço only shows on that item and its commission', async () => {
    render(<ComandaPanel comandaId={5} />);
    await screen.findByText('Corte');
    const botoes = screen.getAllByText('+ desconto neste serviço');
    expect(botoes).toHaveLength(2);
    await userEvent.click(botoes[0]);

    await userEvent.type(screen.getByLabelText('Desconto em % em Corte'), '25');
    // The serviço's editor comes before the comanda's own.
    await userEvent.click(screen.getAllByText('Aplicar')[0]);
    expect(api.put).toHaveBeenCalledWith('/comandas/5/itens/1/desconto', { tipo: 'percentual', valor: 25 });

    await waitFor(() => expect(screen.getByText(/Desconto neste serviço \(25%\): − R\$\s?20,00/)).toBeInTheDocument());
    expect(screen.getByText(/Comissão de Ana: 40% de R\$\s?60,00 \(desconto de R\$\s?20,00\) · R\$\s?24,00/)).toBeInTheDocument();
    expect(screen.getByText(/Comissão de Bia: 50% · R\$\s?15,00/)).toBeInTheDocument();

    // The editor closes once applied; reopen it to remove.
    await userEvent.click(screen.getByText('Alterar desconto deste serviço'));
    await userEvent.click(screen.getByText('Remover desconto'));
    expect(api.put).toHaveBeenLastCalledWith('/comandas/5/itens/1/desconto', { tipo: null });
    await waitFor(() => expect(screen.queryByText(/Desconto neste serviço/)).not.toBeInTheDocument());
  });
});
