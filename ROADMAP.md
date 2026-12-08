# Roadmap

## Salão ERP (2026-12)

Primeiro MVP do ERP. Migrations `0032`–`0037`, testes em `tests/core`, `agendaRecursosPausa`,
`checkout`, `assinaturasPortal`, `estoqueErp`, `crmProntuarioRegua`.

- [x] **Core**: `empresas` → `saloes` (cada filial é um tenant RLS); `usuario_unidades` + `POST /api/unidades/trocar` (token novo por unidade); perfis `dono/gerente/recepcionista/profissional/contador` sobre os papéis antigos (`PAPEL_DO_PERFIL`), permissões em `src/auth/permissoes.ts`; `auditoria_logs` só inserção (gatilho bloqueia UPDATE/DELETE; teardown de teste usa `app.expurgo_tenant`).
- [x] **Agenda**: `recursos` + `servicos.recurso_tipo`; pausa (`pausa_inicio_minutos`/`pausa_duracao_minutos`) libera o profissional. A alocação do recurso é um gatilho com `pg_advisory_xact_lock` (cobre todo caminho de agendamento; sem recurso livre = 409). Arrastar e soltar na visão do dia usa o mesmo `PUT /api/agendamentos/:id`.
- [x] **Checkout**: `pagamentos` múltiplos por comanda (divisão de conta, `pagador_nome`), `gorjetas` separadas de `comissoes` (não entram em nota nem DRE de serviços), revenda em `comanda_produtos`, cashback (`carteira_movimentos`, FEFO, validade).
- [x] **Comissões**: `regras_comissao` por especificidade; base = bruto − taxa de cartão rateada − insumos, gravada na própria comissão (memória de cálculo do extrato).
- [x] **Finanças**: `taxas_cartao` → `contas_receber` por parcela (D+N), conciliação com diferença, antecipação pró-rata; `contas_pagar`; fluxo de caixa realizado + projetado; DRE por competência.
- [x] **Split**: `split_pagamentos` com adaptador `simulado` (sem gateway real, regra do produto).
- [x] **Assinaturas**: planos, cobrança mensal, `inadimplente` no vencimento, `bloqueada` após a carência (uso na comanda recusado com 403), baixa reativa.
- [x] **Portal do profissional**: `/portal` mobile-first, PWA (`manifest.webmanifest`, `sw.js`), push VAPID (`web-push`), agenda com pausa/sala, produtos gastos, extrato.
- [x] **Estoque**: conversão de unidades (`unidade_compra` × `fator_conversao`, métricas), ficha técnica com alerta de custo (`saloes.alerta_custo_insumo_percentual`), lotes/validade com baixa FEFO, inventário, NF-e XML → estoque (custo médio) + `contas_pagar` das duplicatas + de-para por fornecedor.
- [x] **CRM**: prontuário só inserção (invalidar com motivo), anamnese por modelo, termo assinado com SHA-256 verificável, fotos no banco (bytea, até 2 MB); régua (`regua_envios`, chave única por disparo) com lembrete + confirmação em um clique (`/r/:token`), NPS e retorno; sem WhatsApp configurado vira `sem_canal` com link wa.me. Rotinas periódicas em `src/jobs/agendador.ts`.
- [x] **Integração ponta a ponta** (`tests/integracaoModulos.test.ts`): NF-e → estoque + contas a pagar → ficha técnica → agenda → comanda → Pix + crédito → comissão da parceira (descontando insumos) → baixa de insumo e revenda → recebíveis, fluxo de caixa e DRE → NFS-e com a cota-parte → cashback e NPS da régua. Travas entre módulos: conferir o Pix (`PUT /api/pagamentos/:id/validar`) concilia o recebível dele e vice-versa; NFS-e na fila ou autorizada bloqueia reabrir a comanda, e qualquer nota bloqueia excluí-la.
- [x] **Widget**: `public/widget.js` (botão flutuante ou embutido) abrindo `/s/:slug`.

Pendências conhecidas do ERP:
- NFC-e: a API fiscal assina o XML, mas ainda não transmite à SEFAZ.
- Split real depende de um gateway com split (não integrado por decisão do produto).
- Analytics/BI fora do MVP até ser pedido.
- DRE: o custo dos insumos e o CMV usam o custo médio atual do produto, não o custo da data da baixa.
- Prontuário: fotos no Postgres servem para o MVP; com volume, mover para armazenamento de objetos.

---

Fonte da verdade do escopo: [`requisitos.md`](./requisitos.md) (13 módulos numerados). Este arquivo transforma a especificação em backlog, registra o que foi feito, as decisões tomadas e as pendências conhecidas de cada módulo. Consulte-o antes de supor que algo não existe ou de refazer uma decisão já registrada.

