# Salão ERP

ERP multiempresa e multiunidade para salões de beleza. Agenda com recursos físicos e pausa, comanda/PDV com pagamento
dividido e gorjetas, motor de comissões, estoque com ficha técnica e NF-e de entrada,
finanças (fluxo de caixa, DRE, recebíveis D+N), NFS-e com a Lei do Salão-Parceiro
(API fiscal própria), assinaturas, CRM com prontuário e régua de WhatsApp.
Projeto acadêmico para a disciplina de SI, período 2026.2.

> **Fora do MVP:** Analytics/BI. Começa só quando for pedido.
> **Sem gateway de pagamento:** PIX, cartão e dinheiro são registrados (o sistema
> não movimenta dinheiro). O split fica registrado num adaptador "simulado".

## Estrutura

```
saas-salao-backend/    API REST — Express 5 + TypeScript + PostgreSQL (pg puro, sem ORM)
  src/db/migrations/   scripts SQL (0001 … 0037), aplicados em ordem por `npm run migrate`
  tests/               testes de integração (vitest + supertest, Postgres real)
saas-salao-frontend/   SPA — React 19 + Vite + Tailwind
  public/widget.js     widget de agendamento para o site do salão
  public/sw.js         service worker do portal do profissional (PWA + push)
render.yaml            Blueprint do Render (backend + Postgres persistente)
requirements.txt       ambiente e bibliotecas, com versões
DEPLOY.md              publicação passo a passo (Render + Vercel)
requisitos.md          regras de negócio (fonte da verdade)
ROADMAP.md             o que está pronto, decisões e pendências por módulo
```

## Como rodar localmente

Pré-requisitos: Node 20+ e PostgreSQL 15+ (ver `requirements.txt`).

1. **Banco** (uma vez), como superusuário do Postgres:
   ```sql
   CREATE ROLE salao_app LOGIN PASSWORD 'troque-esta-senha';
   CREATE DATABASE saas_salao OWNER salao_app;
   ```
   O app usa um papel **sem** superusuário de propósito: o isolamento entre
   salões é feito por Row Level Security forçada.

2. **Backend**
   ```bash
   cd saas-salao-backend
   cp .env.example .env      # preencha DB_USER/DB_PASSWORD/DB_NAME e um JWT_SECRET
   npm ci
   npm run migrate           # cria todas as tabelas (migrations 0001…0037)
   npm run seed              # opcional: salão de demonstração "Salão Bella Vista"
   npm run dev               # http://localhost:3333/api
   ```
   Logins da demonstração: `gestora@salaobellavista.com` (dono),
   `recepcao@…`, `ana@…` (profissional). A senha vem de `SEED_SENHA`
   (ex.: `SEED_SENHA='sua-senha' npm run seed`); sem ela, o seed gera uma
   aleatória e mostra no fim. O seed apaga todos os salões do banco antes.
   Para um salão real: `npm run criar-salao -- "Salão" "Dona" email@x.com <senha>`.

3. **Frontend**
   ```bash
   cd saas-salao-frontend
   npm ci
   npm run dev               # http://localhost:5173
   ```
   Em outro endereço de API, crie `saas-salao-frontend/.env` com
   `VITE_API_URL=http://seu-backend/api`.

4. **Testes**
   ```bash
   cd saas-salao-backend && npm test     # 45 arquivos, 373 testes (Postgres local)
   cd saas-salao-frontend && npm test    # 38 arquivos, 229 testes
   ```

Variáveis opcionais (no `.env` do backend, descritas em `.env.example`):
`FISCAL_MASTER_KEY` (emissão fiscal), `VAPID_*` (push do portal),
`WHATSAPP_*` (bot e régua pela Meta), `PUBLIC_SITE_URL` (links enviados ao cliente).

## Módulos

| Módulo | O que tem | Onde |
|---|---|---|
| Core | Empresas e unidades (filiais isoladas por RLS, troca de unidade), perfis Dono, Gerente, Recepcionista, Profissional parceiro e Contador, auditoria somente-inserção | `0032`, `src/auth/permissoes.ts`, `src/auditoria/`, telas Unidades e Auditoria |
| Agenda | Arrastar e soltar, trava de conflito, vários serviços, tempo de pausa que libera o profissional, recursos físicos (sala, lavatório, maca) com alocação automática | `0033`, `src/agendamento/pausa.ts`, Agenda e Recursos |
| Agendamento online | Página pública com conta de cliente e widget embutível | `/s/:slug`, `public/widget.js` |
| Comanda/PDV | Pagamento misto e divisão de conta, gorjetas por profissional, revenda por SKU/código de barras, cashback | `src/checkout/`, `CheckoutAvancado.tsx` |
| Pacotes e assinaturas | Pacotes e clube com cobrança recorrente e bloqueio por inadimplência | `0035`, `src/assinaturas/`, tela Assinaturas |
| Remuneração | Motor de comissões por regra mais específica, descontando taxa de cartão e insumos; escalas e exceções; portal do profissional (PWA com push) com extrato e memória de cálculo | `src/comissoes/motor.ts`, `/portal` |
| Estoque | Ficha técnica com consumo fracionado e conversão de unidades, alerta de custo real, revenda com SKU/EAN, mínimo, lotes e validade (FEFO), inventário, importação de XML de NF-e gerando estoque e contas a pagar | `0036`, `src/estoque/`, tela Compras e estoque |
| Finanças | Fluxo de caixa, DRE, contas a pagar e receber, taxas e prazos de cartão (D+1/D+30), antecipação, split registrado | `src/financeiro/`, tela Finanças |
| Fiscal | NFS-e Nacional com a cota-parte do Salão-Parceiro (Lei 13.352), pela API fiscal própria (assinatura com o A1 do salão). NFC-e: o XML já é assinado, mas a transmissão à SEFAZ ainda não existe | `src/fiscal/` |
| CRM | Prontuário com anamnese configurável, fórmulas químicas, alergias, termos assinados (PNG + SHA-256 + IP) e fotos antes/depois; régua de WhatsApp (lembrete com confirmação em um clique, NPS, alerta de retorno); fidelidade/cashback com validade | `0037`, `src/regua/`, telas CRM e Prontuário |

## Segurança

- Nenhuma senha, token ou chave fica no código: tudo vem do ambiente (`.env`, que é
  ignorado pelo git, ou as variáveis do Render).
- Certificados A1 e CSC são guardados cifrados (AES-GCM) com `FISCAL_MASTER_KEY`.
- Cada tabela de dados de salão tem RLS habilitada e forçada.

Publicação: ver [DEPLOY.md](./DEPLOY.md).
