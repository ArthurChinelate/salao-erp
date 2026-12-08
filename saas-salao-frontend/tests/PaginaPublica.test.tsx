import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import PaginaPublica from '../src/pages/PaginaPublica';
import { api } from '../src/services/api';

vi.mock('../src/services/api', () => ({
  api: { get: vi.fn(), post: vi.fn() },
}));

const dadosBase = {
  nome: 'Studio Bella',
  slug: 'studio-bella',
  logoUrl: null,
  descricao: 'Cabelo e unhas',
  telefone: '11987654321',
  endereco: 'Rua A, 123',
  instagram: 'studiobella',
  exibicaoPrecos: 'exibir',
  preview: false,
  servicos: [
    { id: 1, nome: 'Escova', categoria: 'Cabelo', duracaoMinutos: 45, valor: 60 },
    { id: 2, nome: 'Manicure', categoria: 'Unhas', duracaoMinutos: 30, valor: 35 },
  ],
  horarios: [0, 1, 2, 3, 4, 5, 6].map((d) => ({
    diaSemana: d,
    aberto: d !== 0,
    abertura: '09:00:00',
    fechamento: '19:00:00',
  })),
};

// The page loads its data, then which serviços can be booked online
// (none by default: WhatsApp-only, the way the page worked before).
const contaMarina = {
  nome: 'Marina Lopes',
  email: 'marina@teste.com',
  telefone: '11912345678',
  cpf: '52998224725',
  consentimentoEm: '2026-10-21T12:00:00Z',
  consentimentoVersao: '2026-10-21',
};

const agendaVazia = { de: '2026-10-25', ate: '2027-01-24', profissionais: [], dias: [] };

const mockPagina = (
  dados: object,
  online: object[] = [],
  dias: object[] = [],
  agenda: object = agendaVazia,
  perfis: object[] = []
) =>
  vi.mocked(api.get).mockImplementation(async (url: string) => {
    if (url.endsWith('/conta')) return { data: { ...contaMarina, proximosAgendamentos: [] } };
    if (url.endsWith('/agenda')) return { data: agenda };
    if (url.endsWith('/agendamento')) return { data: { servicos: online, profissionais: perfis } };
    if (url.endsWith('/agendamento/horarios')) return { data: { dias } };
    return { data: dados };
  });

const renderPagina = (slug = 'studio-bella') =>
  render(
    <MemoryRouter initialEntries={[`/s/${slug}`]}>
      <Routes>
        <Route path="/s/:slug" element={<PaginaPublica />} />
      </Routes>
    </MemoryRouter>
  );