Legenda: `[ ]` não iniciado · `[~]` esqueleto (arquivos vazios) · `[x]` feito.

Os 13 módulos da especificação têm implementação no backend e no frontend, verificada com dados de demonstração e navegação real no navegador (Playwright, Chromium headless).

## Base

- [x] Autenticação: `/api/auth/login` + middleware JWT (`authController.ts`, `authMiddleware.ts`).
- [x] Postgres local com papel próprio `salao_app` e banco `saas_salao` (não usa o superusuário `postgres`).
- [x] RBAC: middleware `requireRole(...papeis)` (401 sem token, 403 papel errado), tipos `Papel`/`AuthPayload` compartilhados e `GET /api/auth/me`; no frontend, `AuthContext` e `api.ts`.
- [x] `queryWithTenant` endurecido: `tenantId` precisa ser inteiro positivo e o contexto vai por `set_config($1, $2, true)` parametrizado, não por `SET LOCAL` interpolado (fecha injeção de SQL).
- [x] Esquema e migrations: RLS habilitado *e forçado* em toda tabela do tenant, chaves estrangeiras compostas com `salao_id`. `usuarios` e `saloes` ficam sem RLS porque o login procura o e-mail antes de existir contexto de tenant.
- [x] Seed (`npm run seed`): um salão de demonstração com equipe, catálogo, clientes, agenda do dia, comandas, pagamentos, comissões, conversas e estoque.
- [~] `agendamentoService.ts` e `comandaService.ts` continuam vazios: `api.ts` e as chamadas diretas das páginas bastaram.
- [x] Testes (desde 2026-08-13): vitest nos dois projetos. Backend com `supertest` contra o `app` real e o Postgres de desenvolvimento, cada teste com um salão descartável; frontend com `@testing-library/react`.

## Módulo 1 — Estrutura e navegação (req. §1)

- [x] Logo e nome do salão no menu lateral (white-label): `saloes.logo_url` guarda a imagem como data URI em base64 (sem armazenamento de objetos), editada em Configurações.
- [x] Contadores no menu: agendamentos do dia e, para gestor/recepção, Pix pendentes e fechamentos pendentes.
- [x] Menu filtrado por papel (`config/menu.ts`): o profissional vê só o que é dele. Página de login real e `ProtectedRoute`.
- [x] Modais e painéis nunca passam da altura da tela (`.modal-caixa`, `.rolagem` com barra de rolagem sempre visível).

## Módulos 2–5 — Visão geral (req. §2–5)

- [x] Saudação pelo horário, receita prevista do dia com comparação semanal, gráfico de barras da semana, KPIs (agendamentos de hoje, Pix para validar, fechamentos pendentes).
- [x] "Atenção agora": reclamações, Pix e fechamentos parados, comissões a pagar, sobreposição de agenda, profissional que avisou atraso (`/api/alertas`) e estoque abaixo do mínimo.
- [x] "Próximos clientes hoje" com divisória "AGORA", ranking da semana, card de reengajamento e card "Saúde do bot".
- [x] "Atendimentos p/ você" foi para a Agenda (`GET /api/agendamentos/resumo-hoje`), porque na Visão geral o profissional não chegava a vê-lo.

## Módulos 6–9 — Caixa de atendimento humano (req. §6–9)

- [x] Fila de conversas pausadas pelo bot com faixa de críticos, busca por nome/telefone/motivo, filtros com contagem e ordenação por SLA.
- [x] Card do cliente com natureza/gravidade, motivo, cronômetro de SLA, link wa.me (registra quem assumiu) e "Devolver ao bot"; ao expandir, próximos agendamentos e as últimas mensagens.
- [x] "Resolver" (`PUT /api/conversas/:id/resolver`) encerra a conversa mesmo que tenha sido resolvida fora do sistema.

## Módulos 10–13 — Agenda interativa (req. §10–13)

