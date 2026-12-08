import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import FiscalServicosParceiros from '../src/pages/Configuracoes/FiscalServicosParceiros';
import { api } from '../src/services/api';

vi.mock('../src/services/api', () => ({
  api: { get: vi.fn(), put: vi.fn() },
}));

let servicos = [
  { id: 1, nome: 'Corte', categoria: 'Cabelo', codigoTributacaoNacional: '060101', codigoNbs: null },
  { id: 2, nome: 'Escova', categoria: 'Cabelo', codigoTributacaoNacional: '060101', codigoNbs: null },
  { id: 3, nome: 'Limpeza de pele', categoria: 'Estética', codigoTributacaoNacional: '060101', codigoNbs: null },
  { id: 4, nome: 'Avulso', categoria: null, codigoTributacaoNacional: '060101', codigoNbs: null },
];

describe('FiscalServicosParceiros', () => {
  beforeEach(() => {
    vi.mocked(api.get).mockReset().mockImplementation((url: string) =>
      Promise.resolve({ data: url === '/fiscal/servicos' ? { servicos } : { profissionais: [] } })
    );
    vi.mocked(api.put).mockReset().mockImplementation((url: string, body: any) => {
      if (url === '/fiscal/servicos/categoria') {
        servicos = servicos.map((s) =>
          s.categoria === body.categoria ? { ...s, codigoTributacaoNacional: body.codigoTributacaoNacional.replace(/\D/g, '') } : s
        );
        return Promise.resolve({ data: { atualizados: 1 } });
      }
      return Promise.resolve({ data: { ok: true } });
    });
  });

  it('agrupa por categoria e troca o código de uma categoria inteira', async () => {
    render(<FiscalServicosParceiros />);
    expect(await screen.findByRole('button', { name: /Cabelo/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Estética/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Sem categoria/ })).toBeTruthy();
    // Fechadas: os serviços só aparecem ao abrir a categoria.
    expect(screen.queryByLabelText('Código de tributação de Limpeza de pele')).toBeNull();

    const campo = screen.getByLabelText('Código de tributação da categoria Estética');
    await userEvent.clear(campo);
    await userEvent.type(campo, '06.02.01');
    await userEvent.click(screen.getAllByRole('button', { name: 'Aplicar a todos' })[1]);
    expect(api.put).toHaveBeenCalledWith('/fiscal/servicos/categoria', {
      categoria: 'Estética',
      codigoTributacaoNacional: '06.02.01',
      codigoNbs: null,
    });
    expect(await screen.findByText('Aplicado a 1 serviço.')).toBeTruthy();

    // Abre a categoria e o serviço ainda pode ser editado sozinho, já com o código novo.
    await userEvent.click(screen.getByRole('button', { name: /Estética/ }));
    const individual = screen.getByLabelText('Código de tributação de Limpeza de pele') as HTMLInputElement;
    await waitFor(() => expect(individual.value).toBe('06.02.01'));
  });

  it('edita um serviço individualmente', async () => {
    render(<FiscalServicosParceiros />);
    await userEvent.click(await screen.findByRole('button', { name: /Cabelo/ }));
    const campo = screen.getByLabelText('Código de tributação de Escova');
    await userEvent.clear(campo);
    await userEvent.type(campo, '06.01.02');
    const salvar = screen.getAllByRole('button', { name: 'Salvar' }).find((b) => !(b as HTMLButtonElement).disabled)!;
    await userEvent.click(salvar);
    expect(api.put).toHaveBeenCalledWith('/fiscal/servicos/2', { codigoTributacaoNacional: '06.01.02', codigoNbs: null });
  });
});
