import { describe, it, expect } from 'vitest';
import { montarCupomNfse, DadosCupomNfse } from '../src/utils/impressaoTermica';

const base: DadosCupomNfse = {
  nomeFantasia: 'SALAO EXEMPLO',
  cancelada: false,
  qrCode: 'data:image/png;base64,AAAA',
  dados: {
    chave: '26060022211222333000181000000000000126111756422176',
    homologacao: true,
    municipioEmissor: 'Garanhuns - PE',
    numero: '1',
    competencia: '27/11/2026',
    emitidaEm: '30/11/2026 09:19:07',
    numeroDps: '3',
    serieDps: '900',
    prestador: { documento: '11.222.333/0001-81', inscricaoMunicipal: '123.456-0', nome: 'SALAO EXEMPLO LTDA', endereco: 'R X, 1', municipio: 'Garanhuns / PE' },
    tomador: { documento: '123.456.789-09', nome: 'Ana <b>' },
    servico: { codigo: '06.01.01', descricaoCodigo: 'Cabeleireiros', descricao: 'Corte' },
    totais: { 'Valor do serviço': 'R$ 239,80', 'Retenções': '-', 'Valor líquido da NFS-e': 'R$ 239,80' },
    informacoes: 'Simples Nacional: 6,00 %',
  },
};

describe('cupom da NFS-e para impressora de 80 mm', () => {
  it('cabe na área útil da bobina, com dados, QR e avisos', () => {
    const html = montarCupomNfse(base);
    // Sem tamanho de página fixo e sem margem: cabe nos 72 mm úteis da bobina.
    expect(html).toContain('@page { margin: 0; }');
    expect(html).not.toContain('size: 80mm');
    expect(html).toContain('width: 70mm');
    expect(html).toContain('SALAO EXEMPLO');
    expect(html).toContain('SEM VALIDADE JURÍDICA');
    expect(html).toContain('2606 0022 2112 2233 3000 1810<br>0000');
    expect(html).toContain('src="data:image/png;base64,AAAA"');
    expect(html).toContain('Ana &lt;b&gt;'); // escapa o que vem do XML
    expect(html).not.toContain('Retenções'); // campos vazios ficam de fora
    expect(html).not.toContain('CANCELADA');
  });

  it('nota cancelada sai marcada', () => {
    expect(montarCupomNfse({ ...base, cancelada: true, dados: { ...base.dados, homologacao: false } })).toContain('NFS-e CANCELADA');
  });
});
