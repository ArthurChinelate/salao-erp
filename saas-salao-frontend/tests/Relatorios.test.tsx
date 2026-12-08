import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import Relatorios from '../src/pages/Relatorios';
import { datasDoIntervalo, formatIntervalo, intervaloRelatorio, rotuloBucket, validarPersonalizado } from '../src/pages/Relatorios/periodo';
import { fireEvent } from '@testing-library/react';
import { api } from '../src/services/api';
import { useAuth } from '../src/contexts/AuthContext';
import type { Relatorio } from '../src/pages/Relatorios/types';

vi.mock('../src/services/api', () => ({ api: { get: vi.fn() } }));
vi.mock('../src/contexts/AuthContext', () => ({ useAuth: vi.fn() }));

const resumoAt = { total: 10, concluidos: 7, confirmados: 1, cancelados: 1, faltas: 1, clientesAtendidos: 6, taxaCancelamento: 0.1, taxaFalta: 0.125 };
const relatorio: Relatorio = {
  periodo: {
    de: new Date(2026, 9, 7).toISOString(),
    ate: new Date(2026, 10, 6).toISOString(),
    anteriorDe: new Date(2026, 8, 7).toISOString(),
    granularidade: 'dia',
  },
  financeiro: {
    resumo: { bruto: 1100, descontos: 100, liquido: 1000, comandas: 8, ticketMedio: 125, comissoes: 400, resultado: 600 },
    anterior: { bruto: 800, descontos: 0, liquido: 800, comandas: 8, ticketMedio: 100, comissoes: 320, resultado: 480 },
    serie: [
      { bucket: '2026-11-04', liquido: 400, descontos: 0 },
      { bucket: '2026-11-05', liquido: 600, descontos: 100 },
    ],
    formasPagamento: [{ forma: 'pix', quantidade: 5, valor: 700 }],
  },
  atendimentos: {
    resumo: { ...resumoAt, clientesNovos: 2, clientesRecorrentes: 4 },
    anterior: { ...resumoAt, taxaFalta: 0.2 },
    serie: [{ bucket: '2026-11-05', concluidos: 7, confirmados: 1, faltas: 1, cancelados: 1 }],
    porOrigem: [{ origem: 'bot', quantidade: 4 }],
    porDiaSemana: [1, 2, 3, 4, 5, 6, 0].map((dia) => ({ dia, quantidade: dia })),
    porHora: [{ hora: 9, quantidade: 3 }],
  },
  profissionais: [
    { id: 1, nome: 'Ana Lima', cor: '#f00', removido: false, liquido: 1000, descontos: 100, comissoes: 400, ticketMedio: 125,
      atendimentos: 9, concluidos: 7, faltas: 1, cancelados: 1, horasAtendidas: 8.5, taxaFalta: 0.125 },
  ],
  servicos: [{ id: 3, nome: 'Escova', categoria: 'Cabelo', quantidade: 8, liquido: 1000, descontos: 100, ticketMedio: 125 }],
};

function renderEm(caminho: string, papel: 'gestor' | 'recepcao' = 'gestor') {
  vi.mocked(useAuth).mockReturnValue({ usuario: { id: 1, nome: 'Teste', papel }, loading: false, login: vi.fn(), logout: vi.fn() });
  return render(
    <MemoryRouter initialEntries={[caminho]}>
      <Routes>
        <Route path="/relatorios" element={<Relatorios />} />
        <Route path="/" element={<p>Início</p>} />
      </Routes>
    </MemoryRouter>
  );
}

