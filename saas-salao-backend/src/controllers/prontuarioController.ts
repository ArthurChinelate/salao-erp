import { createHash } from "crypto";
import { Request, Response } from "express";
import { PoolClient } from "pg";
import { queryWithTenant, withTenantTransaction } from "../config/db";
import { auditar } from "../auditoria/auditoria";
import { perfilDe } from "../auth/permissoes";

// Prontuário da cliente: anamnese (modelos configuráveis), fórmulas
// químicas, alergias, observações, termos de consentimento assinados e
// fotos antes/depois. Registros são só inserção; corrigir é invalidar com
// motivo e lançar de novo, para o histórico técnico nunca se perder.

class ErroPront extends Error {
  constructor(
    public httpStatus: number,
    message: string,
  ) {
    super(message);
  }
}
const falha = (res: Response, e: any, ctx: string) => {
  if (e instanceof ErroPront)
    return res.status(e.httpStatus).json({ error: e.message });
  console.error(`[ERROR] ${ctx}:`, e);
  res.status(500).json({ error: "Erro interno no servidor." });
};

const TIPOS_CAMPO = ["texto", "sim_nao", "numero", "escolha"];
const TIPOS_REGISTRO = ["anamnese", "formula", "alergia", "observacao"];
const GRAVIDADES = ["leve", "moderada", "grave"];
const MAX_FOTO = 2 * 1024 * 1024;

// O profissional só abre o prontuário de quem já atendeu ou tem horário com ele.
const garantirAcesso = async (
  client: PoolClient,
  req: Request,
  clienteId: unknown,
) => {
  const {
    rows: [c],
  } = await client.query(`SELECT id FROM clientes WHERE id = $1`, [clienteId]);
  if (!c) throw new ErroPront(404, "Cliente não encontrada.");
  if (perfilDe(req.user!) !== "profissional") return;
  const {
    rows: [v],
  } = await client.query(
    `SELECT 1 FROM agendamentos a JOIN profissionais p ON p.id = a.profissional_id
     WHERE a.cliente_id = $1 AND p.usuario_id = $2 LIMIT 1`,
    [clienteId, req.user!.id],
  );
  if (!v)
    throw new ErroPront(403, "Você só vê o prontuário de clientes que atende.");
};

// ---------- Modelos de anamnese ----------

const validarCampos = (campos: unknown) => {
  if (!Array.isArray(campos) || campos.length === 0 || campos.length > 80)
    return null;
  const ids = new Set<string>();
  for (const c of campos as any[]) {
    if (
      !c ||
      typeof c.id !== "string" ||
      !/^[a-z0-9_]{1,40}$/.test(c.id) ||
      ids.has(c.id)
    )
      return null;
    if (
      typeof c.rotulo !== "string" ||
      !c.rotulo.trim() ||
      !TIPOS_CAMPO.includes(c.tipo)
    )
      return null;
    if (
      c.tipo === "escolha" &&
      (!Array.isArray(c.opcoes) || c.opcoes.length < 2)
    )
      return null;
    ids.add(c.id);
  }
  return (campos as any[]).map((c) => ({
    id: c.id,
    rotulo: c.rotulo.trim(),
    tipo: c.tipo,
    obrigatorio: !!c.obrigatorio,
    ...(c.tipo === "escolha" ? { opcoes: c.opcoes.map(String) } : {}),
  }));
};

export const listModelos = async (req: Request, res: Response) => {
  try {
    const { rows } = await queryWithTenant(
      req.user!.tenantId,
      `SELECT id, nome, campos, ativo FROM anamnese_modelos ORDER BY nome`,
    );
    res.json(rows);
  } catch (e) {
    falha(res, e, "Falha ao listar modelos de anamnese");
  }
};

export const salvarModelo = async (req: Request, res: Response) => {
  const nome = String(req.body?.nome ?? "").trim();
  const campos = validarCampos(req.body?.campos);
  if (!nome || !campos)
    return res
      .status(400)
      .json({
        error:
          "Informe nome e campos válidos (id, rótulo, tipo texto/sim_nao/numero/escolha).",
      });
  try {
    const params = [nome, JSON.stringify(campos), req.body?.ativo !== false];
    const {
      rows: [m],
    } = req.params.id
      ? await queryWithTenant(
          req.user!.tenantId,
          `UPDATE anamnese_modelos SET nome = $2, campos = $3, ativo = $4 WHERE id = $1 RETURNING *`,
          [req.params.id, ...params],
        )
      : await queryWithTenant(
          req.user!.tenantId,
          `INSERT INTO anamnese_modelos (salao_id, nome, campos, ativo) VALUES ($1, $2, $3, $4) RETURNING *`,
          [req.user!.tenantId, ...params],
        );
    if (!m) return res.status(404).json({ error: "Modelo não encontrado." });
    res.status(req.params.id ? 200 : 201).json(m);
  } catch (e) {
    falha(res, e, "Falha ao salvar modelo de anamnese");
  }
};

