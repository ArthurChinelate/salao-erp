import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import Financeiro from '../src/pages/Financeiro';
import { api } from '../src/services/api';
import { useAuth } from '../src/contexts/AuthContext';

vi.mock('../src/services/api', () => ({
  api: { get: vi.fn(), put: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() },
}));

vi.mock('../src/contexts/AuthContext', () => ({
  useAuth: vi.fn(),
}));

const agora = new Date().toISOString();

const comandaAberta = {
  id: 1, status: 'aberta', valorTotal: '50.00', abertaEm: agora, fechadaEm: null,
  cliente: { id: 9, nome: 'Carla Souza' }, agendamentoId: 3, pagamento: null,
};
const comandasFechadas = [
  { id: 2, status: 'fechada', valorTotal: '120.00', abertaEm: agora, fechadaEm: agora,
    cliente: { id: 10, nome: 'Bruna Lima' }, agendamentoId: 4, pagamento: { forma: 'pix', status: 'aguardando_validacao' } },
  { id: 3, status: 'fechada', valorTotal: '80.00', abertaEm: agora, fechadaEm: agora,
    cliente: { id: 11, nome: 'Diana Reis' }, agendamentoId: 5, pagamento: { forma: 'dinheiro', status: 'confirmado' } },
];
const registros = [
  { id: 20, tipo: 'fechamento', forma: 'pix', valor: '120.00', status: 'aguardando_validacao',
    registradoEm: agora, validadoEm: null, cliente: { nome: 'Bruna Lima', origem: 'comanda', id: 2 } },
  { id: 21, tipo: 'sinal', forma: 'dinheiro', valor: '30.00', status: 'confirmado',
    registradoEm: agora, validadoEm: agora, cliente: { nome: 'Elisa Prado', origem: 'agendamento', id: 6 } },
];

function renderEm(caminho: string, papel: 'gestor' | 'recepcao' | 'profissional' = 'recepcao') {
  vi.mocked(useAuth).mockReturnValue({
    usuario: { id: 1, nome: 'Teste', papel },
    loading: false,
    login: vi.fn(),
    logout: vi.fn(),
  });
  return render(
    <MemoryRouter initialEntries={[caminho]}>
      <Routes>
        <Route path="/financeiro" element={<Financeiro />} />
        <Route path="/receita" element={<p>Meus repasses</p>} />
      </Routes>
    </MemoryRouter>
  );
}

