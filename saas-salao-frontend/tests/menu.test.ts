import { describe, it, expect } from 'vitest';
import { menuParaPapel } from '../src/config/menu';

// req. §1: "um profissional verá apenas sua agenda e repasses, enquanto
// a recepção verá o painel completo". This file was the root of two
// real bugs fixed this session (unreachable dashboard card, Login.tsx
// bypassing role-aware routing), so it's worth pinning down directly.
describe('menuParaPapel', () => {
  it('profissional sees only Agenda, Receita, Meus horários, Meu perfil and Meu portal', () => {
    const labels = menuParaPapel('profissional').map((i) => i.label);
    expect(labels).toEqual(['Agenda', 'Receita', 'Meus horários', 'Meu perfil', 'Meu portal']);
  });

  it('recepcao sees everything except Configurações', () => {
    const labels = menuParaPapel('recepcao').map((i) => i.label);
    expect(labels).toContain('Visão Geral');
    expect(labels).toContain('Agenda');
    expect(labels).toContain('Atendimentos');
    expect(labels).toContain('Clientes');
    expect(labels).toContain('Reengajamento');
    expect(labels).toContain('Financeiro');
    expect(labels).not.toContain('Receita');
    expect(labels).toContain('Estoque');
    expect(labels).not.toContain('Configurações');
    // Serviços read-only (the page hides its edit controls).
    expect(labels).toContain('Serviços');
    expect(labels).not.toContain('Horários');
  });

  it('gestor is the only role that sees Horários, Configurações and Relatórios', () => {
    const gestorLabels = menuParaPapel('gestor').map((i) => i.label);
    expect(gestorLabels).toContain('Serviços');
    expect(menuParaPapel('profissional').map((i) => i.label)).not.toContain('Serviços');
    for (const label of ['Horários', 'Configurações', 'Relatórios']) {
      expect(gestorLabels).toContain(label);
      for (const papel of ['recepcao', 'profissional'] as const) {
        expect(menuParaPapel(papel).map((i) => i.label)).not.toContain(label);
      }
    }
  });

  it('ERP: contador vê só Finanças e Auditoria; permissões do perfil filtram itens', () => {
    expect(menuParaPapel('contador', ['faturamento.ver', 'fiscal.ver', 'auditoria.ver']).map((i) => i.label)).toEqual(['Finanças', 'Auditoria']);
    const recepcionista = menuParaPapel('recepcao', ['estoque.editar', 'crm.prontuario', 'fiscal.emitir']).map((i) => i.label);
    expect(recepcionista).toContain('CRM e régua');
    expect(recepcionista).not.toContain('Finanças');
    const gerente = menuParaPapel('gestor', ['faturamento.ver', 'financeiro.editar', 'auditoria.ver']).map((i) => i.label);
    expect(gerente).toContain('Finanças');
    expect(gerente).not.toContain('Unidades');
  });
});