- [x] Grade semanal (profissionais × dias) e diária (linha do tempo por hora), filtro de profissionais, cores por profissional, arrastar e soltar.
- [x] Novo agendamento: busca e cadastro rápido de cliente, vários serviços por atendimento (com filtro por categoria), um profissional para todos ou um por serviço, só profissionais habilitados, seletor de dia e horário, sinal.
- [x] Detalhe do agendamento: status, contato, resumo financeiro, Reagendar/Editar/Cancelar (gestor/recepção) e Excluir concluído (gestor).
- [x] Horário de funcionamento do salão (`horarios_funcionamento`) e horário de trabalho de cada profissional (`horarios_profissionais`). O horário próprio do profissional vale mesmo fora do horário do salão; quem não definiu segue o do salão.
- [x] Duração por profissional (`servicos_profissionais.duracao_minutos`), usada na Agenda, na página pública, no agendamento online e no bot.
- [x] Horários fechados (`bloqueios_profissionais`): semanais ou numa data, respeitados por todos os caminhos de agendamento.
- [x] Sem encaixe duplo para o mesmo profissional em nenhum caminho (`conflitoNaAgenda`, com trava `FOR UPDATE`); uma cliente pode ter horários simultâneos com profissionais diferentes.
- [x] Origem do agendamento: recepção, WhatsApp lançado à mão, bot e online.
- [x] Profissional pode criar agendamentos na própria agenda quando o gestor libera (`profissionais.pode_agendar`).
- [x] A Agenda abre no próximo dia em que o salão funciona.
- [ ] Pendência: a faixa de ocupação mostra no máximo 12 marcações por dia.

## Comanda / PDV informativo (req. §3)

- [x] Comanda aberta a partir do agendamento (um atendimento com vários serviços vira uma comanda), itens extras, revenda pelo código de barras.
- [x] Fechar exige o registro completo: produtos realmente usados em cada item (ou "Nenhum produto usado"), valor confirmado igual ao total e agendamento ainda confirmado. Só então gera pagamentos, comissões, baixa de estoque e conclui o atendimento, tudo numa transação com `FOR UPDATE` (corrige o fechamento duplo concorrente).
- [x] Pix entra como "aguardando validação"; a recepção confere no extrato (`PUT /api/pagamentos/:id/validar`), o que também concilia o recebível no Financeiro.
- [x] Desconto na comanda inteira (rateado entre os itens) e por serviço, em % ou R$; as comissões saem sobre o valor com desconto.
- [x] Preço sob consulta e "a partir de": o valor combinado é definido na comanda.
- [x] Reabrir e excluir fechamento (só gestor) desfazem pagamento, comissões, recebíveis, cashback e baixa de estoque. Ficam bloqueados por comissão já paga e por NFS-e emitida ou na fila.
- [x] A recepção não vê os valores de comissão na comanda.

## Clientes

- [x] Lista com busca, cadastro e perfil editável (observações, atenção especial), histórico e próximos agendamentos, pacotes e conta online.

## Financeiro

- [x] Seção Financeiro (gestor e recepção): receita e comissões, fechamentos e registros de pagamento, com período livre (hoje, 7 dias, mês, mês passado, 90 dias, personalizado, todo o período).
- [x] Correções só para a gestão: reabrir/excluir fechamento, editar/excluir registro de pagamento, editar/desfazer/excluir comissão. A recepção mantém as ações do dia a dia (fechar comanda, validar Pix).
- [x] "Meus repasses" para o profissional: a receber, recebido e histórico.
- [x] Índices por data (migration `0030`) e listas paginadas para períodos longos.

## Equipe

- [x] Cadastro, edição, desativação e remoção de membros (só gestor), senha temporária e redefinição de senha. Login recusa conta desativada.
- [x] Todo usuário troca a própria senha (`PUT /api/auth/senha`).
- [x] Remover profissional com histórico arquiva o cadastro; com agendamentos futuros ou comanda aberta é recusado.

## Serviços

- [x] Catálogo com nome de mostra (único exibido) e nome de consulta (ordenação), categoria, duração, valor, tempo de retorno, profissionais habilitados e produtos consumidos.
- [x] Busca e filtro por categoria em todas as listas de serviços.
- [x] Remover serviço arquiva quando há histórico e apaga quando nunca foi usado; "Inativo" é a pausa reversível.
- [x] A recepção vê Serviços somente leitura; alterações são só do gestor.

## Novos salões

- [x] O cadastro aberto de salões foi removido (2026-10-11): cada salão novo é criado pelo dono da plataforma com `npm run criar-salao`. Recuperação de senha por e-mail não existe porque o projeto não tem provedor de e-mail/SMS; o gestor redefine a senha em Equipe.

## Estoque

- [x] Produtos, saldo mínimo e alerta de reposição na Visão geral.
- [x] A baixa acontece só no fechamento da comanda (nunca ao agendar ou abrir a comanda): atendimento cancelado ou comanda abandonada não mexe no estoque.
- [x] A comanda guarda uma cópia dos produtos do serviço no momento em que o item entra, para mudanças no serviço não alterarem comandas já abertas.
- [x] Página `/estoque` com movimentações (`estoque_movimentacoes`: entrada, saída, ajuste, consumo, venda), histórico por produto e saldo após cada movimento. A baixa do fechamento pode deixar o saldo negativo (o pagamento já aconteceu); saídas manuais não.

