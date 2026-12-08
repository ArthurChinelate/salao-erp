import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import NotasFiscaisComanda, { NotaFiscal } from '../src/pages/Agenda/NotasFiscaisComanda';
import { api } from '../src/services/api';

let papel: 'gestor' | 'recepcao' | 'profissional' = 'recepcao';
vi.mock('../src/contexts/AuthContext', () => ({
  useAuth: () => ({ usuario: { id: 1, nome: 'Equipe', papel } }),
}));
vi.mock('../src/services/api', () => ({
  api: { get: vi.fn(), post: vi.fn() },
}));

const nota = (n: Partial<NotaFiscal>): NotaFiscal => ({
  id: 1,
  status: 'autorizada',
  ambiente: 'homologacao',
  numeroDps: 3,
  numeroNfse: '17',
  chave: '1'.repeat(50),
  codigoTributacaoNacional: '060101',
  valor: 90,
  motivo: null,
  ...n,
});

let notas: NotaFiscal[] = [];

describe('NotasFiscaisComanda', () => {
  beforeEach(() => {
    papel = 'recepcao';
    notas = [];
    vi.mocked(api.get).mockReset().mockImplementation(() => Promise.resolve({ data: { notas } }));
    vi.mocked(api.post).mockReset().mockImplementation(() => {
      notas = [nota({ status: 'autorizada' })];
      return Promise.resolve({ data: {} });
    });
  });

  it('recepção emite a NFS-e e vê a nota autorizada', async () => {
    render(<NotasFiscaisComanda comandaId={5} />);
    await userEvent.click(await screen.findByRole('button', { name: 'Emitir NFS-e' }));
    expect(api.post).toHaveBeenCalledWith('/fiscal/comandas/5/nfse');
    expect(await screen.findByText(/NFS-e nº 17/)).toBeTruthy();
    expect(screen.getByText('Autorizada')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Baixar PDF' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Imprimir (80 mm)' })).toBeTruthy();
    // Com nota viva não oferece emitir de novo, e cancelar é só da gestão.
    expect(screen.queryByRole('button', { name: /Emitir/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Cancelar nota' })).toBeNull();
  });

  it('mostra o motivo da recusa e deixa emitir de novo', async () => {
    notas = [nota({ status: 'rejeitada', numeroNfse: null, chave: null, motivo: 'E0008: Data no futuro' })];
    render(<NotasFiscaisComanda comandaId={5} />);
    expect(await screen.findByText('E0008: Data no futuro')).toBeTruthy();
    expect(screen.getByText(/DPS nº 3/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Emitir de novo' })).toBeTruthy();
    // Recusada não tem PDF (não há NFS-e), só o XML da DPS.
    expect(screen.queryByRole('button', { name: 'Baixar PDF' })).toBeNull();
  });

  it('gestor cancela com motivo e justificativa', async () => {
    papel = 'gestor';
    notas = [nota({})];
    render(<NotasFiscaisComanda comandaId={5} />);
    await userEvent.click(await screen.findByRole('button', { name: 'Cancelar nota' }));
    const confirmar = screen.getByRole('button', { name: 'Confirmar cancelamento' }) as HTMLButtonElement;
    expect(confirmar.disabled).toBe(true);
    await userEvent.type(screen.getByPlaceholderText(/Justificativa/), 'Valor lançado errado na comanda');
    await userEvent.click(confirmar);
    await waitFor(() =>
      expect(api.post).toHaveBeenCalledWith('/fiscal/notas/1/cancelar', {
        motivo: '1',
        justificativa: 'Valor lançado errado na comanda',
      })
    );
  });

  it('com o salão em produção, a nota de teste não impede emitir a nota real', async () => {
    notas = [nota({ status: 'autorizada', ambiente: 'homologacao' })];
    vi.mocked(api.get).mockImplementation(() => Promise.resolve({ data: { notas, ambienteAtual: 'producao' } }));
    render(<NotasFiscaisComanda comandaId={5} />);
    await userEvent.click(await screen.findByRole('button', { name: 'Emitir NFS-e' }));
    expect(api.post).toHaveBeenCalledWith('/fiscal/comandas/5/nfse');
  });

  it('não aparece para profissional', async () => {
    papel = 'profissional';
    const { container } = render(<NotasFiscaisComanda comandaId={5} />);
    expect(container.textContent).toBe('');
    expect(api.get).not.toHaveBeenCalled();
  });
});
