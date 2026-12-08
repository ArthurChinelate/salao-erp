import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import SidepanelAgendamento from '../src/pages/Agenda/SidepanelAgendamento';
import { api } from '../src/services/api';

vi.mock('../src/services/api', () => ({
  api: { get: vi.fn(), post: vi.fn(), put: vi.fn() },
}));

const marcos = { id: 9, nome: 'Marcos Pereira', telefone: '11988880000', email: null, observacoes: null, atencao_especial: false };

describe('SidepanelAgendamento — quick-create cliente', () => {
  beforeEach(() => {
    vi.mocked(api.post).mockReset();
    vi.mocked(api.get).mockImplementation((url: string, config?: any) => {
      if (url === '/clientes') {
        return Promise.resolve({ data: config?.params?.busca === '11988880000' ? [marcos] : [] });
      }
      return Promise.resolve({ data: [] });
    });
  });

  async function abrirCadastro(nome: string, telefone: string) {
    render(<SidepanelAgendamento onClose={vi.fn()} onCriado={vi.fn()} />);
    await userEvent.type(screen.getByPlaceholderText('Buscar por nome ou telefone'), nome);
    await userEvent.click(await screen.findByText(`+ Cadastrar "${nome}" como novo cliente`));
    await userEvent.type(screen.getByPlaceholderText('11999999999'), telefone);
    await userEvent.click(screen.getByText('Cadastrar'));
  }

  it('a duplicate telefone shows the error and offers the existing cliente', async () => {
    vi.mocked(api.post).mockRejectedValue({ response: { status: 409, data: { error: 'Já existe um cliente com este telefone.' } } });
    await abrirCadastro('Lucia Teixeira', '11988880000');

    await screen.findByText('Já existe um cliente com este telefone.');
    await userEvent.click(await screen.findByText('Usar Marcos Pereira'));
    const selecionado = screen.getByText('trocar').parentElement!;
    expect(selecionado.textContent).toContain('Marcos Pereira · 11988880000');
  });

  it('creates and selects the new cliente on success', async () => {
    vi.mocked(api.post).mockResolvedValue({ data: { ...marcos, id: 11, nome: 'Lucia Teixeira', telefone: '11977770123' } });
    await abrirCadastro('Lucia Teixeira', '11977770123');

    expect(api.post).toHaveBeenCalledWith('/clientes', { nome: 'Lucia Teixeira', telefone: '11977770123' });
    const selecionado = (await screen.findByText('trocar')).parentElement!;
    expect(selecionado.textContent).toContain('Lucia Teixeira · 11977770123');
  });
});

describe('SidepanelAgendamento — agendamento pelo WhatsApp', () => {
  beforeEach(() => {
    vi.mocked(api.post).mockReset().mockResolvedValue({ data: {} });
    vi.mocked(api.get).mockImplementation((url: string) => {
      if (url === '/servicos') {
        return Promise.resolve({ data: [{ id: 3, nome: 'Escova (consulta)', categoria: 'cabelo', duracao_minutos: 45, valor: '50.00' }] });
      }
      if (url === '/servicos/3/profissionais') return Promise.resolve({ data: [{ id: 5, nome: 'Ana Ferreira', cor: '#000' }] });
      if (url === '/agendamentos/disponibilidade') return Promise.resolve({ data: { slots: ['10:00', '10:15'] } });
      return Promise.resolve({ data: [] });
    });
  });

  it('opened from a conversa: client pre-filled, WhatsApp chosen, and sent as origem whatsapp', async () => {
    const onCriado = vi.fn();
    render(
      <SidepanelAgendamento
        onClose={vi.fn()}
        onCriado={onCriado}
        clienteInicial={{ id: 9, nome: 'Marcos Pereira', telefone: '11988880000' }}
        origemInicial="whatsapp"
      />
    );

    expect(screen.getByText('trocar').parentElement!.textContent).toContain('Marcos Pereira · 11988880000');
    expect(screen.getByRole('button', { name: 'WhatsApp' })).toHaveAttribute('aria-pressed', 'true');

    await userEvent.click(await screen.findByRole('checkbox', { name: /Escova \(consulta\)/ }));
    const selProfissional = screen.getByRole('combobox');
    await screen.findByRole('option', { name: 'Ana Ferreira' });
    await userEvent.selectOptions(selProfissional, '5');

    // A weekday next month (Sundays are closed in the picker).
    await userEvent.click(screen.getByRole('button', { name: '>' }));
    const proximoMes = new Date();
    proximoMes.setMonth(proximoMes.getMonth() + 1, 10);
    const dia = proximoMes.getDay() === 0 ? 11 : 10;
    await userEvent.click(screen.getByRole('button', { name: String(dia) }));
    await userEvent.click(await screen.findByRole('button', { name: '10:00' }));
    await userEvent.click(screen.getByText('Confirmar agendamento'));

    expect(api.post).toHaveBeenCalledWith(
      '/agendamentos',
      expect.objectContaining({ clienteId: 9, servicoIds: [3], profissionalId: 5, origem: 'whatsapp' })
    );
    expect(onCriado).toHaveBeenCalled();
  });

  it('from the Agenda it defaults to balcão/telefone (origem recepcao)', () => {
    render(<SidepanelAgendamento onClose={vi.fn()} onCriado={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'Balcão / telefone' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'WhatsApp' })).toHaveAttribute('aria-pressed', 'false');
  });
});

