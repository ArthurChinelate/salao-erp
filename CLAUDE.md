# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

**Salão ERP** — management system for hair/beauty salons (white-label, multi-tenant, multiunidade):
perfis granulares, agenda, checkout/finanças, estoque com NF-e, assinaturas, CRM. See ROADMAP's "Salão ERP"
section first. Rules for this repo: no Claude co-author/attribution lines in commits or PRs; don't build
Analytics/BI until the owner asks; reuse the existing fiscal API (`src/fiscal/`) instead of a new one; don't
mention the system this code was derived from. Default branch is `main`.
Two independent npm projects that run together as one app:

- `saas-salao-backend` — Express 5 + PostgreSQL (raw `pg`, no ORM), port 3333
- `saas-salao-frontend` — React 19 + Vite + Tailwind + react-router, port 5173

Product scope lives in [`requisitos.md`](./requisitos.md) (13 numbered módulos, in Portuguese —
that's the source of truth for business rules). [`ROADMAP.md`](./ROADMAP.md) breaks that spec into
a tracked backlog and records what's built, what's stubbed, and known follow-ups/tensions per
module — check it before assuming something is unimplemented or before re-deriving a decision
that's already been made and documented there.

**Key business rule**: this is explicitly *not* integrated with a payment gateway. PIX/card/dinheiro
payments are informational only — the UI lets staff record that a payment happened externally (e.g.
"recepção confere o extrato bancário e dá o check manual"), it never moves money. Don't add real
payment integration unless explicitly asked; it's an intentional constraint, not a gap.

**Notas fiscais**: emission is being built in-house (owner decision 2026-11-29, no third-party emission API): the system signs with each salão's e-CNPJ A1 and will talk to Sefin Nacional (NFS-e) and SEFAZ (NFC-e) directly. Code in `src/fiscal/`; the A1 and CSC are only stored AES-GCM-encrypted with `FISCAL_MASTER_KEY` (env) and never returned by the API. See ROADMAP's "Emissão fiscal própria" section.

**WhatsApp**: the first real integration is the booking bot (`src/bot/`, added 2026-10 at the owner's
explicit request) over Meta's WhatsApp Business Cloud API: a signed webhook at
`/api/webhooks/whatsapp` routes each message to its salão by `saloes.whatsapp_phone_number_id`, and a
numbered-menu dialog (no AI) books through the same slot math as the Agenda (`calcularSlots`). Staff-side
WhatsApp stays consultiva (wa.me links, reschedule *previews*, CRM "Enviar WhatsApp") — those still
don't send through the API. A WhatsApp request the team books by hand (Agenda's "+ Novo agendamento" or
Atendimentos' "Agendar") is saved with origem `whatsapp`, distinct from the bot's `bot`. See ROADMAP's "WhatsApp booking bot" section.

## Commands

Backend (`cd saas-salao-backend`):
```bash
npm run dev       # tsx watch src/server.ts — hot reload, port 3333
npm run build     # tsc && copy migrations into dist/
npm run start     # runs migrations then node dist/server.js (used in prod/Render)
npm run migrate   # tsx src/db/migrate.ts — applies src/db/migrations/*.sql
npm run seed      # tsx src/seed.ts — wipes and reseeds one demo tenant (NOT idempotent-safe to double-run against the same tenant)
npm run criar-salao -- "<salão>" "<gestor>" <email> <senha>   # provisions a new tenant + its gestor (no self-serve sign-up)
npm test          # vitest run — see Testing below
```

Frontend (`cd saas-salao-frontend`):
```bash
npm run dev       # vite, port 5173
npm run build     # tsc -b && vite build
npm run preview
npm test          # vitest run — see Testing below
```

## Testing

Both projects use **vitest** (added 2026-08-13, alongside the resolver action and business-hours/branding
work — previously there was no test suite at all).

**Backend** (`saas-salao-backend/tests/`): integration tests via `supertest` against the real Express `app`
(`src/app.ts` — split out from `src/server.ts` specifically so tests can import it without binding a port)
and the real local dev Postgres. The `salao_app` role has no `CREATEDB` privilege, so tests don't get their
own database — every test creates a throwaway salão with a unique name (`tests/helpers/tenant.ts`:
`createTestSalao`/`destroyTestSalao`/etc.) and tears it down in `afterAll`, never touching the seeded demo
tenant. `vitest.config.mts` sets `fileParallelism: false` to avoid pg pool contention across files.
`tests/rls.test.ts` specifically regression-tests the RLS trap hit twice while building this session's
features (`FORCE ROW LEVEL SECURITY` applies even to the app's own db role, so a raw `pool.query` insert
without `app.current_tenant_id` set silently fails its `WITH CHECK`) — see `tests/rls.test.ts` before
"fixing" a similar-looking failure by bypassing `queryWithTenant`.

**Frontend** (`saas-salao-frontend/tests/`): vitest + `@testing-library/react` (jsdom environment,
`tests/setup.ts` wires `afterEach(cleanup)` explicitly — RTL's auto-cleanup needs vitest's `globals: true`,
which this config doesn't set). Covers pure formatting helpers (`utils/format.ts`), the RBAC menu filter
(`config/menu.ts` — root cause of two real bugs fixed this session), and one component test
(`ConversaCard`) that mocks `services/api` rather than hitting a real backend.

Neither suite is exhaustive — treat as a real but partial foundation (RLS/auth/RBAC plumbing and a few
business-logic-heavy endpoints on the backend; formatting/RBAC-filtering/one component on the frontend),
not full coverage of every controller or page.

Local Postgres must have a `salao_app` role and `saas_salao` database provisioned first (not the
`postgres` superuser); `saas-salao-backend/.env` holds `DB_USER`/`DB_HOST`/`DB_NAME`/`DB_PASSWORD`/
`DB_PORT`, or `DATABASE_URL` for hosted Postgres (Render/Neon) — see `.env.example`. `src/config/db.ts`
prefers `DATABASE_URL` when present and enables SSL for it; local dev with discrete vars has no SSL.

Seed data is date-relative (`new Date()` at seed time) — re-run `npm run seed` if "today"'s
dashboard/agenda numbers look stale or empty.

**Driving the running app / taking screenshots**: start both dev servers and use Playwright (Chromium is
preinstalled). Kill dev servers by port/pattern, not broad `pkill`, and note that the sidepanel forms use
native `select` elements (use `selectOption`, not clicks).

## Architecture

### Multi-tenancy: Postgres RLS, not app-level filtering

Every tenant-scoped table has `salao_id`, `ROW LEVEL SECURITY` enabled *and forced*, and a
`tenant_isolation` policy keyed off a session GUC (`src/db/migrations/0001_init.sql`). All
tenant-scoped queries **must** go through `queryWithTenant(tenantId, sql, params)`
(`src/config/db.ts`), which opens a transaction, sets `app.current_tenant_id` via a parameterized
`set_config()` call (deliberately not string-interpolated `SET LOCAL`, to close an injection vector),
runs the query, and commits. Each `queryWithTenant` call is its **own** transaction — writes that must
succeed or fail together (e.g. a DELETE+reinsert "replace this list") go through
`withTenantTransaction(tenantId, async (client) => …)` instead, which shares the same RLS setup.
Controllers never filter by `salao_id` in `WHERE` clauses themselves —
the database enforces it. `usuarios` and `saloes` are the only two tables *without* RLS, since login
needs to look up a user by email before any tenant context exists.

**Client accounts** (`contas_clientes`, `src/contas/contaCliente.ts`) are a second, separate kind of login:
a salão's clients sign up on its public page `/s/:slug` (nome, e-mail, telefone, CPF + LGPD consent) and need
it to book online. Their JWT has `tipo: 'cliente'` and its own audience; `authenticateToken` rejects any token
without a staff `papel`, so never relax that check. Full CPFs only go to gestor/recepção and the client
themself — everything else gets `cpf_mascarado`. The WhatsApp bot needs no account but collects the same
data (consent, nome, e-mail, CPF) before a cliente's first booking. See ROADMAP's "Contas de cliente" section.

When adding a new tenant-scoped table, follow the same three-line pattern every existing table uses:
`ENABLE ROW LEVEL SECURITY` + `FORCE ROW LEVEL SECURITY` + a `tenant_isolation` policy — see any
block in `0001_init.sql` for the exact shape. Composite foreign keys carry `salao_id` alongside the
referenced id.

### Auth & RBAC

JWT-based (`authController.ts` issues, `authMiddleware.ts` verifies). Three `Papel` (role) values:
`gestor`, `recepcao`, `profissional`. Two enforcement layers that must be kept in sync when adding a
feature:

- **Backend**: `requireRole(...papeis)` middleware on individual routes (see any `*Routes.ts` for the
  pattern) — returns 401 (no token) or 403 (wrong role).
- **Frontend**: `config/menu.ts` (`MENU_ITEMS` filtered by `menuParaPapel`) controls sidebar
  visibility; `ProtectedRoute.tsx` + `AuthContext.tsx` gate route access; `App.tsx`'s `IndexRedirect`
  sends `profissional` to `/agenda` since they have no Dashboard/Clientes menu item.

A `profissional` role scopes to their own data (e.g. agenda, comissões) rather than the salon-wide
view `gestor`/`recepcao` get — several controllers resolve the logged-in user's own
`profissionais.id` via their `usuario_id` before querying (see `getProfissionalIdDoUsuario` in
`agendamentoController.ts` for the pattern). Note the known tension logged in ROADMAP.md: the
Dashboard's "Atendimentos p/ você" card is only reachable by `gestor`/`recepcao` at the route level,
even though its own description targets `profissional` — unresolved by design, don't silently "fix"
without checking ROADMAP's notes on it first.

### Backend structure

Express app (`src/app.ts`, exported for tests; `src/server.ts` just imports it and calls `.listen()`) mounts one router per resource under `/api/*`
(`authRoutes`, `servicoRoutes`, `clienteRoutes`, `agendamentoRoutes`, `comandaRoutes`,
`pagamentoRoutes`, `dashboardRoutes`, `profissionalRoutes`, `conversaRoutes`, `horarioRoutes`,
`salaoRoutes`, `receitaRoutes`, `equipeRoutes`, `estoqueRoutes`, `crmRoutes`, `whatsappRoutes`, `alertaRoutes`, `relatorioRoutes`, `fiscalRoutes`, and the unauthenticated `publicRoutes` for the /s/:slug page and its online booking, and `webhookRoutes` for Meta's WhatsApp webhook). Standard layout:
`routes/*.ts` (path + middleware wiring) → `controllers/*.ts` (query building + shaping via
`queryWithTenant`) — there is no separate service/repository layer; `agendamentoService.ts` and
`comandaService.ts` exist as empty stub files but were never needed (see ROADMAP's Foundation
section). `pagamentoController.ts` was added beyond the original planned controller set because PIX
validation spans both agendamento sinais and comanda fechamentos and didn't fit cleanly in
`comandaController` alone.

### Frontend structure

Route tree in `App.tsx`; `pages/<Feature>/index.tsx` is the entry per feature
(Dashboard, Agenda, Atendimentos, Clientes, Reengajamento, Financeiro, Relatorios, Receita, Estoque, Servicos, Horarios, Configuracoes, MeusHorarios, MeuPerfil, Login, and the public no-login PaginaPublica at `/s/:slug`), with sibling components in the same
folder for feature-local pieces (e.g. `pages/Dashboard/WeeklyChart.tsx`,
`pages/Agenda/SidepanelAgendamento.tsx`). `services/api.ts` wraps `axios` with the JWT from
`AuthContext`; most pages call it directly rather than going through a dedicated service module
(`agendamentoService.ts`/`comandaService.ts` are unused stubs, matching the backend side).
`utils/format.ts` holds shared formatting helpers (currency, dates, etc. per requisitos.md's
Brazilian-Portuguese display conventions).

### Deployment

Backend + Postgres deploy to Render as one Blueprint (`render.yaml` at repo root: `salao-db` +
`salao-backend`, both free plan, `DATABASE_URL`/`JWT_SECRET` auto-wired). Frontend deploys to Vercel
with root directory `saas-salao-frontend` and `VITE_API_URL` pointed at the Render backend's
`/api`. Both auto-redeploy on push to `main`; Render also re-runs migrations on every boot
(`npm run start` = migrate then serve), so new migration files ship themselves on the next deploy.
Full manual setup steps (account creation, env vars, seeding) are in [`DEPLOY.md`](./DEPLOY.md).
