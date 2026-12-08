# Publicação do Salão ERP (Render + Vercel)

Backend + Postgres persistente no
**Render** (um Blueprint, `render.yaml`) e frontend na **Vercel**. Os dois
republicam sozinhos a cada push na branch `main`, e o backend aplica as
migrações a cada boot (`npm run start` = migrate + serve).

As contas precisam do seu login (OAuth no navegador), então estes passos são
manuais. Custo previsto no Render: web **starter** + Postgres **basic-256mb**
(pagos; o Postgres gratuito expira em 30 dias e apaga os dados).

## 1. Backend + banco (Render)

1. https://render.com → entrar com o GitHub → autorizar o repositório `salao-erp`.
2. **New → Blueprint** → escolher `salao-erp`. O Render lê o `render.yaml` e
   mostra dois recursos: o banco `salao-erp-db` (basic-256mb) e o serviço
   `salao-erp-backend`. `DATABASE_URL` vem do banco automaticamente e
   `JWT_SECRET`/`WHATSAPP_VERIFY_TOKEN` são gerados.
3. Ele pede os valores marcados `sync: false`. Pode deixar vazios os que não for
   usar agora e preencher depois em **Environment**:
   - `PUBLIC_SITE_URL`: a URL da Vercel (passo 2), ex.: `https://salao-erp.vercel.app`.
   - `FISCAL_MASTER_KEY`: `openssl rand -base64 32` (guarde num cofre de senhas).
   - `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY`: `npx web-push generate-vapid-keys`.
   - `VAPID_SUBJECT`: `mailto:` de contato do salão.
   - `WHATSAPP_APP_SECRET` / `WHATSAPP_ACCESS_TOKEN`: só se for ligar a Meta (seção 5).
4. **Apply**. O primeiro deploy mostra `[migrate] applying 0001_init.sql` até a
   `0037_crm_prontuario_regua.sql` e o servidor subindo. `GET /api/health`
   responde `{"ok":true}`.
5. Copie a URL pública do backend (ex.: `https://salao-erp-backend.onrender.com`).
6. Dados de demonstração (opcional): serviço → **Shell** →
   `SEED_SENHA='uma-senha-forte' node dist/seed.js`
   (logins `gestora@`/`recepcao@`/`ana@`… `salaobellavista.com`, com essa senha;
   sem `SEED_SENHA` o seed gera uma aleatória e mostra no fim). Atenção: o seed
   apaga **todos** os salões do banco antes de criar a demonstração, então rode
   só num banco vazio, antes de cadastrar salões reais.
7. Salão real: no mesmo Shell,
   `node dist/criarSalao.js "Nome do Salão" "Nome da Dona" email@exemplo.com <senha>`.
   Esse login entra como **Dono**; filiais são criadas depois em *Gestão → Unidades*.

Trocar de banco no futuro é só mudar `DATABASE_URL` no serviço e redeployar: as
migrações recriam o esquema num banco vazio.

## 2. Frontend (Vercel)

1. Go to https://vercel.com → sign in with GitHub.
2. **Add New → Project** → import the `salao-erp` repo.
3. Set **Root Directory** to `saas-salao-frontend` (Vercel auto-detects Vite).
4. Add an environment variable:
   `VITE_API_URL` = `https://<your-render-backend-url>/api`
5. Deploy. Vercel gives you the shareable link (`https://<project>.vercel.app`).

## 3. Ongoing development

Both Render and Vercel are now connected to GitHub — every `git push` to
`main` triggers a new backend and frontend deploy automatically (Render also
re-runs migrations on every boot via `npm run start`, so new migrations ship
themselves). Point people at the Vercel URL to use the live app.

## 4. Giving others push access

Deploy access above doesn't include write access to the code. To let someone
push commits or open PRs, they need to be a GitHub collaborator on the repo —
send their GitHub username and it can be added with:
```
gh api repos/ArthurChinelate/salao-erp/collaborators/<username> -X PUT
```

## 5. WhatsApp booking bot (Meta Cloud API)

The bot answers clients on the salão's WhatsApp number and books services
(`src/bot/`). It talks to Meta's WhatsApp Business Cloud API through one Meta
app for all salões; each salão connects its own number in Configurações.

1. https://developers.facebook.com → **Create app** → type *Business* → add the
   **WhatsApp** product. Meta gives a free test number to start with; a real
   number needs a verified Meta Business account.
2. On Render, `salao-erp-backend` → **Environment**:
   - `WHATSAPP_APP_SECRET` = Meta app → App settings → Basic → *App secret*.
   - `WHATSAPP_VERIFY_TOKEN` = any random string (the Blueprint generates one).
   - `TZ` = `America/Sao_Paulo` (the Blueprint sets it; times the bot offers
     are computed in the server's timezone).
3. Meta app → WhatsApp → **Configuration** → Webhook:
   callback URL `https://<your-render-backend-url>/api/webhooks/whatsapp`,
   verify token = the `WHATSAPP_VERIFY_TOKEN` value → **Verify and save**, then
   subscribe the **messages** field.
4. In the app, as the salão's gestor: Configurações → WhatsApp do bot →
   "Conexão com a Meta": paste the number's **Phone number ID** and an access
   token (a System User token from Meta Business settings; the temporary token
   on the API setup page expires in 24h), tick "Bot responde
   automaticamente", save.

"Testar o bot" in the same section runs the real dialog without any of the
above, so the flow can be tried before the Meta setup is done.

## 6. Emissão fiscal (certificado A1 dos salões)

The backend keeps each salão's e-CNPJ A1 (.pfx + senha) and NFC-e CSC encrypted
with a master key that lives only in the environment.

1. Generate it once: `openssl rand -base64 32`.
2. On Render, `salao-erp-backend` → **Environment** → `FISCAL_MASTER_KEY` = that value.
   Keep a copy in a password manager: without it the stored certificates can't be
   opened, and changing it means every salão re-uploads its certificate.
3. Redeploy. The log shows `[INFO] Worker fiscal ligado.`; Configurações → Fiscal
   then accepts the certificate and "Testar assinatura" signs a test DPS.

`FISCAL_WORKER=off` keeps the worker from running in a given process.

NFS-e (phase 1) only goes to the Sefin's **produção restrita** (homologação) by
default. Real notes need `FISCAL_PERMITIR_PRODUCAO=true` on the backend *and* the
salão's ambiente set to Produção in Configurações → Fiscal. `FISCAL_SEFIN_URL`
overrides the Sefin host (debugging only).

## 7. Portal do profissional (PWA com push)

Com `VAPID_PUBLIC_KEY`/`VAPID_PRIVATE_KEY`/`VAPID_SUBJECT` no backend, o
profissional abre `/portal` no celular, toca **Ativar** e recebe push de novo
agendamento, cancelamento e remarcação. No Android/Chrome aparece "Instalar app";
no iPhone, Safari → Compartilhar → "Adicionar à Tela de Início" (push no iOS só
funciona com o app instalado, iOS 16.4+).

## 8. Widget de agendamento no site do salão

Cole no HTML do site (troque o domínio e o slug da página pública):

```html
<script src="https://salao-erp.vercel.app/widget.js" data-salao="slug-do-salao" async></script>
```

Aparece um botão flutuante "Agendar horário" que abre a página de agendamento
num modal. Para embutir numa área da página, use
`<div data-salao-widget="slug-do-salao"></div>` com o mesmo `<script>`.