describe('SidepanelAgendamento — vários serviços e filtro por categoria', () => {
  const servicos = [
    { id: 1, nome: 'Corte', categoria: 'Cabelo', duracao_minutos: 30, valor: '50.00', sob_consulta: false },
    { id: 2, nome: 'Manicure', categoria: 'Unhas', duracao_minutos: 40, valor: '35.00', sob_consulta: false },
    { id: 3, nome: 'Escova', categoria: 'Cabelo', duracao_minutos: 45, valor: '40.00', sob_consulta: false },
  ];

  beforeEach(() => {
    vi.mocked(api.post).mockReset().mockResolvedValue({ data: {} });
    vi.mocked(api.get).mockImplementation((url: string) => {
      if (url === '/servicos') return Promise.resolve({ data: servicos });
      // Ana does all three; Bia only Corte.
      if (url === '/servicos/1/profissionais')
        return Promise.resolve({
          data: [
            { id: 5, nome: 'Ana Ferreira', cor: '#000', duracao_minutos: 30 },
            { id: 6, nome: 'Bia Costa', cor: '#111', duracao_minutos: 30 },
          ],
        });
      if (url === '/servicos/2/profissionais' || url === '/servicos/3/profissionais')
        return Promise.resolve({ data: [{ id: 5, nome: 'Ana Ferreira', cor: '#000', duracao_minutos: 60 }] });
      if (url === '/agendamentos/disponibilidade') return Promise.resolve({ data: { slots: ['10:00'] } });
      return Promise.resolve({ data: [] });
    });
  });

  it('filters the list by categoria and keeps what was already picked', async () => {
    render(<SidepanelAgendamento onClose={vi.fn()} onCriado={vi.fn()} />);
    await screen.findByRole('checkbox', { name: /Manicure/ });

    await userEvent.click(screen.getByRole('button', { name: 'Unhas' }));
    expect(screen.queryByRole('checkbox', { name: /Corte/ })).toBeNull();
    await userEvent.click(screen.getByRole('checkbox', { name: /Manicure/ }));

    await userEvent.click(screen.getByRole('button', { name: 'Cabelo' }));
    expect(screen.queryByRole('checkbox', { name: /Manicure/ })).toBeNull();
    expect(screen.getByRole('checkbox', { name: /Corte/ })).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: /Escova/ })).toBeInTheDocument();
    // Manicure stays chosen even though the filter hides it.
    expect(screen.getByRole('button', { name: 'Remover Manicure' })).toBeInTheDocument();
  });

  it('searches the serviço list, ignoring case and accents', async () => {
    render(<SidepanelAgendamento onClose={vi.fn()} onCriado={vi.fn()} />);
    await screen.findByRole('checkbox', { name: /Manicure/ });

    await userEvent.type(screen.getByLabelText('Buscar serviço'), 'MANÍ');
    expect(screen.getByRole('checkbox', { name: /Manicure/ })).toBeInTheDocument();
    expect(screen.queryByRole('checkbox', { name: /Corte/ })).toBeNull();

    await userEvent.clear(screen.getByLabelText('Buscar serviço'));
    await userEvent.type(screen.getByLabelText('Buscar serviço'), 'xyz');
    expect(screen.getByText('Nenhum serviço encontrado.')).toBeInTheDocument();
  });

  it('books several serviços at once with a profissional who does all of them', async () => {
    const onCriado = vi.fn();
    render(
      <SidepanelAgendamento
        onClose={vi.fn()}
        onCriado={onCriado}
        clienteInicial={{ id: 9, nome: 'Marcos Pereira', telefone: '11988880000' }}
      />
    );
    await userEvent.click(await screen.findByRole('checkbox', { name: /Corte/ }));
    await screen.findByRole('option', { name: 'Bia Costa' });
    await userEvent.click(screen.getByRole('checkbox', { name: /Escova/ }));

    // Bia doesn't do Escova, so only Ana is left; her time is 30 + 60 min.
    await waitFor(() => expect(screen.queryByRole('option', { name: 'Bia Costa' })).toBeNull());
    await userEvent.selectOptions(screen.getByRole('combobox'), '5');
    expect(screen.getByText(/Total: 90 min/).textContent).toContain('90,00');

    await userEvent.click(screen.getByRole('button', { name: '>' }));
    const proximoMes = new Date();
    proximoMes.setMonth(proximoMes.getMonth() + 1, 10);
    const dia = proximoMes.getDay() === 0 ? 11 : 10;
    await userEvent.click(screen.getByRole('button', { name: String(dia) }));
    await userEvent.click(await screen.findByRole('button', { name: '10:00' }));
    expect(api.get).toHaveBeenCalledWith(
      '/agendamentos/disponibilidade',
      expect.objectContaining({ params: expect.objectContaining({ servicoId: '1,3', profissionalId: 5 }) })
    );
    await userEvent.click(screen.getByText('Confirmar agendamento'));

    expect(api.post).toHaveBeenCalledWith(
      '/agendamentos',
      expect.objectContaining({ clienteId: 9, servicoIds: [1, 3], profissionalId: 5 })
    );
    expect(onCriado).toHaveBeenCalled();
  });
  it('books each serviço with its own profissional, at the same time', async () => {
    const onCriado = vi.fn();
    render(
      <SidepanelAgendamento
        onClose={vi.fn()}
        onCriado={onCriado}
        clienteInicial={{ id: 9, nome: 'Marcos Pereira', telefone: '11988880000' }}
      />
    );
    await userEvent.click(await screen.findByRole('checkbox', { name: /Corte/ }));
    await userEvent.click(screen.getByRole('checkbox', { name: /Manicure/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Um por serviço' }));

    // Only Ana does Manicure, so she's already picked for it.
    const manicure = screen.getByRole('combobox', { name: 'Profissional para Manicure' });
    await waitFor(() => expect(manicure).toHaveValue('5'));
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Profissional para Corte' }), '6');
    await userEvent.click(screen.getByRole('button', { name: 'Ao mesmo tempo' }));
    // Bia 30 min and Ana 60 min side by side: 60 min.
    expect(screen.getByText(/Total: 60 min/)).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: '>' }));
    const proximoMes = new Date();
    proximoMes.setMonth(proximoMes.getMonth() + 1, 10);
    const dia = proximoMes.getDay() === 0 ? 11 : 10;
    await userEvent.click(screen.getByRole('button', { name: String(dia) }));
    await userEvent.click(await screen.findByRole('button', { name: '10:00' }));
    expect(api.get).toHaveBeenCalledWith(
      '/agendamentos/disponibilidade',
      expect.objectContaining({ params: expect.objectContaining({ servicoId: '1,2', profissionalId: '6,5', simultaneo: 1 }) })
    );
    await userEvent.click(screen.getByText('Confirmar agendamento'));

    expect(api.post).toHaveBeenCalledWith(
      '/agendamentos',
      expect.objectContaining({ clienteId: 9, servicoIds: [1, 2], profissionalIds: [6, 5], simultaneo: true })
    );
    expect(onCriado).toHaveBeenCalled();
  });
});