// ---------- Prontuário ----------

export const getProntuario = async (req: Request, res: Response) => {
  try {
    const out = await withTenantTransaction(
      req.user!.tenantId,
      async (client) => {
        await garantirAcesso(client, req, req.params.clienteId);
        const reg = await client.query(
          `SELECT r.*, u.nome AS autor, m.nome AS modelo_nome FROM prontuario_registros r
           LEFT JOIN usuarios u ON u.id = r.usuario_id LEFT JOIN anamnese_modelos m ON m.id = r.modelo_id
           WHERE r.cliente_id = $1 ORDER BY r.criado_em DESC, r.id DESC`,
          [req.params.clienteId],
        );
        const cons = await client.query(
          `SELECT id, termo_titulo, termo_versao, nome_assinante, hash_sha256, assinado_em, agendamento_id
           FROM consentimentos_assinados WHERE cliente_id = $1 ORDER BY assinado_em DESC`,
          [req.params.clienteId],
        );
        const fotos = await client.query(
          `SELECT id, momento, legenda, agendamento_id, criado_em FROM cliente_fotos WHERE cliente_id = $1 ORDER BY criado_em DESC`,
          [req.params.clienteId],
        );
        return { reg: reg.rows, cons: cons.rows, fotos: fotos.rows };
      },
    );
    const shape = (r: any) => ({
      id: r.id,
      tipo: r.tipo,
      modeloId: r.modelo_id,
      modelo: r.modelo_nome,
      respostas: r.respostas,
      formula: r.formula,
      texto: r.texto,
      gravidade: r.gravidade,
      agendamentoId: r.agendamento_id,
      autor: r.autor,
      criadoEm: r.criado_em,
      invalidado: !!r.invalidado_em,
      motivoInvalidacao: r.motivo_invalidacao,
    });
    const validos = out.reg.filter((r) => !r.invalidado_em);
    res.json({
      alergias: validos.filter((r) => r.tipo === "alergia").map(shape),
      anamneses: out.reg.filter((r) => r.tipo === "anamnese").map(shape),
      formulas: out.reg.filter((r) => r.tipo === "formula").map(shape),
      observacoes: out.reg.filter((r) => r.tipo === "observacao").map(shape),
      consentimentos: out.cons.map((c) => ({
        id: c.id,
        termo: c.termo_titulo,
        versao: c.termo_versao,
        nomeAssinante: c.nome_assinante,
        hash: c.hash_sha256,
        assinadoEm: c.assinado_em,
        agendamentoId: c.agendamento_id,
      })),
      fotos: out.fotos.map((f) => ({
        id: f.id,
        momento: f.momento,
        legenda: f.legenda,
        agendamentoId: f.agendamento_id,
        criadoEm: f.criado_em,
      })),
    });
  } catch (e) {
    falha(res, e, "Falha ao ler prontuário");
  }
};

const validarFormula = (f: any) => {
  if (
    !f ||
    typeof f !== "object" ||
    !Array.isArray(f.itens) ||
    f.itens.length === 0 ||
    f.itens.length > 30
  )
    return null;
  const itens = [];
  for (const i of f.itens) {
    const quantidade = Number(i?.quantidade);
    const produto = String(i?.produto ?? "").trim();
    if (!produto || !(quantidade > 0) || typeof i?.unidade !== "string")
      return null;
    itens.push({
      produtoId: i.produtoId ? Number(i.produtoId) : null,
      produto,
      quantidade,
      unidade: i.unidade,
    });
  }
  return {
    itens,
    oxidante: f.oxidante ? String(f.oxidante) : null,
    pausaMinutos: f.pausaMinutos != null ? Number(f.pausaMinutos) : null,
    observacao: f.observacao ? String(f.observacao) : null,
  };
};

