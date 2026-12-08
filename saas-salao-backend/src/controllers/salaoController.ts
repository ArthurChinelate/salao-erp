import { normalizarInstagram } from '../utils/instagram';
import { Request, Response } from 'express';
import { pool } from '../config/db';

// saloes has no RLS (see db.ts / authController), so every query here
// filters by id = tenantId explicitly instead of relying on the DB.
const LOGO_URL_MAX_LENGTH = 2_000_000; // ~1.5MB decoded, plenty for a small logo

export const getSalao = async (req: Request, res: Response) => {
  try {
    const result = await pool.query(
      `SELECT id, nome, logo_url, slug, descricao, telefone, endereco, instagram, pagina_publicada, exibicao_precos,
              promocao_ativa, promocao_titulo, promocao_texto, to_char(promocao_ate, 'YYYY-MM-DD') AS promocao_ate
       FROM saloes WHERE id = $1`,
      [req.user!.tenantId]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Salão não encontrado.' });
    }
    const salao = result.rows[0];
    res.json({
      id: salao.id,
      nome: salao.nome,
      logoUrl: salao.logo_url,
      paginaPublica: {
        slug: salao.slug,
        descricao: salao.descricao,
        telefone: salao.telefone,
        endereco: salao.endereco,
        instagram: salao.instagram,
        publicada: salao.pagina_publicada,
        exibicaoPrecos: salao.exibicao_precos,
      },
      promocao: {
        ativa: salao.promocao_ativa,
        titulo: salao.promocao_titulo,
        texto: salao.promocao_texto,
        ate: salao.promocao_ate,
      },
    });
  } catch (error) {
    console.error('[ERROR] Falha ao buscar salão:', error);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};

export const updateSalao = async (req: Request, res: Response) => {
  const { nome, logoUrl } = req.body as { nome?: string; logoUrl?: string | null };

  if (!nome || !nome.trim()) {
    return res.status(400).json({ error: 'nome é obrigatório.' });
  }
  if (logoUrl && logoUrl.length > LOGO_URL_MAX_LENGTH) {
    return res.status(400).json({ error: 'Logo muito grande. Use uma imagem menor.' });
  }

  try {
    await pool.query('UPDATE saloes SET nome = $1, logo_url = $2 WHERE id = $3', [
      nome.trim(),
      logoUrl || null,
      req.user!.tenantId,
    ]);
    res.json({ ok: true });
  } catch (error) {
    console.error('[ERROR] Falha ao atualizar salão:', error);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};

// Settings for the public /s/:slug page (req. módulo 14). Kept apart from
// PUT / so the existing nome/logo form doesn't have to round-trip these.
const SLUG_REGEX = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const EXIBICOES_PRECO = ['exibir', 'a_partir_de', 'ocultar'];

const textoOpcional = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);

export const updatePaginaPublica = async (req: Request, res: Response) => {
  const { slug, descricao, telefone, endereco, instagram, publicada, exibicaoPrecos } = req.body as Record<string, unknown>;

  const slugNormalizado = typeof slug === 'string' ? slug.trim().toLowerCase() : '';
  if (slugNormalizado.length < 3 || slugNormalizado.length > 60 || !SLUG_REGEX.test(slugNormalizado)) {
    return res
      .status(400)
      .json({ error: 'Endereço inválido: use de 3 a 60 letras minúsculas, números e hífens (ex: studio-bella).' });
  }
  if (typeof publicada !== 'boolean') {
    return res.status(400).json({ error: 'publicada deve ser verdadeiro ou falso.' });
  }
  if (typeof exibicaoPrecos !== 'string' || !EXIBICOES_PRECO.includes(exibicaoPrecos)) {
    return res.status(400).json({ error: 'exibicaoPrecos inválido.' });
  }

  const descricaoLimpa = textoOpcional(descricao);
  if (descricaoLimpa && descricaoLimpa.length > 200) {
    return res.status(400).json({ error: 'A frase de apresentação deve ter no máximo 200 caracteres.' });
  }
  const enderecoLimpo = textoOpcional(endereco);
  if (enderecoLimpo && enderecoLimpo.length > 300) {
    return res.status(400).json({ error: 'Endereço muito longo.' });
  }
  // Stored as digits only — it feeds the wa.me link, which takes nothing else.
  const telefoneDigitos = typeof telefone === 'string' ? telefone.replace(/\D/g, '') : '';
  if (telefoneDigitos && (telefoneDigitos.length < 10 || telefoneDigitos.length > 13)) {
    return res.status(400).json({ error: 'Telefone inválido: informe DDD e número.' });
  }
  // Accepts "@studio", "studio" or a pasted profile URL; stores the bare handle.
  const instagramHandle = normalizarInstagram(instagram);
  if (instagramHandle === null) {
    return res.status(400).json({ error: 'Instagram inválido.' });
  }

  try {
    await pool.query(
      `UPDATE saloes SET slug = $1, descricao = $2, telefone = $3, endereco = $4, instagram = $5,
         pagina_publicada = $6, exibicao_precos = $7
       WHERE id = $8`,
      [
        slugNormalizado,
        descricaoLimpa,
        telefoneDigitos || null,
        enderecoLimpo,
        instagramHandle || null,
        publicada,
        exibicaoPrecos,
        req.user!.tenantId,
      ]
    );
    res.json({ ok: true, slug: slugNormalizado });
  } catch (error: any) {
    if (error?.code === '23505') {
      return res.status(409).json({ error: 'Este endereço já está em uso por outro salão.' });
    }
    console.error('[ERROR] Falha ao atualizar página pública:', error);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};

// The página pública's promoção (e.g. Black Friday): a short título and
// texto the page announces in a corner alert and its own section. Kept
// apart from PUT /pagina-publica, like that one is from PUT /.
const DATA_REGEX = /^\d{4}-\d{2}-\d{2}$/;

export const updatePromocao = async (req: Request, res: Response) => {
  const { ativa, titulo, texto, ate } = req.body as Record<string, unknown>;
  if (typeof ativa !== 'boolean') {
    return res.status(400).json({ error: 'ativa deve ser verdadeiro ou falso.' });
  }
  const tituloLimpo = textoOpcional(titulo);
  const textoLimpo = textoOpcional(texto);
  if (tituloLimpo && tituloLimpo.length > 60) {
    return res.status(400).json({ error: 'O título da promoção deve ter no máximo 60 caracteres.' });
  }
  if (textoLimpo && textoLimpo.length > 500) {
    return res.status(400).json({ error: 'O texto da promoção deve ter no máximo 500 caracteres.' });
  }
  if (ativa && !tituloLimpo) {
    return res.status(400).json({ error: 'Dê um título à promoção para ativá-la.' });
  }
  const ateLimpa = textoOpcional(ate);
  if (ateLimpa && (!DATA_REGEX.test(ateLimpa) || Number.isNaN(Date.parse(ateLimpa)))) {
    return res.status(400).json({ error: 'Data final inválida.' });
  }

  try {
    await pool.query(
      `UPDATE saloes SET promocao_ativa = $1, promocao_titulo = $2, promocao_texto = $3, promocao_ate = $4 WHERE id = $5`,
      [ativa, tituloLimpo, textoLimpo, ateLimpa, req.user!.tenantId]
    );
    res.json({ ok: true });
  } catch (error) {
    console.error('[ERROR] Falha ao atualizar promoção:', error);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};