describe('Relatórios', () => {
  beforeEach(() => {
    vi.mocked(api.get).mockReset();
    vi.mocked(api.get).mockResolvedValue({ data: relatorio });
  });

  it('shows financeiro KPIs with the comparison to the previous period', async () => {
    renderEm('/relatorios');
    expect(await screen.findByText('Faturamento líquido')).toBeInTheDocument();
    expect(screen.getAllByText(/1\.000,00/).length).toBeGreaterThan(0);
    // 1000 vs 800 -> ▲ 25%
    expect(screen.getAllByText(/25%/).length).toBeGreaterThan(0);
    expect(screen.getByText('PIX')).toBeInTheDocument();
    expect(api.get).toHaveBeenCalledWith('/relatorios', { params: expect.objectContaining({ de: expect.any(String) }) });
  });

  it('switches abas and period', async () => {
    const user = userEvent.setup();
    renderEm('/relatorios');
    await screen.findByText('Faturamento líquido');

    await user.click(screen.getByRole('tab', { name: 'Atendimentos' }));
    expect(screen.getByText('Taxa de falta')).toBeInTheDocument();
    expect(screen.getByText('12,5%')).toBeInTheDocument();
    expect(screen.getByText('Bot do WhatsApp')).toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: 'Profissionais' }));
    expect(screen.getByText('Desempenho da equipe')).toBeInTheDocument();
    expect(screen.getAllByText('Ana Lima').length).toBeGreaterThan(0);

    await user.click(screen.getByRole('tab', { name: 'Serviços' }));
    expect(screen.getAllByText('Escova').length).toBeGreaterThan(0);

    await user.selectOptions(screen.getByRole('combobox'), '7dias');
    await waitFor(() => expect(api.get).toHaveBeenCalledTimes(2));
  });

  it('is gestor-only', () => {
    renderEm('/relatorios', 'recepcao');
    expect(screen.getByText('Início')).toBeInTheDocument();
    expect(api.get).not.toHaveBeenCalled();
  });
});

const doProfissional = {
  periodo: relatorio.periodo,
  profissional: { id: 1, nome: 'Ana Lima', cor: '#f00', comissaoPercentual: 40, ativo: true, removido: false },
  financeiro: {
    resumo: relatorio.financeiro.resumo,
    anterior: relatorio.financeiro.anterior,
    serie: [{ bucket: '2026-11-05', liquido: 1000, descontos: 100, comissoes: 400 }],
  },
  atendimentos: {
    ...relatorio.atendimentos,
    resumo: { ...relatorio.atendimentos.resumo, horasAtendidas: 8.5 },
    anterior: { ...relatorio.atendimentos.anterior, horasAtendidas: 6 },
  },
  servicos: relatorio.servicos,
  participacaoNoSalao: 0.4,
  comissoes: { pagas: 100, pendentes: 300 },
  clientesFrequentes: [{ id: 5, nome: 'Carla Souza', visitas: 3 }],
};

describe('Relatório de um profissional', () => {
  beforeEach(() => {
    vi.mocked(api.get).mockReset();
    vi.mocked(api.get).mockImplementation((url: string) =>
      Promise.resolve({ data: url === '/relatorios' ? relatorio : doProfissional })
    );
  });

  it('opens from the Profissionais aba and shows their KPIs', async () => {
    const user = userEvent.setup();
    renderEm('/relatorios?aba=profissionais');
    await screen.findByText('Relatório individual');
    await user.click(screen.getAllByRole('button', { name: /Ana Lima/ })[0]);

    expect(await screen.findByText('Participação no salão')).toBeInTheDocument();
    expect(api.get).toHaveBeenCalledWith('/relatorios/profissionais/1', { params: expect.objectContaining({ de: expect.any(String) }) });
    expect(screen.getByText('40%')).toBeInTheDocument();
    expect(screen.getByText(/R\$\s?100,00 pagas/)).toBeInTheDocument();
    expect(screen.getByText('Carla Souza')).toBeInTheDocument();
    expect(screen.getByText('8,5 h')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Equipe toda/ }));
    expect(screen.getByText('Desempenho da equipe')).toBeInTheDocument();
  });

  it('opens straight from a link', async () => {
    renderEm('/relatorios?aba=profissionais&profissional=1');
    expect(await screen.findByText('Participação no salão')).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Profissional' })).toHaveValue('1');
  });
});