describe('SidepanelAgendamento — profissional na própria agenda', () => {
  beforeEach(() => {
    vi.mocked(api.post).mockReset().mockResolvedValue({ data: {} });
    vi.mocked(api.get).mockImplementation((url: string) => {
      if (url === '/servicos') {
        return Promise.resolve({
          data: [
            { id: 3, nome: 'Escova', categoria: 'cabelo', duracao_minutos: 45, valor: '50.00' },
            { id: 4, nome: 'Manicure', categoria: 'unhas', duracao_minutos: 40, valor: '35.00' },
          ],
        });
      }
      if (url === '/profissionais/me/duracoes') return Promise.resolve({ data: { servicos: [{ servicoId: 3 }] } });
      if (url === '/servicos/3/profissionais') {
        return Promise.resolve({
          data: [
            { id: 5, nome: 'Ana Ferreira', cor: '#000', duracao_minutos: 45 },
            { id: 6, nome: 'Camila Souza', cor: '#111', duracao_minutos: 45 },
          ],
        });
      }
      if (url === '/agendamentos/disponibilidade') return Promise.resolve({ data: { slots: ['10:00', '10:15'] } });
      return Promise.resolve({ data: [] });
    });
  });

  it('lists only their serviços, fixes the profissional to them and leaves out the sinal', async () => {
    render(
      <SidepanelAgendamento
        meuProfissionalId={5}
        onClose={vi.fn()}
        onCriado={vi.fn()}
        clienteInicial={{ id: 9, nome: 'Marcos Pereira', telefone: '11988880000' }}
      />
    );

    await userEvent.click(await screen.findByRole('checkbox', { name: /Escova/ }));
    expect(screen.queryByRole('checkbox', { name: /Manicure/ })).toBeNull();
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(screen.getByText('Você')).toBeInTheDocument();
    expect(screen.queryByText('Sinal / pagamento informado')).toBeNull();

    await userEvent.click(screen.getByRole('button', { name: '>' }));
    const proximoMes = new Date();
    proximoMes.setMonth(proximoMes.getMonth() + 1, 10);
    const dia = proximoMes.getDay() === 0 ? 11 : 10;
    await userEvent.click(screen.getByRole('button', { name: String(dia) }));
    await userEvent.click(await screen.findByRole('button', { name: '10:00' }));
    await userEvent.click(screen.getByRole('button', { name: 'Confirmar agendamento' }));

    await waitFor(() => expect(api.post).toHaveBeenCalled());
    const [, corpo] = vi.mocked(api.post).mock.calls[0] as [string, Record<string, unknown>];
    expect(corpo).toMatchObject({ clienteId: 9, servicoIds: [3], profissionalId: 5 });
    expect(corpo).not.toHaveProperty('sinalForma');
  });
});
