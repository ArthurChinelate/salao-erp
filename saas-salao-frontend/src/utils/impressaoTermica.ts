// Impressão da NFS-e em impressora térmica de 80 mm (bobina). O navegador
// manda para a impressora instalada no computador (driver do fabricante),
// então não há nada específico de modelo aqui. A bobina tem 80 mm, mas a
// cabeça só imprime uns 72 mm e o driver já desconta a margem esquerda: por
// isso o cupom não fixa o tamanho da página (fica o papel do driver), começa
// rente à esquerda e ocupa no máximo LARGURA_UTIL_MM.

export interface DadosCupomNfse {
  dados: {
    chave: string;
    homologacao: boolean;
    municipioEmissor: string;
    numero: string;
    competencia: string;
    emitidaEm: string;
    numeroDps: string;
    serieDps: string;
    prestador: { documento: string; inscricaoMunicipal: string; nome: string; endereco: string; municipio: string };
    tomador: { documento: string; nome: string } | null;
    servico: { codigo: string; descricaoCodigo: string; descricao: string };
    totais: Record<string, string>;
    informacoes: string;
  };
  nomeFantasia: string | null;
  cancelada: boolean;
  qrCode: string;
}

export const LARGURA_UTIL_MM = 70;

const esc = (v: string) =>
  v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// Chave de 50 dígitos em blocos de 4, em duas linhas fixas (não quebra no meio de um bloco).
const chaveEmGrupos = (chave: string) => {
  const g = (t: string) => t.replace(/(\d{4})(?=\d)/g, '$1 ');
  return chave.length > 28 ? `${g(chave.slice(0, 24))}<br>${g(chave.slice(24))}` : g(chave);
};

export function montarCupomNfse({ dados: d, nomeFantasia, cancelada, qrCode }: DadosCupomNfse): string {
  const linha = (rotulo: string, valor: string) =>
    `<div class="l"><span>${esc(rotulo)}</span><span>${esc(valor)}</span></div>`;
  const totais = Object.entries(d.totais)
    .filter(([, v]) => v !== '-')
    .map(([k, v]) => linha(k, v))
    .join('');
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>NFS-e ${esc(d.numero)}</title>
<style>
  @page { margin: 0; }
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; background: #fff; color: #000; }
  body { width: ${LARGURA_UTIL_MM}mm; max-width: 100%; padding: 2mm 0 4mm; font: 11px/1.3 Arial, Helvetica, sans-serif; overflow-wrap: anywhere; }
  .c { text-align: center; }
  .b { font-weight: bold; }
  .p { font-size: 9px; }
  .g { font-size: 13px; }
  hr { border: 0; border-top: 1px dashed #000; margin: 2mm 0; }
  .l { display: flex; justify-content: space-between; gap: 2mm; }
  .l span:last-child { text-align: right; }
  .aviso { border: 1px solid #000; padding: 1mm; margin: 1.5mm 0; }
  img { display: block; margin: 2mm auto; width: 32mm; height: 32mm; }
  .desc { white-space: pre-line; }
  .chave { letter-spacing: .2px; }
</style></head><body>
  <div class="c b g">${esc(nomeFantasia || d.prestador.nome)}</div>
  ${nomeFantasia ? `<div class="c">${esc(d.prestador.nome)}</div>` : ''}
  <div class="c">CNPJ ${esc(d.prestador.documento)}${d.prestador.inscricaoMunicipal !== '-' ? ` · IM ${esc(d.prestador.inscricaoMunicipal)}` : ''}</div>
  <div class="c p">${esc(d.prestador.endereco)} · ${esc(d.prestador.municipio)}</div>
  <hr>
  <div class="c b">DANFSe simplificado · NFS-e</div>
  <div class="c p">Documento auxiliar da Nota Fiscal de Serviço eletrônica</div>
  ${d.homologacao ? '<div class="c b aviso">EMITIDA EM HOMOLOGAÇÃO<br>SEM VALIDADE JURÍDICA</div>' : ''}
  ${cancelada ? '<div class="c b aviso g">NFS-e CANCELADA</div>' : ''}
  <hr>
  ${linha('NFS-e nº', d.numero)}
  ${linha('Emissão', d.emitidaEm)}
  ${linha('Competência', d.competencia)}
  ${linha('DPS', `${d.numeroDps} / série ${d.serieDps}`)}
  <hr>
  <div class="b">Tomador</div>
  <div>${d.tomador ? `${esc(d.tomador.nome)}<br>CPF/CNPJ ${esc(d.tomador.documento)}` : 'Não identificado'}</div>
  <hr>
  <div class="b">Serviço ${esc(d.servico.codigo)}</div>
  <div class="p">${esc(d.servico.descricaoCodigo)}</div>
  <div class="desc">${esc(d.servico.descricao)}</div>
  <hr>
  ${totais}
  ${d.informacoes ? `<hr><div class="p">${esc(d.informacoes)}</div>` : ''}
  <hr>
  <div class="c b">Consulte pela chave de acesso em nfse.gov.br</div>
  <img src="${qrCode}" alt="QR Code da NFS-e">
  <div class="c p chave">${chaveEmGrupos(esc(d.chave))}</div>
  <div class="c p">${esc(d.municipioEmissor)}</div>
</body></html>`;
}

// Imprime num iframe escondido (não esbarra no bloqueio de pop-up) e o remove
// depois. O navegador abre a caixa de impressão: escolha a térmica de 80 mm.
export function imprimirHtml(html: string) {
  const iframe = document.createElement('iframe');
  iframe.setAttribute('aria-hidden', 'true');
  iframe.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;';
  document.body.appendChild(iframe);
  const doc = iframe.contentDocument!;
  doc.open();
  doc.write(html);
  doc.close();
  const janela = iframe.contentWindow!;
  const imprimir = () => {
    janela.focus();
    janela.print();
    setTimeout(() => iframe.remove(), 60_000);
  };
  // Espera o QR Code (imagem) carregar antes de imprimir.
  const img = doc.querySelector('img');
  if (img && !img.complete) img.addEventListener('load', imprimir, { once: true });
  else setTimeout(imprimir, 50);
}