describe('PaginaPublica', () => {
  beforeEach(() => {
    vi.mocked(api.get).mockReset();
  });

  it('fetches by slug and shows services, hours and contact', async () => {
    mockPagina(dadosBase);
    renderPagina();

    expect(await screen.findByRole('heading', { name: 'Studio Bella' })).toBeTruthy();
    expect(api.get).toHaveBeenCalledWith('/public/saloes/studio-bella');
    expect(screen.getByText('Escova')).toBeTruthy();
    expect(screen.getByText('45 min')).toBeTruthy();
    expect(screen.getByText(/R\$\s*60,00/)).toBeTruthy();
    expect(screen.getByText('FECHADO')).toBeTruthy();
    expect(screen.getByText('@studiobella')).toBeTruthy();
    expect(document.title).toBe('Studio Bella');
  });

  it('searches serviços by name, ignoring case and accents, and filters by categoria', async () => {
    mockPagina({
      ...dadosBase,
      servicos: [...dadosBase.servicos, { id: 3, nome: 'Coloração', categoria: 'Cabelo', duracaoMinutos: 90, valor: 150 }],
    });
    renderPagina();

    // No "Todos": the first categoria is shown by default.
    await screen.findByText('Escova');
    expect(screen.queryByRole('button', { name: 'Todos' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Cabelo' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByText('Coloração')).toBeTruthy();
    expect(screen.queryByText('Manicure')).toBeNull();

    await userEvent.click(screen.getByRole('button', { name: 'Unhas' }));
    expect(screen.getByText('Manicure')).toBeTruthy();
    expect(screen.queryByText('Escova')).toBeNull();

    // A search runs over every categoria, whichever one was picked.
    await userEvent.type(screen.getByLabelText('Buscar serviço'), 'COLORACAO');
    expect(screen.getByText('Coloração')).toBeTruthy();
    expect(screen.queryByText('Escova')).toBeNull();
    expect(screen.getByRole('button', { name: 'Unhas' }).getAttribute('aria-pressed')).toBe('false');

    await userEvent.clear(screen.getByLabelText('Buscar serviço'));
    await userEvent.type(screen.getByLabelText('Buscar serviço'), 'a');
    expect(screen.getByText('Manicure')).toBeTruthy();
    expect(screen.getByText('Escova')).toBeTruthy();

    await userEvent.type(screen.getByLabelText('Buscar serviço'), 'xyz');
    expect(screen.getByText('Nenhum serviço encontrado.')).toBeTruthy();

    // Picking a categoria clears the search.
    await userEvent.click(screen.getByRole('button', { name: 'Cabelo' }));
    expect((screen.getByLabelText('Buscar serviço') as HTMLInputElement).value).toBe('');
    expect(screen.getByText('Escova')).toBeTruthy();
    expect(screen.queryByText('Manicure')).toBeNull();
  });

  it('pre-fills the WhatsApp message with the clicked service', async () => {
    mockPagina(dadosBase);
    renderPagina();

    const principal = await screen.findByRole('link', { name: 'Agendar pelo WhatsApp' });
    expect(principal.getAttribute('href')).toMatch(/^https:\/\/wa\.me\/5511987654321\?text=/);

    const escova = screen.getByRole('link', { name: 'Agendar Escova pelo WhatsApp' });
    expect(decodeURIComponent(escova.getAttribute('href')!)).toContain('gostaria de agendar: Escova.');
  });

  it('shows "a partir de" or no price at all, per the gestor setting', async () => {
    mockPagina({ ...dadosBase, exibicaoPrecos: 'a_partir_de' });
    const { unmount } = renderPagina();
    // One categoria shows at a time: Cabelo's Escova, then Unhas' Manicure.
    expect(await screen.findAllByText(/a partir de/)).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Unhas' }));
    expect(screen.getAllByText(/a partir de/)).toHaveLength(1);
    unmount();

    mockPagina({
      ...dadosBase,
      exibicaoPrecos: 'ocultar',
      servicos: dadosBase.servicos.map((s) => ({ ...s, valor: null })),
    });
    renderPagina();
    await screen.findByText('Escova');
    expect(screen.queryByText(/R\$/)).toBeNull();
  });

  it('shows "a partir de" on a serviço priced that way, even with prices shown plainly', async () => {
    mockPagina({
      ...dadosBase,
      servicos: [
        { id: 1, nome: 'Escova', categoria: 'Cabelo', duracaoMinutos: 45, valor: 60 },
        { id: 3, nome: 'Mechas', categoria: 'Cabelo', duracaoMinutos: 120, valor: 200, aPartirDe: true },
      ],
    });
    renderPagina();
    await screen.findByText('Mechas');
    // Only Mechas is "a partir de"; Escova keeps its plain price.
    expect(screen.getAllByText(/a partir de/)).toHaveLength(1);
    expect(screen.getByText(/a partir de/).parentElement!.textContent).toMatch(/200,00/);
  });

  it('hides the WhatsApp buttons when the salão has no phone', async () => {
    mockPagina({ ...dadosBase, telefone: null });
    renderPagina();
    await screen.findByText('Escova');
    expect(screen.queryByRole('link', { name: /WhatsApp/ })).toBeNull();
  });

  it('flags a preview of an unpublished page', async () => {
    mockPagina({ ...dadosBase, preview: true });
    renderPagina();
    expect(await screen.findByText(/ainda não foi publicada/)).toBeTruthy();
  });

  it('shows a neutral not-found message on 404', async () => {
    vi.mocked(api.get).mockRejectedValue({ response: { status: 404 } });
    renderPagina('nao-existe');
    expect(await screen.findByText('Página não encontrada')).toBeTruthy();
  });
});

describe('PaginaPublica com marca própria', () => {
  beforeEach(() => {
    vi.mocked(api.get).mockReset();
  });

  it("uses Nosso Ritual's own logo and palette, leaving other salões on the default look", async () => {
    mockPagina({ ...dadosBase, nome: 'Nosso Ritual', slug: 'nosso-ritual' });
    const { container } = renderPagina('nosso-ritual');

    const titulo = await screen.findByRole('heading', { level: 1, name: 'Nosso Ritual' });
    expect(titulo.querySelector('img')?.getAttribute('src')).toBe('/marcas/nosso-ritual/logo-vertical.png');
    const raiz = container.firstElementChild as HTMLElement;
    expect(raiz.style.getPropertyValue('--pp-tinta')).toBe('38 26 22'); // marrom profundo #261A16
  });

  it('keeps the unbranded look on "not found", even for a branded slug', async () => {
    vi.mocked(api.get).mockRejectedValue(new Error('404'));
    const { container } = renderPagina('nosso-ritual');

    await screen.findByText('Página não encontrada');
    expect((container.firstElementChild as HTMLElement).style.getPropertyValue('--pp-tinta')).toBe('28 26 23');
  });
});

describe('PaginaPublica: agendar online', () => {
  const online = [
    {
      id: 1,
      nome: 'Escova',
      categoria: 'Cabelo',
      duracaoMinutos: 45,
      valor: 60,
      profissionais: [
        { id: 10, nome: 'Ana Souza' },
        { id: 11, nome: 'Bia Lima' },
      ],
    },
  ];
  const amanha = new Date();
  amanha.setDate(amanha.getDate() + 1);
  const dataAmanha = `${amanha.getFullYear()}-${String(amanha.getMonth() + 1).padStart(2, '0')}-${String(amanha.getDate()).padStart(2, '0')}`;
  const dias = [{ data: dataAmanha, horarios: ['09:00', '09:15', '14:30'] }];

  beforeEach(() => {
    vi.mocked(api.get).mockReset();
    vi.mocked(api.post).mockReset();
    localStorage.clear();
  });

  it('books a serviço: profissional, day and time, then creating the account', async () => {
    mockPagina(dadosBase, online, dias);
    vi.mocked(api.post).mockImplementation(async (url: string) => {
      if (url.endsWith('/conta')) return { data: { token: 'tok-marina', conta: contaMarina } };
      return { data: { servico: 'Escova', profissional: 'Bia Lima', data: dataAmanha, hora: '14:30', nome: 'Marina Lopes' } };
    });
    renderPagina();

    // Manicure (not bookable) keeps WhatsApp; a bookable serviço opens the panel on itself.
    fireEvent.click(await screen.findByRole('button', { name: 'Unhas' }));
    expect(screen.getByRole('link', { name: 'Agendar Manicure pelo WhatsApp' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Cabelo' }));
    fireEvent.click(screen.getByRole('button', { name: 'Agendar Escova' }));

    const painel = screen.getByRole('dialog');
    expect(within(painel).getByRole('heading', { name: 'Com quem?' })).toBeTruthy();
    fireEvent.click(within(painel).getByRole('button', { name: 'Bia Lima' }));

    expect(await within(painel).findByRole('button', { name: '14:30' })).toBeTruthy();
    expect(api.get).toHaveBeenCalledWith('/public/saloes/studio-bella/agendamento/horarios', {
      params: { servicoId: 1, profissionalId: 11 },
    });
    expect(within(painel).getByText('Amanhã')).toBeTruthy();
    expect(within(painel).getByText('Tarde')).toBeTruthy();
    fireEvent.click(within(painel).getByRole('button', { name: '14:30' }));
    fireEvent.click(within(painel).getByRole('button', { name: 'Continuar' }));

    // Booking needs an account: sign up right here.
    expect(within(painel).getByRole('heading', { name: 'Entre para agendar' })).toBeTruthy();
    fireEvent.change(within(painel).getByLabelText('Nome completo'), { target: { value: 'Marina Lopes' } });
    fireEvent.change(within(painel).getByLabelText('E-mail'), { target: { value: 'marina@teste.com' } });
    const telefone = within(painel).getByLabelText('Celular (WhatsApp)') as HTMLInputElement;
    fireEvent.change(telefone, { target: { value: '11912345678' } });
    expect(telefone.value).toBe('(11) 91234-5678');
    const cpf = within(painel).getByLabelText('CPF') as HTMLInputElement;
    fireEvent.change(cpf, { target: { value: '52998224725' } });
    expect(cpf.value).toBe('529.982.247-25');
    fireEvent.change(within(painel).getByLabelText('Senha'), { target: { value: 'segredo1' } });

    // No consent, no account.
    fireEvent.click(within(painel).getByRole('button', { name: 'Criar conta' }));
    expect(within(painel).getByRole('alert').textContent).toMatch(/aviso de privacidade/);
    expect(api.post).not.toHaveBeenCalled();
    expect(within(painel).getByRole('link', { name: 'aviso de privacidade' }).getAttribute('href')).toBe(
      '/s/studio-bella/privacidade'
    );
    fireEvent.click(within(painel).getByRole('checkbox'));
    fireEvent.click(within(painel).getByRole('button', { name: 'Criar conta' }));

    expect(await within(painel).findByRole('heading', { name: 'Confirme seu horário' })).toBeTruthy();
    expect(api.post).toHaveBeenCalledWith('/public/saloes/studio-bella/conta', {
      nome: 'Marina Lopes',
      email: 'marina@teste.com',
      telefone: '(11) 91234-5678',
      cpf: '529.982.247-25',
      senha: 'segredo1',
      consentimento: true,
    });
    expect(localStorage.getItem('cliente_token:studio-bella')).toBe('tok-marina');
    fireEvent.click(within(painel).getByRole('button', { name: 'Confirmar agendamento' }));

    expect(await within(painel).findByRole('heading', { name: 'Até breve, Marina!' })).toBeTruthy();
    expect(api.post).toHaveBeenLastCalledWith(
      '/public/saloes/studio-bella/agendamentos',
      { servicoId: 1, profissionalId: 11, data: dataAmanha, hora: '14:30' },
      { headers: { Authorization: 'Bearer tok-marina' } }
    );
  });

  it('sends "sem preferência" as no profissional, and goes back to the times when one was just taken', async () => {
    // Already logged in on this salão's page.
    localStorage.setItem('cliente_token:studio-bella', 'tok-marina');
    mockPagina(dadosBase, online, dias);
    vi.mocked(api.post).mockRejectedValue({
      response: { status: 409, data: { error: 'Esse horário não está mais disponível. Escolha outro, por favor.' } },
    });
    renderPagina();

    fireEvent.click(await screen.findByRole('button', { name: 'Agendar online' }));
    const painel = screen.getByRole('dialog');
    fireEvent.click(within(painel).getByRole('button', { name: /Escova/ }));
    fireEvent.click(within(painel).getByRole('button', { name: /Sem preferência/ }));
    fireEvent.click(await within(painel).findByRole('button', { name: '09:00' }));
    fireEvent.click(within(painel).getByRole('button', { name: 'Continuar' }));
    expect(within(painel).getByText('Marina Lopes')).toBeTruthy();
    fireEvent.click(within(painel).getByRole('button', { name: 'Confirmar agendamento' }));

    expect(await within(painel).findByRole('alert')).toHaveProperty('textContent', 'Esse horário não está mais disponível. Escolha outro, por favor.');
    expect(within(painel).getByRole('heading', { name: 'Escolha dia e horário' })).toBeTruthy();
    expect(vi.mocked(api.post).mock.calls[0][1]).toMatchObject({ profissionalId: null, hora: '09:00' });
  });

  it('closes with Escape', async () => {
    mockPagina(dadosBase, online, dias);
    renderPagina();
    fireEvent.click(await screen.findByRole('button', { name: 'Agendar online' }));
    expect(screen.getByRole('dialog')).toBeTruthy();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('keeps WhatsApp-only booking when nothing can be booked online', async () => {
    mockPagina(dadosBase);
    renderPagina();
    await screen.findByText('Escova');
    expect(screen.queryByRole('button', { name: 'Agendar online' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Agendar pelo WhatsApp' })).toBeTruthy();
  });
});

describe('PaginaPublica: agenda de 3 meses', () => {
  const online = [
    {
      id: 1,
      nome: 'Escova',
      categoria: 'Cabelo',
      duracaoMinutos: 45,
      valor: 60,
      profissionais: [
        { id: 10, nome: 'Ana Souza' },
        { id: 11, nome: 'Bia Lima' },
      ],
    },
    { id: 2, nome: 'Corte', categoria: 'Cabelo', duracaoMinutos: 30, valor: 50, profissionais: [{ id: 10, nome: 'Ana Souza' }] },
  ];
  const paraData = (d: Date) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const hoje = new Date();
  const dataAmanha = paraData(new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate() + 1));
  // Ana works 09:00-12:00 tomorrow with 10:00-11:00 taken; Bia is off.
  const agenda = {
    de: paraData(hoje),
    ate: paraData(new Date(hoje.getFullYear(), hoje.getMonth() + 3, hoje.getDate() - 1)),
    profissionais: [
      { id: 10, nome: 'Ana Souza' },
      { id: 11, nome: 'Bia Lima' },
    ],
    dias: [
      {
        data: dataAmanha,
        profissionais: [
          {
            id: 10,
            expediente: { inicio: '09:00', fim: '12:00' },
            livres: [
              { inicio: '09:00', fim: '10:00' },
              { inicio: '11:00', fim: '12:00' },
            ],
          },
        ],
      },
    ],
  };
  const confirmado = { servico: 'Corte', profissional: 'Ana Souza', data: dataAmanha, hora: '09:00', nome: 'Marina Lopes' };

  beforeEach(() => {
    vi.mocked(api.get).mockReset();
    vi.mocked(api.post).mockReset();
    localStorage.clear();
    localStorage.setItem('cliente_token:studio-bella', 'tok-marina');
  });

  const secaoAgenda = async () => {
    await screen.findByRole('heading', { name: 'Agenda' });
    return within(document.getElementById('agenda')!);
  };

  it("shows every profissional's predicted day and books the serviço picked for a free time", async () => {
    mockPagina(dadosBase, online, [], agenda);
    vi.mocked(api.post).mockResolvedValue({ data: confirmado });
    renderPagina();

    const secao = await secaoAgenda();
    expect(api.get).toHaveBeenCalledWith('/public/saloes/studio-bella/agenda');
    expect(await secao.findByText('Ana Souza')).toBeTruthy();
    expect(secao.getByText('09:00 às 12:00')).toBeTruthy();
    expect(secao.getByText('Não atende neste dia')).toBeTruthy();
    expect(secao.getByLabelText('10:00 ocupado')).toBeTruthy();

    fireEvent.click(secao.getByRole('button', { name: '09:00 com Ana Souza' }));
    const painel = screen.getByRole('dialog');
    expect(within(painel).getByRole('heading', { name: 'Qual serviço?' })).toBeTruthy();
    expect(within(painel).getByText(/às 09:00 · com Ana Souza/)).toBeTruthy();
    fireEvent.click(within(painel).getByRole('button', { name: /Corte/ }));
    expect(await within(painel).findByRole('heading', { name: 'Confirme seu horário' })).toBeTruthy();
    fireEvent.click(within(painel).getByRole('button', { name: 'Confirmar agendamento' }));

    expect(await within(painel).findByRole('heading', { name: 'Até breve, Marina!' })).toBeTruthy();
    expect(api.post).toHaveBeenCalledWith(
      '/public/saloes/studio-bella/agendamentos',
      { servicoId: 2, profissionalId: 10, data: dataAmanha, hora: '09:00' },
      { headers: { Authorization: 'Bearer tok-marina' } }
    );
  });

  it('only offers what fits: a time where one serviço fits goes straight to confirming it', async () => {
    mockPagina(dadosBase, online, [], agenda);
    renderPagina();
    const secao = await secaoAgenda();
    // 09:30-10:00 fits the 30-min Corte, not the 45-min Escova.
    fireEvent.click(await secao.findByRole('button', { name: '09:30 com Ana Souza' }));
    const painel = screen.getByRole('dialog');
    expect(await within(painel).findByRole('heading', { name: 'Confirme seu horário' })).toBeTruthy();
    expect(within(painel).getByText('Corte')).toBeTruthy();
  });

  it('narrows the Agenda to one serviço', async () => {
    mockPagina(dadosBase, online, [], agenda);
    renderPagina();
    const secao = await secaoAgenda();
    await secao.findByText('Ana Souza');
    fireEvent.change(secao.getByLabelText('Serviço'), { target: { value: '1' } });
    // Escova doesn't fit at 09:30, and Bia (who also does it) is listed, off.
    expect(secao.getByLabelText('09:30 ocupado')).toBeTruthy();
    expect(secao.getByText('Bia Lima')).toBeTruthy();
    fireEvent.change(secao.getByLabelText('Serviço'), { target: { value: '2' } });
    expect(secao.queryByText('Bia Lima')).toBeNull();
  });

  it('"Agendar" shows 7 days and expands into the Agenda to book further out', async () => {
    mockPagina(dadosBase, online, [{ data: dataAmanha, horarios: ['09:00'] }], agenda);
    vi.mocked(api.post).mockResolvedValue({ data: { ...confirmado, servico: 'Escova', hora: '11:00' } });
    renderPagina();

    fireEvent.click(await screen.findByRole('button', { name: 'Agendar online' }));
    const painel = screen.getByRole('dialog');
    fireEvent.click(within(painel).getByRole('button', { name: /Escova/ }));
    fireEvent.click(within(painel).getByRole('button', { name: 'Ana Souza' }));
    await within(painel).findByRole('button', { name: '09:00' });

    fireEvent.click(within(painel).getByRole('button', { name: 'Ver agenda completa · 3 meses' }));
    expect(within(painel).getByRole('heading', { name: 'Agenda' })).toBeTruthy();
    // Only Ana (the one chosen), only times the Escova fits.
    expect(await within(painel).findByRole('button', { name: '11:00 com Ana Souza' })).toBeTruthy();
    expect(within(painel).getByLabelText('09:30 ocupado')).toBeTruthy();
    expect(within(painel).queryByText('Bia Lima')).toBeNull();
    fireEvent.click(within(painel).getByRole('button', { name: '11:00 com Ana Souza' }));

    expect(within(painel).getByRole('heading', { name: 'Confirme seu horário' })).toBeTruthy();
    fireEvent.click(within(painel).getByRole('button', { name: 'Confirmar agendamento' }));
    expect(await within(painel).findByRole('heading', { name: 'Até breve, Marina!' })).toBeTruthy();
    expect(vi.mocked(api.post).mock.calls[0][1]).toEqual({ servicoId: 1, profissionalId: 10, data: dataAmanha, hora: '11:00' });
  });
});

describe('PaginaPublica: minha conta', () => {
  beforeEach(() => {
    vi.mocked(api.get).mockReset();
    vi.mocked(api.post).mockReset();
    localStorage.clear();
  });

  it('offers Entrar when logged out, and logs in with e-mail and senha', async () => {
    mockPagina(dadosBase);
    vi.mocked(api.post).mockResolvedValue({ data: { token: 'tok-marina', conta: contaMarina } });
    renderPagina();

    fireEvent.click(await screen.findByRole('button', { name: 'Entrar' }));
    const painel = screen.getByRole('dialog');
    fireEvent.change(within(painel).getByLabelText('E-mail'), { target: { value: 'marina@teste.com' } });
    fireEvent.change(within(painel).getByLabelText('Senha'), { target: { value: 'segredo1' } });
    fireEvent.click(within(painel).getAllByRole('button', { name: 'Entrar' }).find((b) => b.getAttribute('type') === 'submit')!);

    expect(await within(painel).findByRole('heading', { name: 'Olá, Marina' })).toBeTruthy();
    expect(api.post).toHaveBeenCalledWith('/public/saloes/studio-bella/conta/login', {
      email: 'marina@teste.com',
      senha: 'segredo1',
    });
    expect(screen.getByRole('button', { name: 'Minha conta' })).toBeTruthy();
  });

  it('shows the client their data with the CPF masked until asked', async () => {
    localStorage.setItem('cliente_token:studio-bella', 'tok-marina');
    mockPagina(dadosBase);
    renderPagina();

    fireEvent.click(await screen.findByRole('button', { name: 'Minha conta' }));
    const painel = screen.getByRole('dialog');
    expect(within(painel).getByText('marina@teste.com')).toBeTruthy();
    expect(within(painel).queryByText(/529\.982\.247-25/)).toBeNull();
    expect(within(painel).getByText(/\*\*\*\.982\.247-\*\*/)).toBeTruthy();
    fireEvent.click(within(painel).getByRole('button', { name: 'Mostrar' }));
    expect(within(painel).getByText(/529\.982\.247-25/)).toBeTruthy();
    expect(api.get).toHaveBeenCalledWith('/public/saloes/studio-bella/conta', {
      headers: { Authorization: 'Bearer tok-marina' },
    });
  });

  it('drops a saved login the server no longer accepts', async () => {
    localStorage.setItem('cliente_token:studio-bella', 'velho');
    vi.mocked(api.get).mockImplementation(async (url: string) => {
      if (url.endsWith('/conta')) throw { response: { status: 401 } };
      if (url.endsWith('/agendamento')) return { data: { servicos: [] } };
      return { data: dadosBase };
    });
    renderPagina();
    expect(await screen.findByRole('button', { name: 'Entrar' })).toBeTruthy();
    await vi.waitFor(() => expect(localStorage.getItem('cliente_token:studio-bella')).toBeNull());
  });
});

describe('PaginaPublica: entradas da conta do cliente', () => {
  beforeEach(() => {
    vi.mocked(api.get).mockReset();
    localStorage.clear();
  });

  it('shows Entrar and Criar conta while logged out, each opening its own tab', async () => {
    mockPagina(dadosBase);
    renderPagina();

    fireEvent.click(await screen.findByRole('button', { name: 'Criar conta' }));
    let painel = screen.getByRole('dialog');
    expect(within(painel).getByRole('tab', { name: 'Criar conta' }).getAttribute('aria-selected')).toBe('true');
    expect(within(painel).getByLabelText('CPF')).toBeTruthy();
    fireEvent.keyDown(document, { key: 'Escape' });

    fireEvent.click(screen.getByRole('button', { name: 'Entrar' }));
    painel = screen.getByRole('dialog');
    expect(within(painel).getByRole('tab', { name: 'Entrar' }).getAttribute('aria-selected')).toBe('true');
    expect(within(painel).queryByLabelText('CPF')).toBeNull();
  });

  it('only offers Minha conta once logged in', async () => {
    localStorage.setItem('cliente_token:studio-bella', 'tok-marina');
    mockPagina(dadosBase);
    renderPagina();
    expect(await screen.findByRole('button', { name: 'Minha conta' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Criar conta' })).toBeNull();
  });

  it('/s/:slug/criar-conta opens sign-up directly', async () => {
    mockPagina(dadosBase);
    render(
      <MemoryRouter initialEntries={['/s/studio-bella/criar-conta']}>
        <Routes>
          <Route path="/s/:slug" element={<PaginaPublica />} />
          <Route path="/s/:slug/criar-conta" element={<PaginaPublica modoConta="cadastrar" />} />
        </Routes>
      </MemoryRouter>
    );
    const painel = await screen.findByRole('dialog');
    expect(within(painel).getByRole('tab', { name: 'Criar conta' }).getAttribute('aria-selected')).toBe('true');
  });
});

describe('PaginaPublica: categorias no agendamento e promoção', () => {
  const online = [
    {
      id: 1,
      nome: 'Escova',
      categoria: 'Cabelo',
      duracaoMinutos: 45,
      valor: 60,
      profissionais: [
        { id: 11, nome: 'Bia Lima' },
        { id: 10, nome: 'Ana Souza' },
      ],
    },
    {
      id: 2,
      nome: 'Manicure',
      categoria: 'Unhas',
      duracaoMinutos: 30,
      valor: 35,
      profissionais: [{ id: 12, nome: 'Carla Dias' }],
    },
  ];

  beforeEach(() => {
    vi.mocked(api.get).mockReset();
    sessionStorage.clear();
    localStorage.clear();
  });

  it('"Agendar online" opens on the categorias, with only who performs the chosen one', async () => {
    mockPagina(dadosBase, online);
    renderPagina();
    fireEvent.click(await screen.findByRole('button', { name: 'Agendar online' }));

    const painel = screen.getByRole('dialog');
    const categorias = within(painel).getByRole('group', { name: 'Categorias' });
    expect(within(categorias).getByRole('button', { name: 'Cabelo', pressed: true })).toBeTruthy();
    expect(within(painel).getByRole('button', { name: /Escova/ })).toBeTruthy();
    expect(within(painel).queryByRole('button', { name: /Manicure/ })).toBeNull();
    expect(within(painel).getByText('Ana Souza · Bia Lima')).toBeTruthy();

    fireEvent.click(within(categorias).getByRole('button', { name: 'Unhas' }));
    expect(within(painel).getByRole('button', { name: /Manicure/ })).toBeTruthy();
    expect(within(painel).queryByRole('button', { name: /Escova/ })).toBeNull();
    expect(within(painel).getByText('Carla Dias')).toBeTruthy();
  });

  it("shows who performs the page's chosen categoria under its serviços", async () => {
    mockPagina(dadosBase, online);
    renderPagina();
    const quemAtende = async () => within(await screen.findByRole('group', { name: 'Quem atende' }));
    expect((await quemAtende()).getByText((_, el) => el?.tagName === 'P' && el.textContent === 'Ana Souza · Bia Lima')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Unhas' }));
    expect((await quemAtende()).getByText('Carla Dias')).toBeTruthy();
    expect((await quemAtende()).queryByText('Ana Souza')).toBeNull();
  });

  it('announces the promoção in a corner alert that leads to its section, and remembers it was closed', async () => {
    const promocao = { titulo: 'Black Friday', texto: 'Até 30% off em escova.', ate: '2026-11-28' };
    mockPagina({ ...dadosBase, promocao });
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    const { unmount } = renderPagina();

    const aviso = await screen.findByRole('status', { name: 'Promoção: Black Friday' });
    expect(within(aviso).getByText(/até 28\/11/)).toBeTruthy();
    expect(screen.getByText('Até 30% off em escova.')).toBeTruthy();
    fireEvent.click(within(aviso).getByRole('button', { name: /Ver promoção/ }));
    expect(scroll).toHaveBeenCalled();
    expect(screen.queryByRole('status', { name: 'Promoção: Black Friday' })).toBeNull();

    unmount();
    renderPagina();
    await screen.findByText('Até 30% off em escova.');
    await new Promise((r) => setTimeout(r, 700));
    expect(screen.queryByRole('status', { name: 'Promoção: Black Friday' })).toBeNull();
  });

  it('shows no alert without a promoção', async () => {
    mockPagina(dadosBase);
    renderPagina();
    await screen.findByText('Escova');
    await new Promise((r) => setTimeout(r, 700));
    expect(screen.queryByRole('status')).toBeNull();
  });
});

describe('PaginaPublica: profissionais', () => {
  const paraData = (d: Date) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const hoje = new Date();
  const dataAmanha = paraData(new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate() + 1));
  const online = [
    {
      id: 1,
      nome: 'Escova',
      categoria: 'Cabelo',
      duracaoMinutos: 45,
      valor: 60,
      profissionais: [
        { id: 10, nome: 'Ana Souza' },
        { id: 11, nome: 'Bia Lima' },
      ],
    },
    { id: 2, nome: 'Manicure', categoria: 'Unhas', duracaoMinutos: 30, valor: 35, profissionais: [{ id: 11, nome: 'Bia Lima' }] },
  ];
  // Tomorrow: Ana 09:00-11:00 with 10:00-11:00 taken; Bia 14:00-16:00, all free.
  const agenda = {
    de: paraData(hoje),
    ate: paraData(new Date(hoje.getFullYear(), hoje.getMonth() + 3, hoje.getDate() - 1)),
    profissionais: [
      { id: 10, nome: 'Ana Souza' },
      { id: 11, nome: 'Bia Lima' },
    ],
    dias: [
      {
        data: dataAmanha,
        profissionais: [
          { id: 10, expediente: { inicio: '09:00', fim: '11:00' }, livres: [{ inicio: '09:00', fim: '10:00' }] },
          { id: 11, expediente: { inicio: '14:00', fim: '16:00' }, livres: [{ inicio: '14:00', fim: '16:00' }] },
        ],
      },
    ],
  };

  beforeEach(() => {
    vi.mocked(api.get).mockReset();
    vi.mocked(api.post).mockReset();
    sessionStorage.clear();
    localStorage.clear();
    localStorage.setItem('cliente_token:studio-bella', 'tok-marina');
  });

  const secao = async () => {
    await screen.findByRole('heading', { name: 'Profissionais' });
    return within(document.getElementById('profissionais')!);
  };

  it('lists each profissional with their categorias and next free time, and opens one agenda at a time', async () => {
    mockPagina(dadosBase, online, [], agenda);
    renderPagina();
    const s = await secao();

    const ana = await s.findByRole('button', { name: 'Ver a agenda de Ana Souza', pressed: true });
    expect(within(ana).getByText('Cabelo')).toBeTruthy();
    expect(within(ana).getByText((_, el) => el?.textContent === 'Próximo horárioamanhã, 09:00')).toBeTruthy();
    const bia = s.getByRole('button', { name: 'Ver a agenda de Bia Lima', pressed: false });
    expect(within(bia).getByText('Cabelo · Unhas')).toBeTruthy();

    // Only Ana's day: her free time, her taken one, nobody else.
    expect(await s.findByRole('button', { name: '09:00 com Ana Souza' })).toBeTruthy();
    expect(s.getByLabelText('10:00 ocupado')).toBeTruthy();
    expect(s.queryByRole('button', { name: /com Bia Lima/ })).toBeNull();

    fireEvent.click(bia);
    expect(s.getByText('Agenda de Bia Lima')).toBeTruthy();
    expect(await s.findByRole('button', { name: '14:00 com Bia Lima' })).toBeTruthy();
    expect(s.queryByRole('button', { name: /com Ana Souza/ })).toBeNull();
  });

  it("books with the chosen profissional from their agenda", async () => {
    mockPagina(dadosBase, online, [], agenda);
    vi.mocked(api.post).mockResolvedValue({
      data: { servico: 'Escova', profissional: 'Ana Souza', data: dataAmanha, hora: '09:00', nome: 'Marina Lopes' },
    });
    renderPagina();
    const s = await secao();

    // Only Escova (Ana's one serviço) fits: straight to confirming.
    fireEvent.click(await s.findByRole('button', { name: '09:00 com Ana Souza' }));
    const painel = screen.getByRole('dialog');
    expect(await within(painel).findByRole('heading', { name: 'Confirme seu horário' })).toBeTruthy();
    fireEvent.click(within(painel).getByRole('button', { name: 'Confirmar agendamento' }));
    expect(await within(painel).findByRole('heading', { name: 'Até breve, Marina!' })).toBeTruthy();
    expect(vi.mocked(api.post).mock.calls[0][1]).toEqual({ servicoId: 1, profissionalId: 10, data: dataAmanha, hora: '09:00' });
  });

  it('a name under "Quem atende" opens that profissional\'s agenda', async () => {
    mockPagina(dadosBase, online, [], agenda);
    renderPagina();
    const quemAtende = within(await screen.findByRole('group', { name: 'Quem atende' }));
    fireEvent.click(quemAtende.getByRole('button', { name: 'Ver a agenda de Bia Lima' }));
    const s = await secao();
    expect(s.getByRole('button', { name: 'Ver a agenda de Bia Lima', pressed: true })).toBeTruthy();
    expect(await s.findByRole('button', { name: '14:00 com Bia Lima' })).toBeTruthy();
  });

  const renderPaginaDoProfissional = (profissional: string) =>
    render(
      <MemoryRouter initialEntries={[`/s/studio-bella/profissionais/${profissional}`]}>
        <Routes>
          <Route path="/s/:slug" element={<PaginaPublica />} />
          <Route path="/s/:slug/profissionais/:profissional" element={<PaginaPublica />} />
        </Routes>
      </MemoryRouter>
    );

  it("links each profissional's own page", async () => {
    mockPagina(dadosBase, online, [], agenda);
    renderPagina();
    const s = await secao();
    fireEvent.click(await s.findByRole('button', { name: 'Ver a agenda de Bia Lima' }));
    expect(s.getByRole('link', { name: 'Página de Bia →' }).getAttribute('href')).toBe('/s/studio-bella/profissionais/bia-lima');
  });

  it("a profissional's own link opens only their page and agenda, and books with them", async () => {
    mockPagina(dadosBase, online, [], agenda);
    vi.mocked(api.post).mockResolvedValue({
      data: { servico: 'Manicure', profissional: 'Bia Lima', data: dataAmanha, hora: '14:00', nome: 'Marina Lopes' },
    });
    renderPaginaDoProfissional('bia-lima');

    expect(await screen.findByRole('heading', { name: 'Bia Lima' })).toBeTruthy();
    // Not the salão's whole page, and nobody else's cards.
    expect(screen.queryByRole('heading', { name: 'Serviços' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Ver a agenda de Ana Souza' })).toBeNull();
    expect(screen.getByRole('link', { name: '← Todos os profissionais' }).getAttribute('href')).toBe('/s/studio-bella#profissionais');

    fireEvent.change(await screen.findByLabelText('Serviço'), { target: { value: '2' } });
    fireEvent.click(await screen.findByRole('button', { name: '14:00 com Bia Lima' }));
    const painel = screen.getByRole('dialog');
    expect(await within(painel).findByRole('heading', { name: 'Confirme seu horário' })).toBeTruthy();
    fireEvent.click(within(painel).getByRole('button', { name: 'Confirmar agendamento' }));
    expect(await within(painel).findByRole('heading', { name: 'Até breve, Marina!' })).toBeTruthy();
    expect(vi.mocked(api.post).mock.calls[0][1]).toEqual({ servicoId: 2, profissionalId: 11, data: dataAmanha, hora: '14:00' });
  });

  const perfis = [
    { id: 10, instagram: 'ana.cabelos', bio: 'Especialista em cachos.' },
    { id: 11, instagram: null, bio: null },
  ];

  it('shows the chosen profissional\'s bio and Instagram button', async () => {
    mockPagina(dadosBase, online, [], agenda, perfis);
    renderPagina();
    const s = await secao();
    expect(await s.findByText('Especialista em cachos.')).toBeTruthy();
    expect(s.getByRole('link', { name: 'Instagram de @ana.cabelos' }).getAttribute('href')).toBe('https://instagram.com/ana.cabelos');
    fireEvent.click(s.getByRole('button', { name: 'Ver a agenda de Bia Lima' }));
    expect(s.queryByText('Especialista em cachos.')).toBeNull();
    expect(s.queryByRole('link', { name: /Instagram de/ })).toBeNull();
  });

  it("shows them on the profissional's own page too", async () => {
    mockPagina(dadosBase, online, [], agenda, perfis);
    renderPaginaDoProfissional('ana-souza');
    expect(await screen.findByText('Especialista em cachos.')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Instagram de @ana.cabelos' })).toBeTruthy();
  });

  it('an unknown profissional link says so and points back to the salão', async () => {
    mockPagina(dadosBase, online, [], agenda);
    renderPaginaDoProfissional('quem-saiu');
    expect(await screen.findByRole('heading', { name: 'Profissional não encontrado' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Ver os profissionais do Studio Bella' })).toBeTruthy();
  });

  it('has no Profissionais section without online booking', async () => {
    mockPagina(dadosBase);
    renderPagina();
    await screen.findByRole('heading', { name: 'Studio Bella' });
    expect(screen.queryByRole('heading', { name: 'Profissionais' })).toBeNull();
  });
});