export const criarRegistro = async (req: Request, res: Response) => {
  const b = req.body ?? {};
  if (!TIPOS_REGISTRO.includes(b.tipo))
    return res
      .status(400)
      .json({
        error: "tipo deve ser anamnese, formula, alergia ou observacao.",
      });
  if (
    b.gravidade !== undefined &&
    b.gravidade !== null &&
    !GRAVIDADES.includes(b.gravidade)
  ) {
    return res
      .status(400)
      .json({ error: "gravidade deve ser leve, moderada ou grave." });
  }
  let formula = null;
  if (b.tipo === "formula") {
    formula = validarFormula(b.formula);
    if (!formula)
      return res
        .status(400)
        .json({
          error:
            "Fórmula precisa de itens: [{ produto, quantidade, unidade }].",
        });
  }
  if (
    (b.tipo === "alergia" || b.tipo === "observacao") &&
    !String(b.texto ?? "").trim()
  ) {
    return res.status(400).json({ error: "Descreva o registro em texto." });
  }
  try {
    const r = await withTenantTransaction(
      req.user!.tenantId,
      async (client) => {
        await garantirAcesso(client, req, req.params.clienteId);
        let respostas = null;
        if (b.tipo === "anamnese") {
          const {
            rows: [m],
          } = await client.query(
            `SELECT campos FROM anamnese_modelos WHERE id = $1 AND ativo`,
            [b.modeloId],
          );
          if (!m) throw new ErroPront(400, "Modelo de anamnese inválido.");
          const resp =
            b.respostas && typeof b.respostas === "object" ? b.respostas : {};
          respostas = {} as Record<string, unknown>;
          for (const c of m.campos) {
            const v = resp[c.id];
            if (v === undefined || v === null || v === "") {
              if (c.obrigatorio)
                throw new ErroPront(400, `Responda: ${c.rotulo}`);
              continue;
            }
            if (c.tipo === "sim_nao" && typeof v !== "boolean")
              throw new ErroPront(400, `${c.rotulo}: responda sim ou não.`);
            if (c.tipo === "numero" && !Number.isFinite(Number(v)))
              throw new ErroPront(400, `${c.rotulo}: informe um número.`);
            if (c.tipo === "escolha" && !c.opcoes.includes(String(v)))
              throw new ErroPront(400, `${c.rotulo}: opção inválida.`);
            respostas[c.id] =
              c.tipo === "numero"
                ? Number(v)
                : c.tipo === "texto" || c.tipo === "escolha"
                  ? String(v)
                  : v;
          }
        }
        const {
          rows: [reg],
        } = await client.query(
          `INSERT INTO prontuario_registros (salao_id, cliente_id, tipo, modelo_id, respostas, formula, texto, gravidade, agendamento_id, usuario_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id, criado_em`,
          [
            req.user!.tenantId,
            req.params.clienteId,
            b.tipo,
            b.tipo === "anamnese" ? b.modeloId : null,
            respostas ? JSON.stringify(respostas) : null,
            formula ? JSON.stringify(formula) : null,
            b.texto ? String(b.texto).trim() : null,
            b.tipo === "alergia" ? (b.gravidade ?? "moderada") : null,
            b.agendamentoId ?? null,
            req.user!.id,
          ],
        );
        // Alergia também acende o alerta de "atenção especial" da cliente.
        if (b.tipo === "alergia")
          await client.query(
            `UPDATE clientes SET atencao_especial = true WHERE id = $1`,
            [req.params.clienteId],
          );
        return reg;
      },
    );
    res.status(201).json(r);
  } catch (e) {
    falha(res, e, "Falha ao gravar registro do prontuário");
  }
};

export const invalidarRegistro = async (req: Request, res: Response) => {
  const motivo = String(req.body?.motivo ?? "").trim();
  if (!motivo) return res.status(400).json({ error: "Informe o motivo." });
  try {
    await withTenantTransaction(req.user!.tenantId, async (client) => {
      const {
        rows: [r],
      } = await client.query(
        `SELECT cliente_id, invalidado_em FROM prontuario_registros WHERE id = $1 FOR UPDATE`,
        [req.params.id],
      );
      if (!r) throw new ErroPront(404, "Registro não encontrado.");
      await garantirAcesso(client, req, r.cliente_id);
      if (r.invalidado_em) throw new ErroPront(400, "Registro já invalidado.");
      await client.query(
        `UPDATE prontuario_registros SET invalidado_em = now(), invalidado_por = $2, motivo_invalidacao = $3 WHERE id = $1`,
        [req.params.id, req.user!.id, motivo],
      );
      await auditar(client, req, {
        acao: "invalidou_registro_prontuario",
        entidade: "prontuario_registro",
        entidadeId: req.params.id,
        detalhes: { motivo },
      });
    });
    res.status(204).end();
  } catch (e) {
    falha(res, e, "Falha ao invalidar registro");
  }
};

// ---------- Termos de consentimento ----------

