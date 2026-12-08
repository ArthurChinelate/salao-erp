import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import ClienteModal from '../src/pages/Clientes/ClienteModal';
import { api } from '../src/services/api';

vi.mock('../src/services/api', () => ({
  api: { get: vi.fn(), post: vi.fn(), put: vi.fn() },
}));

describe('ClienteModal — create mode', () => {
  beforeEach(() => {
    vi.mocked(api.post).mockReset();
  });

  it('requires nome and telefone before submitting', async () => {
    const onSalvo = vi.fn();
    render(<ClienteModal clienteId={null} onClose={vi.fn()} onSalvo={onSalvo} />);

    await userEvent.click(screen.getByText('Cadastrar'));

    expect(await screen.findByText('Nome e telefone são obrigatórios.')).toBeInTheDocument();
    expect(api.post).not.toHaveBeenCalled();
    expect(onSalvo).not.toHaveBeenCalled();
  });

  it('submits the form and notifies the parent', async () => {
    vi.mocked(api.post).mockResolvedValue({ data: {} });
    const onSalvo = vi.fn();
    render(<ClienteModal clienteId={null} onClose={vi.fn()} onSalvo={onSalvo} />);

    await userEvent.type(screen.getByPlaceholderText('11999999999'), '11988887777');
    const nomeInput = screen.getByText('Nome').parentElement!.querySelector('input')!;
    await userEvent.type(nomeInput, 'Nova Cliente');
    await userEvent.click(screen.getByText('Cadastrar'));

    expect(api.post).toHaveBeenCalledWith('/clientes', {
      nome: 'Nova Cliente',
      telefone: '11988887777',
      email: null,
      observacoes: null,
    });
    expect(onSalvo).toHaveBeenCalledOnce();
  });
});

describe('ClienteModal — edit mode', () => {
  beforeEach(() => {
    vi.mocked(api.get).mockReset();
    vi.mocked(api.put).mockReset();
  });

  const cliente = {
    id: 9,
    nome: 'Cliente Existente',
    telefone: '11955554444',
    email: null,
    observacoes: null,
    atencao_especial: false,
  };

  it('loads the cliente and splits agendamentos into próximos/histórico', async () => {
    const futuro = new Date(Date.now() + 86400000).toISOString();
    const passado = new Date(Date.now() - 86400000).toISOString();
    vi.mocked(api.get).mockImplementation((url: string) => {
      if (url === '/clientes/9') return Promise.resolve({ data: cliente });
      if (url === '/agendamentos') {
        return Promise.resolve({
          data: [
            { id: 1, inicio: futuro, valor: '50.00', status: 'confirmado', servico: { id: 1, nome: 'Corte' }, profissional: { id: 1, nome: 'Ana' } },
            { id: 2, inicio: passado, valor: '30.00', status: 'concluido', servico: { id: 2, nome: 'Escova' }, profissional: { id: 1, nome: 'Ana' } },
          ],
        });
      }
      return Promise.resolve({ data: [] });
    });

    const { container } = render(<ClienteModal clienteId={9} onClose={vi.fn()} onSalvo={vi.fn()} />);

    await waitFor(() => expect(container.textContent).toContain('Corte'));
    expect(container.textContent).toContain('Histórico');
    expect(container.textContent).toContain('Escova');
  });

  it('toggling atenção especial and saving calls PUT with the flag', async () => {
    vi.mocked(api.get).mockImplementation((url: string) => {
      if (url === '/clientes/9') return Promise.resolve({ data: cliente });
      return Promise.resolve({ data: [] });
    });
    vi.mocked(api.put).mockResolvedValue({ data: {} });
    const onSalvo = vi.fn();
    render(<ClienteModal clienteId={9} onClose={vi.fn()} onSalvo={onSalvo} />);

    await screen.findByText(/Atenção especial/);
    await userEvent.click(screen.getByRole('checkbox'));
    await userEvent.click(screen.getByText('Salvar'));

    expect(api.put).toHaveBeenCalledWith('/clientes/9', {
      nome: 'Cliente Existente',
      telefone: '11955554444',
      email: null,
      observacoes: null,
      atencaoEspecial: true,
    });
    expect(onSalvo).toHaveBeenCalledOnce();
  });
});

describe('ClienteModal — conta online', () => {
  beforeEach(() => {
    vi.mocked(api.get).mockReset();
    vi.mocked(api.put).mockReset();
  });

  const cliente = {
    id: 9,
    nome: 'Cliente Existente',
    telefone: '11955554444',
    email: 'existente@teste.com',
    observacoes: null,
    atencao_especial: false,
    cpf_mascarado: null,
  };

  it('creates the account with the client consent confirmed by the recepção', async () => {
    vi.mocked(api.get).mockImplementation((url: string) => {
      if (url === '/clientes/9') return Promise.resolve({ data: cliente });
      if (url === '/clientes/9/conta') return Promise.resolve({ data: { cpf: null, conta: null } });
      if (url === '/salao') return Promise.resolve({ data: { paginaPublica: { slug: 'studio-bella' } } });
      return Promise.resolve({ data: [] });
    });
    vi.mocked(api.put).mockResolvedValue({ data: { ok: true } });
    const onSalvo = vi.fn();
    render(<ClienteModal clienteId={9} onClose={vi.fn()} onSalvo={onSalvo} />);

    await userEvent.click(await screen.findByText('Criar conta online'));
    expect((screen.getByText('E-mail de acesso').parentElement!.querySelector('input') as HTMLInputElement).value).toBe(
      'existente@teste.com'
    );
    await userEvent.type(screen.getByPlaceholderText('000.000.000-00'), '52998224725');
    await userEvent.type(screen.getByText('Senha inicial').parentElement!.querySelector('input')!, 'inicial1');

    await userEvent.click(screen.getByRole('button', { name: 'Criar conta' }));
    expect(await screen.findByText('Confirme que o cliente concordou com o aviso de privacidade.')).toBeInTheDocument();
    expect(api.put).not.toHaveBeenCalled();

    expect(screen.getByRole('link', { name: 'aviso de privacidade' }).getAttribute('href')).toBe('/s/studio-bella/privacidade');
    await userEvent.click(screen.getByText(/O cliente leu e concordou/));
    await userEvent.click(screen.getByRole('button', { name: 'Criar conta' }));

    await waitFor(() =>
      expect(api.put).toHaveBeenCalledWith('/clientes/9/conta', {
        email: 'existente@teste.com',
        cpf: '529.982.247-25',
        senha: 'inicial1',
        consentimento: true,
      })
    );
    await waitFor(() => expect(onSalvo).toHaveBeenCalled());
  });
});
