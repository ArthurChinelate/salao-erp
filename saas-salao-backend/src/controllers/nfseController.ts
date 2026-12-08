import { Request, Response } from 'express';
import { queryWithTenant } from '../config/db';
import { CofreIndisponivelError } from '../fiscal/cofre';
import { SemCertificadoError } from '../fiscal/cofreCertificado';
import { cancelarNfse, enfileirarNfseComanda, ErroEmissao, MOTIVOS_CANCELAMENTO } from '../fiscal/nfse';
import { cnpjValido, somenteDigitos } from '../utils/cnpj';
import QRCode from 'qrcode';
import { gerarDanfsePdf, lerDadosDanfse } from '../fiscal/danfse';

// NFS-e (fase 1): emitir a partir de uma comanda fechada, acompanhar a fila,
// baixar o XML, reenviar uma nota que deu erro técnico e cancelar. Também os
// dados fiscais que moram em outras telas: o código de tributação de cada
// serviço e o CNPJ de cada profissional-parceiro.

const falha = (res: Response, error: unknown, contexto: string) => {
  if (error instanceof ErroEmissao) return res.status(error.status).json({ error: error.message });
  if (error instanceof SemCertificadoError) return res.status(400).json({ error: error.message });
  if (error instanceof CofreIndisponivelError) return res.status(503).json({ error: error.message });
  console.error(`[ERROR] ${contexto}:`, error);
  return res.status(500).json({ error: 'Erro interno no servidor.' });
};

const idDe = (v: unknown) => {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : null;
};

const notaParaJson = (n: any) => ({
  id: n.id,
  tipo: n.tipo,
  comandaId: n.comanda_id,
  ambiente: n.ambiente,
  status: n.status,
  serie: n.serie,
  numeroDps: n.numero === null ? null : Number(n.numero),
  idDps: n.id_dps,
  numeroNfse: n.numero_nfse,
  chave: n.chave,
  codigoTributacaoNacional: n.codigo_tributacao_nacional,
  valor: n.valor === null ? null : Number(n.valor),
  motivo: n.motivo,
  tentativas: n.tentativas,
  clienteNome: n.cliente_nome ?? null,
  criadoEm: n.criado_em,
  autorizadaEm: n.autorizada_em,
  canceladaEm: n.cancelada_em,
});

export const emitirNfseComanda = async (req: Request, res: Response) => {
  const comandaId = idDe(req.params.id);
  if (!comandaId) return res.status(400).json({ error: 'Comanda inválida.' });
  try {
    const notas = await enfileirarNfseComanda(req.user!.tenantId, comandaId);
    res.status(201).json({ notas });
  } catch (error) {
    // O índice de "uma nota viva por comanda e código" segurou uma corrida.
    if ((error as { code?: string })?.code === '23505') {
      return res.status(409).json({ error: 'Esta comanda já tem NFS-e emitida ou na fila.' });
    }
    falha(res, error, 'Falha ao emitir NFS-e');
  }
};

export const listarNotas = async (req: Request, res: Response) => {
  const tenantId = req.user!.tenantId;
  const comandaId = req.query.comandaId === undefined ? null : idDe(req.query.comandaId);
  if (req.query.comandaId !== undefined && !comandaId) return res.status(400).json({ error: 'Comanda inválida.' });
  try {
    const { rows } = await queryWithTenant(
      tenantId,
      `SELECT n.id, n.tipo, n.comanda_id, n.ambiente, n.status, n.serie, n.numero, n.id_dps, n.numero_nfse, n.chave,
              n.codigo_tributacao_nacional, n.valor, n.motivo, n.tentativas, n.criado_em, n.autorizada_em,
              n.cancelada_em, cl.nome AS cliente_nome
       FROM notas_fiscais n
       LEFT JOIN comandas co ON co.id = n.comanda_id
       LEFT JOIN clientes cl ON cl.id = co.cliente_id
       WHERE ($1::int IS NULL OR n.comanda_id = $1)
       ORDER BY n.id DESC
       LIMIT 200`,
      [comandaId]
    );
    // Ambiente em que a próxima nota sai: a tela só trata como "viva" a nota desse ambiente.
    const cfg = await queryWithTenant(tenantId, 'SELECT ambiente FROM salao_fiscal LIMIT 1');
    res.json({ notas: rows.map(notaParaJson), ambienteAtual: cfg.rows[0]?.ambiente ?? 'homologacao' });
  } catch (error) {
    falha(res, error, 'Falha ao listar notas');
  }
};