export const listTermos = async (req: Request, res: Response) => {
  try {
    const { rows } = await queryWithTenant(
      req.user!.tenantId,
      `SELECT id, titulo, texto, versao, ativo FROM termos_consentimento ORDER BY titulo`,
    );
    res.json(rows);
  } catch (e) {
    falha(res, e, "Falha ao listar termos");
  }
};

// Editar o texto de um termo sobe a versão; os já assinados guardam o
// texto da época, então nada muda para trás.
export const salvarTermo = async (req: Request, res: Response) => {
  const titulo = String(req.body?.titulo ?? "").trim();
  const texto = String(req.body?.texto ?? "").trim();
  if (!titulo || texto.length < 20)
    return res.status(400).json({ error: "Informe título e texto do termo." });
  try {
    const {
      rows: [t],
    } = req.params.id
      ? await queryWithTenant(
          req.user!.tenantId,
          `UPDATE termos_consentimento SET titulo = $2, texto = $3, ativo = $4,
             versao = versao + CASE WHEN texto <> $3 THEN 1 ELSE 0 END WHERE id = $1 RETURNING *`,
          [req.params.id, titulo, texto, req.body?.ativo !== false],
        )
      : await queryWithTenant(
          req.user!.tenantId,
          `INSERT INTO termos_consentimento (salao_id, titulo, texto) VALUES ($1, $2, $3) RETURNING *`,
          [req.user!.tenantId, titulo, texto],
        );
    if (!t) return res.status(404).json({ error: "Termo não encontrado." });
    res.status(req.params.id ? 200 : 201).json(t);
  } catch (e) {
    falha(res, e, "Falha ao salvar termo");
  }
};

export const hashConsentimento = (c: {
  clienteId: number;
  termoId: number;
  termoVersao: number;
  texto: string;
  nomeAssinante: string;
  assinaturaPng: string;
  assinadoEm: string;
  ip: string | null;
}) =>
  createHash("sha256")
    .update(
      JSON.stringify([
        c.clienteId,
        c.termoId,
        c.termoVersao,
        c.texto,
        c.nomeAssinante,
        c.assinaturaPng,
        c.assinadoEm,
        c.ip,
      ]),
    )
    .digest("hex");

const PNG_DATA_URL = /^data:image\/png;base64,[A-Za-z0-9+/]+=*$/;

export const assinarTermo = async (req: Request, res: Response) => {
  const { termoId, assinaturaPng, nomeAssinante, agendamentoId } =
    req.body ?? {};
  if (
    typeof assinaturaPng !== "string" ||
    !PNG_DATA_URL.test(assinaturaPng) ||
    assinaturaPng.length > 600_000
  ) {
    return res
      .status(400)
      .json({
        error: "Envie a assinatura desenhada como PNG (data URL, até ~450 KB).",
      });
  }
  if (!String(nomeAssinante ?? "").trim())
    return res.status(400).json({ error: "Informe o nome de quem assina." });
  const ip =
    (req.headers["x-forwarded-for"] as string | undefined)
      ?.split(",")[0]
      ?.trim() ||
    req.ip ||
    null;
  try {
    const out = await withTenantTransaction(
      req.user!.tenantId,
      async (client) => {
        await garantirAcesso(client, req, req.params.clienteId);
        const {
          rows: [t],
        } = await client.query(
          `SELECT * FROM termos_consentimento WHERE id = $1 AND ativo`,
          [termoId],
        );
        if (!t) throw new ErroPront(400, "Termo inválido.");
        const assinadoEm = new Date().toISOString();
        const hash = hashConsentimento({
          clienteId: Number(req.params.clienteId),
          termoId: t.id,
          termoVersao: t.versao,
          texto: t.texto,
          nomeAssinante: String(nomeAssinante).trim(),
          assinaturaPng,
          assinadoEm,
          ip,
        });
        const {
          rows: [c],
        } = await client.query(
          `INSERT INTO consentimentos_assinados (salao_id, cliente_id, termo_id, termo_titulo, termo_versao, texto, nome_assinante,
           assinatura_png, hash_sha256, ip, user_agent, agendamento_id, usuario_id, assinado_em)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14) RETURNING id`,
          [
            req.user!.tenantId,
            req.params.clienteId,
            t.id,
            t.titulo,
            t.versao,
            t.texto,
            String(nomeAssinante).trim(),
            assinaturaPng,
            hash,
            ip,
            String(req.get("user-agent") ?? "").slice(0, 300),
            agendamentoId ?? null,
            req.user!.id,
            assinadoEm,
          ],
        );
        return { id: c.id, hash, assinadoEm };
      },
    );
    res.status(201).json(out);
  } catch (e) {
    falha(res, e, "Falha ao registrar assinatura");
  }
};

