import webpush from 'web-push';
import { queryWithTenant } from '../config/db';

// Notificações do portal do profissional: grava no feed (sempre) e envia
// Web Push aos aparelhos inscritos quando as chaves VAPID estão no
// ambiente (VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT). Nunca
// derruba a ação que notificou: falhas só vão para o log.

const configurado = () => {
  const pub = process.env.VAPID_PUBLIC_KEY;
  const priv = process.env.VAPID_PRIVATE_KEY;
  if (!pub || !priv) return false;
  webpush.setVapidDetails(process.env.VAPID_SUBJECT || 'mailto:contato@exemplo.com', pub, priv);
  return true;
};

export const chavePublicaPush = () => process.env.VAPID_PUBLIC_KEY ?? null;

export interface Notificacao {
  titulo: string;
  corpo: string;
  url?: string;
}

export const notificarUsuario = async (tenantId: number, usuarioId: number, n: Notificacao) => {
  try {
    await queryWithTenant(
      tenantId,
      `INSERT INTO notificacoes (salao_id, usuario_id, titulo, corpo, url) VALUES ($1, $2, $3, $4, $5)`,
      [tenantId, usuarioId, n.titulo, n.corpo, n.url ?? null]
    );
    if (!configurado()) return;
    const { rows } = await queryWithTenant(
      tenantId,
      `SELECT id, endpoint, p256dh, auth FROM push_inscricoes WHERE usuario_id = $1`,
      [usuarioId]
    );
    for (const s of rows) {
      try {
        await webpush.sendNotification(
          { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
          JSON.stringify(n),
          { TTL: 3600 }
        );
      } catch (e: any) {
        if (e?.statusCode === 404 || e?.statusCode === 410) {
          await queryWithTenant(tenantId, `DELETE FROM push_inscricoes WHERE id = $1`, [s.id]);
        } else {
          console.error('[WARN] push falhou:', e?.statusCode ?? e);
        }
      }
    }
  } catch (e) {
    console.error('[WARN] notificação falhou:', e);
  }
};

const hhmm = (d: Date) =>
  d.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: process.env.TZ || 'America/Sao_Paulo' });

// Avisa o profissional de um agendamento novo, remarcado ou cancelado.
export const notificarAgendamento = (tenantId: number, agendamentoId: number, evento: 'novo' | 'remarcado' | 'cancelado') => {
  void (async () => {
    try {
      const { rows: [a] } = await queryWithTenant(
        tenantId,
        `SELECT a.inicio, p.usuario_id, c.nome AS cliente, s.nome_mostra AS servico
         FROM agendamentos a JOIN profissionais p ON p.id = a.profissional_id
         JOIN clientes c ON c.id = a.cliente_id JOIN servicos s ON s.id = a.servico_id WHERE a.id = $1`,
        [agendamentoId]
      );
      if (!a) return;
      const titulo = { novo: 'Novo agendamento', remarcado: 'Agendamento remarcado', cancelado: 'Agendamento cancelado' }[evento];
      await notificarUsuario(tenantId, a.usuario_id, {
        titulo,
        corpo: `${a.cliente} · ${a.servico} · ${hhmm(new Date(a.inicio))}`,
        url: '/portal',
      });
    } catch (e) {
      console.error('[WARN] notificarAgendamento falhou:', e);
    }
  })();
};