// XML para guardar/conferir: o da NFS-e quando autorizada; antes disso, a DPS.
export const baixarXmlNota = async (req: Request, res: Response) => {
  const notaId = idDe(req.params.id);
  if (!notaId) return res.status(400).json({ error: 'Nota inválida.' });
  try {
    const { rows } = await queryWithTenant(
      req.user!.tenantId,
      'SELECT id, tipo, chave, id_dps, xml_autorizado, xml_assinado, xml_gerado FROM notas_fiscais WHERE id = $1',
      [notaId]
    );
    const n = rows[0];
    if (!n) return res.status(404).json({ error: 'Nota não encontrada.' });
    const xml = n.xml_autorizado ?? n.xml_assinado ?? n.xml_gerado;
    if (!xml) return res.status(404).json({ error: 'Esta nota ainda não tem XML.' });
    const nome = n.xml_autorizado ? `NFSe-${n.chave}.xml` : `${n.id_dps ?? `nota-${n.id}`}.xml`;
    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${nome}"`);
    res.send(xml);
  } catch (error) {
    falha(res, error, 'Falha ao baixar XML');
  }
};

// DANFSe em PDF, gerado na hora a partir do XML autorizado (a API nacional
// que gerava o PDF foi suspensa). Nota cancelada sai com a marca d'água.
export const baixarPdfNota = async (req: Request, res: Response) => {
  const notaId = idDe(req.params.id);
  if (!notaId) return res.status(400).json({ error: 'Nota inválida.' });
  const tenantId = req.user!.tenantId;
  try {
    const { rows } = await queryWithTenant(
      tenantId,
      `SELECT n.tipo, n.status, n.chave, n.numero_nfse, n.xml_autorizado, f.inscricao_municipal
       FROM notas_fiscais n LEFT JOIN salao_fiscal f ON f.salao_id = n.salao_id
       WHERE n.id = $1`,
      [notaId]
    );
    const n = rows[0];
    if (!n) return res.status(404).json({ error: 'Nota não encontrada.' });
    if (n.tipo !== 'nfse' || !n.xml_autorizado) {
      return res.status(409).json({ error: 'O PDF só existe para NFS-e autorizada.' });
    }
    const pdf = await gerarDanfsePdf(n.xml_autorizado, {
      cancelada: n.status === 'cancelada',
      prestador: { inscricaoMunicipal: n.inscricao_municipal },
    });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="DANFSe-${n.numero_nfse ?? n.chave}.pdf"`);
    res.send(pdf);
  } catch (error) {
    falha(res, error, 'Falha ao gerar o PDF da NFS-e');
  }
};

// Dados para imprimir a nota na impressora térmica de 80 mm: o navegador
// monta o cupom e manda para a impressora instalada no computador.
export const dadosImpressaoNota = async (req: Request, res: Response) => {
  const notaId = idDe(req.params.id);
  if (!notaId) return res.status(400).json({ error: 'Nota inválida.' });
  try {
    const { rows } = await queryWithTenant(
      req.user!.tenantId,
      `SELECT n.tipo, n.status, n.xml_autorizado, f.inscricao_municipal, f.nome_fantasia
       FROM notas_fiscais n LEFT JOIN salao_fiscal f ON f.salao_id = n.salao_id
       WHERE n.id = $1`,
      [notaId]
    );
    const n = rows[0];
    if (!n) return res.status(404).json({ error: 'Nota não encontrada.' });
    if (n.tipo !== 'nfse' || !n.xml_autorizado) {
      return res.status(409).json({ error: 'Só dá para imprimir NFS-e autorizada.' });
    }
    const dados = lerDadosDanfse(n.xml_autorizado);
    if (n.inscricao_municipal && dados.prestador.inscricaoMunicipal === '-') {
      dados.prestador.inscricaoMunicipal = n.inscricao_municipal;
    }
    res.json({
      dados,
      nomeFantasia: n.nome_fantasia,
      cancelada: n.status === 'cancelada',
      qrCode: await QRCode.toDataURL(dados.urlConsulta, { margin: 0, width: 220, errorCorrectionLevel: 'M' }),
    });
  } catch (error) {
    falha(res, error, 'Falha ao preparar a impressão da NFS-e');
  }
};

// Só para 'erro' (falha técnica depois de várias tentativas): volta para a
// fila com a mesma DPS, o que é seguro porque o worker confere na Sefin se
// ela já virou nota. Uma nota 'rejeitada' não volta: corrige-se o dado e
// emite-se de novo (DPS nova).
export const reenviarNota = async (req: Request, res: Response) => {
  const notaId = idDe(req.params.id);
  if (!notaId) return res.status(400).json({ error: 'Nota inválida.' });
  try {
    const { rows } = await queryWithTenant(
      req.user!.tenantId,
      `UPDATE notas_fiscais SET status = 'pendente', tentativas = 1, proxima_tentativa_em = now(), motivo = NULL,
         atualizado_em = now()
       WHERE id = $1 AND status = 'erro' RETURNING id`,
      [notaId]
    );
    if (!rows[0]) return res.status(409).json({ error: 'Só uma nota com erro de envio pode ser reenviada.' });
    res.json({ ok: true });
  } catch (error) {
    falha(res, error, 'Falha ao reenviar nota');
  }
};

export const cancelarNota = async (req: Request, res: Response) => {
  const notaId = idDe(req.params.id);
  if (!notaId) return res.status(400).json({ error: 'Nota inválida.' });
  const { motivo, justificativa } = req.body as { motivo?: unknown; justificativa?: unknown };
  if (typeof motivo !== 'string' || !(motivo in MOTIVOS_CANCELAMENTO)) {
    return res.status(400).json({ error: 'Motivo deve ser 1 (erro na emissão), 2 (serviço não prestado) ou 9 (outros).' });
  }
  if (typeof justificativa !== 'string') {
    return res.status(400).json({ error: 'Escreva a justificativa do cancelamento.' });
  }
  try {
    await cancelarNfse(req.user!.tenantId, notaId, {
      motivo: motivo as '1' | '2' | '9',
      justificativa,
      usuarioId: req.user!.id,
    });
    res.json({ ok: true });
  } catch (error) {
    falha(res, error, 'Falha ao cancelar NFS-e');
  }
};

// --- Dados fiscais de serviços e parceiros ---

export const listarServicosFiscais = async (req: Request, res: Response) => {
  try {
    const { rows } = await queryWithTenant(
      req.user!.tenantId,
      `SELECT id, nome_mostra, categoria, codigo_tributacao_nacional, codigo_nbs FROM servicos
       WHERE removido_em IS NULL ORDER BY categoria NULLS LAST, nome_mostra`
    );
    res.json({
      servicos: rows.map((s) => ({
        id: s.id,
        nome: s.nome_mostra,
        categoria: s.categoria,
        codigoTributacaoNacional: s.codigo_tributacao_nacional,
        codigoNbs: s.codigo_nbs,
      })),
    });
  } catch (error) {
    falha(res, error, 'Falha ao listar serviços fiscais');
  }
};

// Código de tributação (6 dígitos) e NBS opcional (9 dígitos) vindos do corpo.
const codigosDoCorpo = (body: any): { cTribNac: string; nbs: string | null } | { erro: string } => {
  const cTribNac = somenteDigitos(body?.codigoTributacaoNacional);
  const nbsBruto = body?.codigoNbs;
  const nbs = nbsBruto === null || nbsBruto === undefined || nbsBruto === '' ? null : somenteDigitos(nbsBruto);
  if (!/^\d{6}$/.test(cTribNac)) return { erro: 'Código de tributação nacional tem 6 dígitos (ex.: 06.01.01).' };
  if (nbs !== null && !/^\d{9}$/.test(nbs)) return { erro: 'Código NBS tem 9 dígitos.' };
  return { cTribNac, nbs };
};

export const atualizarServicoFiscal = async (req: Request, res: Response) => {
  const servicoId = idDe(req.params.id);
  if (!servicoId) return res.status(400).json({ error: 'Serviço inválido.' });
  const c = codigosDoCorpo(req.body);
  if ('erro' in c) return res.status(400).json({ error: c.erro });
  try {
    const { rows } = await queryWithTenant(
      req.user!.tenantId,
      `UPDATE servicos SET codigo_tributacao_nacional = $2, codigo_nbs = $3 WHERE id = $1 RETURNING id`,
      [servicoId, c.cTribNac, c.nbs]
    );
    if (!rows[0]) return res.status(404).json({ error: 'Serviço não encontrado.' });
    res.json({ ok: true });
  } catch (error) {
    falha(res, error, 'Falha ao salvar código do serviço');
  }
};

// Mesmo código para todos os serviços de uma categoria (null = sem categoria).
export const atualizarCategoriaFiscal = async (req: Request, res: Response) => {
  const bruta = req.body?.categoria;
  if (bruta !== null && typeof bruta !== 'string') return res.status(400).json({ error: 'Categoria inválida.' });
  const c = codigosDoCorpo(req.body);
  if ('erro' in c) return res.status(400).json({ error: c.erro });
  try {
    const { rowCount } = await queryWithTenant(
      req.user!.tenantId,
      `UPDATE servicos SET codigo_tributacao_nacional = $2, codigo_nbs = $3
       WHERE removido_em IS NULL AND categoria IS NOT DISTINCT FROM $1`,
      [bruta, c.cTribNac, c.nbs]
    );
    if (!rowCount) return res.status(404).json({ error: 'Nenhum serviço nessa categoria.' });
    res.json({ atualizados: rowCount });
  } catch (error) {
    falha(res, error, 'Falha ao salvar o código da categoria');
  }
};

export const listarParceiros = async (req: Request, res: Response) => {
  try {
    const { rows } = await queryWithTenant(
      req.user!.tenantId,
      `SELECT p.id, u.nome, p.parceiro_cnpj, p.parceiro_razao_social
       FROM profissionais p JOIN usuarios u ON u.id = p.usuario_id
       WHERE p.removido_em IS NULL ORDER BY u.nome`
    );
    res.json({
      profissionais: rows.map((p) => ({
        id: p.id,
        nome: p.nome,
        parceiroCnpj: p.parceiro_cnpj,
        parceiroRazaoSocial: p.parceiro_razao_social,
      })),
    });
  } catch (error) {
    falha(res, error, 'Falha ao listar parceiros');
  }
};

export const atualizarParceiro = async (req: Request, res: Response) => {
  const profissionalId = idDe(req.params.id);
  if (!profissionalId) return res.status(400).json({ error: 'Profissional inválido.' });
  const bruto = req.body?.cnpj;
  const cnpj = bruto === null || bruto === undefined || bruto === '' ? null : somenteDigitos(bruto);
  if (cnpj !== null && !cnpjValido(cnpj)) return res.status(400).json({ error: 'CNPJ do parceiro inválido.' });
  const razao =
    typeof req.body?.razaoSocial === 'string' && req.body.razaoSocial.trim() ? req.body.razaoSocial.trim().slice(0, 200) : null;
  try {
    const { rows } = await queryWithTenant(
      req.user!.tenantId,
      `UPDATE profissionais SET parceiro_cnpj = $2, parceiro_razao_social = $3 WHERE id = $1 RETURNING id`,
      [profissionalId, cnpj, cnpj ? razao : null]
    );
    if (!rows[0]) return res.status(404).json({ error: 'Profissional não encontrado.' });
    res.json({ ok: true });
  } catch (error) {
    falha(res, error, 'Falha ao salvar parceiro');
  }
};