describe('Financeiro', () => {
  beforeEach(() => {
    vi.mocked(api.get).mockReset();
    vi.mocked(api.put).mockReset();
    vi.mocked(api.get).mockImplementation(async (url: string, config?: { params?: Record<string, unknown> }) => {
      if (url === '/receita') return { data: { papel: 'recepcao', receita: 0, comissoes: [] } };
      if (url === '/comandas') return { data: config?.params?.status === 'aberta' ? [comandaAberta] : comandasFechadas };
      if (url === '/pagamentos') return { data: registros };
      throw new Error(`unexpected GET ${url}`);
    });
  });

  it('opens on Receita e comissões and switches to the other abas', async () => {
    renderEm('/financeiro');
    await screen.findByText('Receita do mês');

    await userEvent.click(screen.getByRole('tab', { name: 'Registros de pagamento' }));
    await screen.findByText('Elisa Prado');
  });

  it('Fechamentos lists pendentes and totals the period per forma', async () => {
    renderEm('/financeiro?aba=fechamentos');

    await screen.findByText('Carla Souza');
    expect(screen.getByText('Fechar comanda')).toBeInTheDocument();
    await screen.findByText('Bruna Lima');
    expect(screen.getByText('R$ 200,00')).toBeInTheDocument();
    expect(screen.getByText('1 aguardando validação')).toBeInTheDocument();

    const chamadaFechadas = vi.mocked(api.get).mock.calls.find(([url, c]) => url === '/comandas' && c?.params?.status === 'fechada');
    expect(chamadaFechadas?.[1]?.params).toHaveProperty('de');
    expect(chamadaFechadas?.[1]?.params).toHaveProperty('ate');
  });

  it('Registros de pagamento validates a pending PIX and refetches', async () => {
    vi.mocked(api.put).mockResolvedValue({ data: null });
    renderEm('/financeiro?aba=pagamentos');

    await userEvent.click(await screen.findByText('Validar PIX'));
    expect(api.put).toHaveBeenCalledWith('/pagamentos/20/validar');
    await waitFor(() => expect(vi.mocked(api.get).mock.calls.filter(([url]) => url === '/pagamentos')).toHaveLength(2));
  });

  it('opens Receita on Este mês (whole calendar month) and the caixa abas on Hoje', async () => {
    renderEm('/financeiro');
    await screen.findByText('Receita do mês');
    expect(screen.getByRole('combobox', { name: 'Período' })).toHaveValue('mes');
    const [, config] = vi.mocked(api.get).mock.calls.find(([url]) => url === '/receita')!;
    const agoraLocal = new Date();
    expect(config?.params).toEqual({
      de: new Date(agoraLocal.getFullYear(), agoraLocal.getMonth(), 1).toISOString(),
      ate: new Date(agoraLocal.getFullYear(), agoraLocal.getMonth() + 1, 1).toISOString(),
    });

    await userEvent.click(screen.getByRole('tab', { name: 'Fechamentos' }));
    await screen.findByText('Bruna Lima');
    expect(screen.getByRole('combobox', { name: 'Período' })).toHaveValue('hoje');
  });

  it('Todo o período drops the date filters everywhere and keeps the choice across abas', async () => {
    renderEm('/financeiro?aba=fechamentos');
    await screen.findByText('Bruna Lima');
    vi.mocked(api.get).mockClear();

    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Período' }), 'todo');
    await screen.findByText('Todos os fechamentos');
    await screen.findByText('Todo o histórico registrado');
    const fechadas = vi.mocked(api.get).mock.calls.find(([url, c]) => url === '/comandas' && c?.params?.status === 'fechada');
    expect(fechadas?.[1]?.params).toEqual({ status: 'fechada' });

    await userEvent.click(screen.getByRole('tab', { name: 'Receita e comissões' }));
    await screen.findByText('Receita de todo o período');
    expect(vi.mocked(api.get).mock.calls.find(([url]) => url === '/receita')?.[1]?.params).toEqual({ todo: 1 });

    await userEvent.click(screen.getByRole('tab', { name: 'Registros de pagamento' }));
    await screen.findByText('Elisa Prado');
    const pagamentos = vi.mocked(api.get).mock.calls.find(([url]) => url === '/pagamentos');
    expect(pagamentos?.[1]?.params).not.toHaveProperty('de');
    expect(pagamentos?.[1]?.params).not.toHaveProperty('ate');
  });

  it('a personalizado período sends its dates, inclusive, and waits for valid ones', async () => {
    renderEm('/financeiro?aba=pagamentos&periodo=personalizado&de=2025-03-01&ate=2025-03-31');
    await screen.findByText('Elisa Prado');
    expect(vi.mocked(api.get).mock.calls.find(([url]) => url === '/pagamentos')?.[1]?.params).toMatchObject({
      de: new Date(2025, 2, 1).toISOString(),
      ate: new Date(2025, 3, 1).toISOString(),
    });

    vi.mocked(api.get).mockClear();
    renderEm('/financeiro?aba=pagamentos&periodo=personalizado&de=2025-03-31&ate=2025-03-01');
    await screen.findByText('A data final precisa ser igual ou depois da inicial.');
    expect(api.get).not.toHaveBeenCalledWith('/pagamentos', expect.anything());
  });

  it('long lists show 100 rows at a time', async () => {
    const muitas = Array.from({ length: 130 }, (_, i) => ({
      ...comandasFechadas[1],
      id: 100 + i,
      cliente: { id: 100 + i, nome: `Cliente ${i}` },
    }));
    vi.mocked(api.get).mockImplementation(async (url: string, config?: { params?: Record<string, unknown> }) => {
      if (url === '/comandas') return { data: config?.params?.status === 'aberta' ? [] : muitas };
      throw new Error(`unexpected GET ${url}`);
    });
    renderEm('/financeiro?aba=fechamentos&periodo=todo');
    await screen.findByText('Cliente 0');
    expect(screen.queryByText('Cliente 100')).not.toBeInTheDocument();
    await userEvent.click(screen.getByText('Mostrar mais 30 de 30 restantes'));
    expect(screen.getByText('Cliente 129')).toBeInTheDocument();
  });

  it('sends profissional back to Meus repasses', async () => {
    renderEm('/financeiro', 'profissional');
    await screen.findByText('Meus repasses');
    expect(api.get).not.toHaveBeenCalled();
  });

  it('gestor can delete the registro of a fechamento, after confirming', async () => {
    vi.mocked(api.delete).mockReset().mockResolvedValue({ data: null });
    const confirmar = vi.spyOn(window, 'confirm').mockReturnValue(true);
    renderEm('/financeiro?aba=pagamentos', 'gestor');

    await screen.findByText('Bruna Lima');
    const botoes = screen.getAllByText('Excluir');
    expect(botoes).toHaveLength(2); // sinal and fechamento
    await userEvent.click(botoes[1]); // newest first: Elisa (sinal), Bruna (fechamento)
    expect(confirmar.mock.calls[0][0]).toMatch(/continua fechada/);
    expect(api.delete).toHaveBeenCalledWith('/pagamentos/20');
    confirmar.mockRestore();
  });

  it('gestor edits the date and time of a registro', async () => {
    vi.mocked(api.patch).mockReset().mockResolvedValue({ data: { ok: true } });
    renderEm('/financeiro?aba=pagamentos', 'gestor');

    await screen.findByText('Elisa Prado');
    await userEvent.click(screen.getAllByText('Editar')[0]);
    const campo = screen.getByLabelText('Data e hora do registro');
    await userEvent.clear(campo);
    await userEvent.type(campo, '2026-11-01T10:30');
    await userEvent.click(screen.getByText('Salvar'));
    expect(api.patch).toHaveBeenCalledWith('/pagamentos/21', {
      forma: 'dinheiro',
      valor: 30,
      status: 'confirmado',
      registradoEm: new Date('2026-11-01T10:30').toISOString(),
    });
  });

  it('gestor can excluir a fechada comanda from its modal', async () => {
    vi.mocked(api.delete).mockReset().mockResolvedValue({ data: null });
    const confirmar = vi.spyOn(window, 'confirm').mockReturnValue(true);
    const listar = vi.mocked(api.get).getMockImplementation()!;
    // The modal's ComandaPanel loads the full comanda; it never needs to arrive here.
    vi.mocked(api.get).mockImplementation(((url: string, config?: any) =>
      url === '/comandas/3' ? new Promise(() => {}) : listar(url, config)) as any);
    renderEm('/financeiro?aba=fechamentos', 'gestor');

    await userEvent.click(await screen.findByText('Diana Reis'));
    await userEvent.click(await screen.findByText('Excluir fechamento'));
    expect(confirmar.mock.calls[0][0]).toMatch(/volta a confirmado/);
    expect(api.delete).toHaveBeenCalledWith('/comandas/3');
    await waitFor(() => expect(screen.queryByText('Excluir fechamento')).not.toBeInTheDocument());
    confirmar.mockRestore();
  });
});