## Reengajamento (req. §5)

- [x] Tela de disparo do CRM: clientes vencidos pelo tempo de retorno do serviço, com prioridade, sem quem já remarcou. "Enviar WhatsApp" abre o wa.me com mensagem editável e registra o contato e quem fez.

## Transações e concorrência (auditoria de 2026-10-02)

- [x] Toda escrita com mais de um passo roda numa transação única. Corrigidos: fechamento duplo concorrente da comanda, item entrando durante o fechamento, agendamento gravado com sinal inválido, membro da equipe criado pela metade e troca não atômica dos vínculos de serviço.

## WhatsApp

- [x] Status do WhatsApp informado à mão em Configurações (consultivo).
- [x] Bot de agendamento (2026-10-17, pedido do dono): WhatsApp Business Cloud API da Meta, webhook assinado em `/api/webhooks/whatsapp`, diálogo por menu numerado (sem IA), mesmas regras de horário da Agenda. Identifica o cliente pelo DDD + 8 últimos dígitos, coleta consentimento LGPD, nome, e-mail e CPF antes do primeiro agendamento e transfere para humano em reclamação, pedido de atendente, impasse ou falta de horário.
- [x] "Testar o bot" em Configurações roda o diálogo real sem a Meta.
- [ ] Pendências: a equipe ainda responde pelo wa.me do próprio celular; cancelar/remarcar pelo bot é passado para a equipe.

## Página pública do salão (req. §14)

- [x] `/s/:slug` sem login: serviços, preços (exibir, "a partir de" ou ocultar), horários, contato, aberto/fechado agora, promoção com alerta, seção de profissionais com link próprio, Instagram e bio.
- [x] Agendamento online com conta de cliente (nome, e-mail, telefone, CPF e consentimento LGPD), agenda de 3 meses e agendamento por categoria.
- [x] Contas de cliente por salão, ligadas ao cadastro do CRM pelo CPF, e-mail ou telefone; aviso de privacidade e exclusão de dados pessoais (LGPD).
- [ ] Pendências: galeria de fotos, tags de pré-visualização de link (precisam de renderização no servidor), confirmação por e-mail/SMS.

## Relatórios

- [x] Seção Relatórios (gestor): financeiro, atendimentos, profissionais e serviços, com comparação ao período anterior, relatório individual por profissional e período personalizado. Gráficos feitos à mão, sem biblioteca.
- [ ] Pendências: taxa de ocupação por profissional e exportação para CSV/PDF.

## Emissão fiscal própria

Decisão do dono (2026-11-29): as notas (NFS-e padrão nacional para serviços, NFC-e para produtos) são emitidas pelo próprio sistema, **sem API terceira**: o sistema assina com o e-CNPJ A1 de cada salão e fala direto com a Sefin Nacional e a SEFAZ. Todo salão é tratado como sob a Lei do Salão Parceiro.

- [x] Fase 0: dados fiscais do salão, cofre AES-256-GCM com `FISCAL_MASTER_KEY` (o A1 e o CSC nunca voltam pela API), leitura do certificado (.pfx), assinatura XMLDSig e worker com fila e novas tentativas.
- [x] Fase 1: DPS v1.01 completa (validada contra os XSDs oficiais), cota-parte do profissional-parceiro (dedução tipo 9 fora do Simples; no Simples vai na descrição, por causa da rejeição E0441), cliente mTLS da Sefin, consulta antes de reenviar (nunca emite duas vezes), cancelamento, XML e DANFSe em PDF. Primeira NFS-e autorizada em produção restrita em 2026-11-30.
- [ ] Pendências: grupo IBS/CBS, emissão automática ao fechar a comanda, transmissão da NFC-e à SEFAZ. O contador deve confirmar o código de tributação de cada serviço.

## Pacotes de serviço

- [x] Serviço do tipo "pacote" com número de sessões (cargas) de um serviço. A venda na comanda cria o saldo da cliente; cada atendimento seguinte usa uma carga automaticamente, com comissão sobre o valor da carga. Reabrir ou excluir devolve a carga.
- [ ] Pendências: validade dos pacotes, venda na página pública e cota-parte do parceiro nas sessões pagas com pacote (a NFS-e sai na venda).

## Dependências

- [x] `npm audit` zerado nos dois projetos (última correção em 2026-12-08: proxy-addr, body-parser, qs, vite, vitest).