// Devolve o termo assinado completo e confere se o hash ainda bate.
export const getConsentimento = async (req: Request, res: Response) => {
  try {
    const c = await withTenantTransaction(
      req.user!.tenantId,
      async (client) => {
        const {
          rows: [c],
        } = await client.query(
          `SELECT * FROM consentimentos_assinados WHERE id = $1`,
          [req.params.id],
        );
        if (!c) throw new ErroPront(404, "Termo assinado não encontrado.");
        await garantirAcesso(client, req, c.cliente_id);
        return c;
      },
    );
    const assinadoEm = new Date(c.assinado_em).toISOString();
    const confere =
      hashConsentimento({
        clienteId: c.cliente_id,
        termoId: c.termo_id,
        termoVersao: c.termo_versao,
        texto: c.texto,
        nomeAssinante: c.nome_assinante,
        assinaturaPng: c.assinatura_png,
        assinadoEm,
        ip: c.ip,
      }) === c.hash_sha256;
    res.json({
      id: c.id,
      clienteId: c.cliente_id,
      termo: c.termo_titulo,
      versao: c.termo_versao,
      texto: c.texto,
      nomeAssinante: c.nome_assinante,
      assinaturaPng: c.assinatura_png,
      hash: c.hash_sha256,
      ip: c.ip,
      userAgent: c.user_agent,
      assinadoEm,
      integridadeOk: confere,
    });
  } catch (e) {
    falha(res, e, "Falha ao ler termo assinado");
  }
};

// ---------- Fotos antes/depois ----------

const IMAGEM = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+=*)$/;

export const enviarFoto = async (req: Request, res: Response) => {
  const { imagem, momento, legenda, agendamentoId } = req.body ?? {};
  const m = typeof imagem === "string" ? IMAGEM.exec(imagem) : null;
  if (!m)
    return res
      .status(400)
      .json({ error: "Envie a foto como data URL JPEG, PNG ou WebP." });
  if (!["antes", "depois", "outro"].includes(momento))
    return res
      .status(400)
      .json({ error: "momento deve ser antes, depois ou outro." });
  const bytes = Buffer.from(m[2], "base64");
  if (bytes.length > MAX_FOTO)
    return res
      .status(413)
      .json({ error: "Foto acima de 2 MB. Reduza a resolução." });
  try {
    const out = await withTenantTransaction(
      req.user!.tenantId,
      async (client) => {
        await garantirAcesso(client, req, req.params.clienteId);
        const {
          rows: [f],
        } = await client.query(
          `INSERT INTO cliente_fotos (salao_id, cliente_id, agendamento_id, momento, mime, conteudo, legenda, usuario_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id, criado_em`,
          [
            req.user!.tenantId,
            req.params.clienteId,
            agendamentoId ?? null,
            momento,
            m[1],
            bytes,
            legenda ?? null,
            req.user!.id,
          ],
        );
        return f;
      },
    );
    res.status(201).json({ id: out.id, criadoEm: out.criado_em });
  } catch (e) {
    falha(res, e, "Falha ao salvar foto");
  }
};

export const getFoto = async (req: Request, res: Response) => {
  try {
    const f = await withTenantTransaction(
      req.user!.tenantId,
      async (client) => {
        const {
          rows: [f],
        } = await client.query(
          `SELECT cliente_id, mime, conteudo FROM cliente_fotos WHERE id = $1`,
          [req.params.id],
        );
        if (!f) throw new ErroPront(404, "Foto não encontrada.");
        await garantirAcesso(client, req, f.cliente_id);
        return f;
      },
    );
    res.setHeader("Content-Type", f.mime);
    res.setHeader("Cache-Control", "private, max-age=3600");
    res.send(f.conteudo);
  } catch (e) {
    falha(res, e, "Falha ao ler foto");
  }
};

export const excluirFoto = async (req: Request, res: Response) => {
  try {
    await withTenantTransaction(req.user!.tenantId, async (client) => {
      const {
        rows: [f],
      } = await client.query(
        `DELETE FROM cliente_fotos WHERE id = $1 RETURNING cliente_id`,
        [req.params.id],
      );
      if (!f) throw new ErroPront(404, "Foto não encontrada.");
      await auditar(client, req, {
        acao: "excluiu_foto_cliente",
        entidade: "cliente_foto",
        entidadeId: req.params.id,
        detalhes: { clienteId: f.cliente_id },
      });
    });
    res.status(204).end();
  } catch (e) {
    falha(res, e, "Falha ao excluir foto");
  }
};
