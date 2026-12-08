import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import Receita from '../src/pages/Receita';
import AbaReceita from '../src/pages/Financeiro/AbaReceita';
import { intervaloDoPeriodo } from '../src/pages/Financeiro/Periodo';
import { api } from '../src/services/api';
import { useAuth } from '../src/contexts/AuthContext';

vi.mock('../src/services/api', () => ({
  api: { get: vi.fn(), put: vi.fn() },
}));

vi.mock('../src/contexts/AuthContext', () => ({
  useAuth: vi.fn(),
}));

function renderComoPapel(papel: 'gestor' | 'recepcao' | 'profissional') {
  vi.mocked(useAuth).mockReturnValue({
    usuario: { id: 1, nome: 'Teste', papel },
    loading: false,
    login: vi.fn(),
    logout: vi.fn(),
  });
  return render(
    <MemoryRouter initialEntries={['/receita']}>
      <Routes>
        <Route path="/receita" element={<Receita />} />
        <Route path="/financeiro" element={<AbaReceita periodo="mes" intervalo={intervaloDoPeriodo('mes')} />} />
      </Routes>
    </MemoryRouter>
  );
}

// Gestor/recepção's receita + comissões moved to Financeiro's first aba;
// /receita sends them there.
describe('Receita — visão gestor/recepção (Financeiro)', () => {
  beforeEach(() => {
    vi.mocked(api.get).mockReset();
    vi.mocked(api.put).mockReset();
  });

  const respostaGestor = {
    papel: 'gestor',
    receita: 1234.5,
    comissoes: [{ profissionalId: 7, nome: 'Ana Ferreira', pendente: 80, pagoNoPeriodo: 20 }],
  };

  it('shows receita do mês and the comissões list with a Marcar como pago button for gestor', async () => {
    vi.mocked(api.get).mockResolvedValue({ data: respostaGestor });
    renderComoPapel('gestor');

    await screen.findByText('Ana Ferreira');
    expect(screen.getByText('R$ 1.234,50')).toBeInTheDocument();
    expect(screen.getByText('Marcar como pago')).toBeInTheDocument();
  });

  it('hides Marcar como pago for recepção (backend restricts to gestor)', async () => {
    vi.mocked(api.get).mockResolvedValue({ data: { ...respostaGestor, papel: 'recepcao' } });
    renderComoPapel('recepcao');

    await screen.findByText('Ana Ferreira');
    expect(screen.queryByText('Marcar como pago')).not.toBeInTheDocument();
  });

  it('clicking Marcar como pago calls PUT and refetches', async () => {
    vi.mocked(api.get).mockResolvedValue({ data: respostaGestor });
    vi.mocked(api.put).mockResolvedValue({ data: { ok: true } });
    renderComoPapel('gestor');

    await screen.findByText('Marcar como pago');
    await userEvent.click(screen.getByText('Marcar como pago'));

    expect(api.put).toHaveBeenCalledWith('/receita/comissoes/7/pagar');
    await waitFor(() => expect(api.get).toHaveBeenCalledTimes(2));
  });
});

describe('Receita — visão profissional', () => {
  beforeEach(() => {
    vi.mocked(api.get).mockReset();
  });

  it('shows "Meus repasses" with pendente/pago and no comissões-por-profissional list', async () => {
    vi.mocked(api.get).mockResolvedValue({
      data: {
        papel: 'profissional',
        pendente: 50,
        pagoNoMes: 10,
        historico: [{ id: 1, valor: '30.00', status: 'pendente', criadoEm: new Date().toISOString(), pagoEm: null }],
      },
    });
    renderComoPapel('profissional');

    await screen.findByText('Meus repasses');
    expect(screen.getByText('R$ 50,00')).toBeInTheDocument();
    expect(screen.queryByText('Marcar como pago')).not.toBeInTheDocument();
  });
});