describe('Período personalizado', () => {
  beforeEach(() => {
    vi.mocked(api.get).mockReset();
    vi.mocked(api.get).mockResolvedValue({ data: relatorio });
  });

  it('shows the dates being compared', async () => {
    renderEm('/relatorios');
    expect(await screen.findByText('07/10/2026 a 05/11/2026, comparado com 07/09/2026 a 06/10/2026.')).toBeInTheDocument();
  });

  it('starts from the period on screen and refetches when a date changes', async () => {
    const user = userEvent.setup();
    renderEm('/relatorios?periodo=7dias');
    await screen.findByText('Faturamento líquido');
    const seteDias = intervaloRelatorio('7dias');

    await user.selectOptions(screen.getByRole('combobox'), 'personalizado');
    const de = screen.getByLabelText('Data inicial') as HTMLInputElement;
    const ate = screen.getByLabelText('Data final') as HTMLInputElement;
    expect({ de: de.value, ate: ate.value }).toEqual(datasDoIntervalo(seteDias));
    // Same interval as before: no new request.
    expect(api.get).toHaveBeenCalledTimes(1);

    fireEvent.change(de, { target: { value: '2026-01-01' } });
    await waitFor(() =>
      expect(api.get).toHaveBeenLastCalledWith('/relatorios', {
        params: { de: new Date(2026, 0, 1).toISOString(), ate: seteDias.ate },
      })
    );
  });

  it('opens from a link and blocks an invalid range', async () => {
    renderEm('/relatorios?periodo=personalizado&de=2026-03-01&ate=2026-03-31');
    await screen.findByText('Faturamento líquido');
    expect(api.get).toHaveBeenCalledWith('/relatorios', {
      params: { de: new Date(2026, 2, 1).toISOString(), ate: new Date(2026, 3, 1).toISOString() },
    });

    fireEvent.change(screen.getByLabelText('Data final'), { target: { value: '2026-02-01' } });
    expect(await screen.findByText('A data final precisa ser igual ou depois da inicial.')).toBeInTheDocument();
    expect(api.get).toHaveBeenCalledTimes(1);
  });
});

describe('periodo helpers', () => {
  it('validates and formats custom ranges', () => {
    expect(validarPersonalizado({ de: '', ate: '2026-01-01' })).toBe('Escolha a data inicial e a final.');
    expect(validarPersonalizado({ de: '2026-01-02', ate: '2026-01-01' })).toMatch(/depois da inicial/);
    expect(validarPersonalizado({ de: '2024-01-01', ate: '2026-01-01' })).toMatch(/até 2 anos/);
    expect(validarPersonalizado({ de: '2026-01-01', ate: '2026-01-01' })).toBeNull();
    const umDia = intervaloRelatorio('personalizado', new Date(), { de: '2026-01-01', ate: '2026-01-01' });
    expect(formatIntervalo(umDia.de, umDia.ate)).toBe('01/01/2026');
    expect(rotuloBucket('2026-10-01', 'mes')).toBe('out/26');
  });

  it('computes mês passado and labels buckets', () => {
    const agora = new Date(2026, 10, 5, 15);
    const { de, ate } = intervaloRelatorio('mesPassado', agora);
    expect(new Date(de)).toEqual(new Date(2026, 9, 1));
    expect(new Date(ate)).toEqual(new Date(2026, 10, 1));
    const sete = intervaloRelatorio('7dias', agora);
    expect(new Date(sete.de)).toEqual(new Date(2026, 9, 30));
    expect(rotuloBucket('2026-11-02', 'semana')).toBe('Sem. 02/11');
    expect(rotuloBucket('2026-11-05', 'dia')).toBe('05/11');
  });
});

describe('Relatórios — busca', () => {
  const comMais: Relatorio = {
    ...relatorio,
    profissionais: [
      ...relatorio.profissionais,
      { ...relatorio.profissionais[0], id: 2, nome: 'Bruno Melo' },
    ],
    servicos: [
      ...relatorio.servicos,
      { id: 4, nome: 'Manicure', categoria: 'Unhas', quantidade: 3, liquido: 90, descontos: 0, ticketMedio: 30 },
    ],
  };
  beforeEach(() => {
    vi.mocked(api.get).mockReset();
    vi.mocked(api.get).mockResolvedValue({ data: comMais });
  });

  it('filters the table of serviços by nome or categoria', async () => {
    renderEm('/relatorios?aba=servicos');
    await screen.findByText('Todos os serviços realizados');

    await userEvent.type(screen.getByLabelText('Buscar serviço ou categoria'), 'unhas');
    const tabela = screen.getByRole('table');
    expect(tabela).toHaveTextContent('Manicure');
    expect(tabela).not.toHaveTextContent('Escova');
  });

  it('filters the Desempenho da equipe table by profissional', async () => {
    renderEm('/relatorios?aba=profissionais');
    await screen.findByText('Desempenho da equipe');

    await userEvent.type(screen.getByLabelText('Buscar profissional'), 'bruno');
    const tabela = screen.getByRole('table');
    expect(tabela).toHaveTextContent('Bruno Melo');
    expect(tabela).not.toHaveTextContent('Ana Lima');
  });
});