describe('Financeiro — busca', () => {
  beforeEach(() => {
    vi.mocked(api.get).mockReset();
    vi.mocked(api.get).mockImplementation(async (url: string, config?: { params?: Record<string, unknown> }) => {
      if (url === '/receita') {
        return {
          data: {
            papel: 'recepcao',
            receita: 0,
            comissoes: [
              { profissionalId: 1, nome: 'Beatriz Rocha', pendente: 10, pagoNoPeriodo: 0 },
              { profissionalId: 2, nome: 'Júlia Alves', pendente: 0, pagoNoPeriodo: 0 },
            ],
          },
        };
      }
      if (url === '/comandas') return { data: config?.params?.status === 'aberta' ? [comandaAberta] : comandasFechadas };
      if (url === '/pagamentos') return { data: registros };
      throw new Error(`unexpected GET ${url}`);
    });
  });

  it('Registros filters by cliente, ignoring accents, and the total follows', async () => {
    renderEm('/financeiro?aba=pagamentos');
    await screen.findByText('Elisa Prado');
    expect(screen.getByText('R$ 150,00')).toBeInTheDocument();

    await userEvent.type(screen.getByLabelText('Buscar cliente'), 'élisa');
    expect(screen.queryByText('Bruna Lima')).not.toBeInTheDocument();
    expect(screen.getByText('Elisa Prado')).toBeInTheDocument();
    expect(screen.getAllByText('R$ 30,00').length).toBeGreaterThan(0);

    await userEvent.clear(screen.getByLabelText('Buscar cliente'));
    await userEvent.type(screen.getByLabelText('Buscar cliente'), 'zzz');
    expect(screen.getByText('Nenhum pagamento de cliente com esse nome no período.')).toBeInTheDocument();
  });

  it('Fechamentos filters pendentes and fechadas but keeps the period totals', async () => {
    renderEm('/financeiro?aba=fechamentos');
    await screen.findByText('Bruna Lima');

    await userEvent.type(screen.getByLabelText('Buscar cliente'), 'diana');
    expect(screen.queryByText('Bruna Lima')).not.toBeInTheDocument();
    expect(screen.queryByText('Carla Souza')).not.toBeInTheDocument();
    expect(screen.getByText('Diana Reis')).toBeInTheDocument();
    expect(screen.getByText('Nenhum fechamento pendente de cliente com esse nome.')).toBeInTheDocument();
    expect(screen.getByText('R$ 200,00')).toBeInTheDocument();
  });

  it('Receita e comissões filters the profissionais', async () => {
    renderEm('/financeiro');
    await screen.findByText('Beatriz Rocha');

    await userEvent.type(screen.getByLabelText('Buscar profissional'), 'julia');
    expect(screen.queryByText('Beatriz Rocha')).not.toBeInTheDocument();
    expect(screen.getByText('Júlia Alves')).toBeInTheDocument();
  });
});
