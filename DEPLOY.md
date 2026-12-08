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
4. **Apply**. O primeiro deploy mostra `[migrate] aplicando 0001_init.sql` até a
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

1. Acesse https://vercel.com e entre com o GitHub.
2. **Add New → Project** → importe o repositório `salao-erp`.
3. Em **Root Directory**, escolha `saas-salao-frontend` (a Vercel detecta o Vite sozinha).
4. Adicione a variável de ambiente:
   `VITE_API_URL` = `https://<url-do-backend-no-render>/api`
5. Faça o deploy. A Vercel gera o link público (`https://<projeto>.vercel.app`).
6. Copie esse domínio para `PUBLIC_SITE_URL` no backend do Render e faça o redeploy.

## 3. Desenvolvimento contínuo

Render e Vercel ficam ligados ao GitHub: cada `git push` no `main` dispara um
deploy novo do backend e do frontend. O Render roda as migrations a cada
inicialização (`npm run start`), então migrations novas sobem sozinhas. Quem for
usar o sistema acessa a URL da Vercel.

## 4. Dar acesso de push a outras pessoas

O acesso ao deploy não inclui escrever no código. Para alguém fazer commits ou
abrir PRs, a pessoa precisa ser colaboradora do repositório no GitHub. Com o
usuário GitHub dela:
```
gh api repos/ArthurChinelate/salao-erp/collaborators/<usuario> -X PUT
```

## 5. Bot de agendamento no WhatsApp (Meta Cloud API)

O bot responde os clientes no número de WhatsApp do salão e agenda serviços
(`src/bot/`). Ele usa a WhatsApp Business Cloud API da Meta, com um único app
da Meta para todos os salões; cada salão conecta o próprio número em Configurações.

1. https://developers.facebook.com → **Create app** → tipo *Business* → adicione
   o produto **WhatsApp**. A Meta dá um número de teste grátis para começar; um
   número real precisa de uma conta Meta Business verificada.
2. No Render, `salao-erp-backend` → **Environment**:
   - `WHATSAPP_APP_SECRET` = app da Meta → App settings → Basic → *App secret*.
   - `WHATSAPP_VERIFY_TOKEN` = qualquer texto aleatório (o Blueprint gera um).
   - `TZ` = `America/Sao_Paulo` (o Blueprint já define; os horários que o bot
     oferece são calculados no fuso do servidor).
3. App da Meta → WhatsApp → **Configuration** → Webhook:
   callback URL `https://<url-do-backend-no-render>/api/webhooks/whatsapp`,
   verify token = o valor de `WHATSAPP_VERIFY_TOKEN` → **Verify and save**, e
   depois assine o campo **messages**.
4. No sistema, como gestor do salão: Configurações → WhatsApp do bot →
   "Conexão com a Meta": cole o **Phone number ID** do número e um token de
   acesso (um token de System User das configurações do Meta Business; o token
   temporário da página de configuração da API expira em 24 h), marque "Bot
   responde automaticamente" e salve.

"Testar o bot", na mesma seção, roda o diálogo real sem nada disso, para o
fluxo poder ser testado antes de configurar a Meta.

## 6. Emissão fiscal (certificado A1 dos salões)

O backend guarda o e-CNPJ A1 (.pfx + senha) e o CSC da NFC-e de cada salão
cifrados com uma chave mestra que fica só nas variáveis de ambiente.

1. Gere a chave uma vez: `openssl rand -base64 32`.
2. No Render, `salao-erp-backend` → **Environment** → `FISCAL_MASTER_KEY` = esse valor.
   Guarde uma cópia num gerenciador de senhas: sem ela os certificados gravados
   não abrem, e trocá-la obriga cada salão a enviar o certificado de novo.
3. Faça o redeploy. O log mostra `[INFO] Worker fiscal ligado.`; Configurações →
   Fiscal passa a aceitar o certificado e "Testar assinatura" assina uma DPS de teste.

`FISCAL_WORKER=off` impede o worker de rodar naquele processo.

A NFS-e (fase 1) vai só para a **produção restrita** (homologação) da Sefin por
padrão. Notas reais exigem `FISCAL_PERMITIR_PRODUCAO=true` no backend *e* o
ambiente do salão em Produção, em Configurações → Fiscal. `FISCAL_SEFIN_URL`
troca o endereço da Sefin (só para depuração).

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
