1. Estrutura Global e Navegação (UI/UX)

    Menu Lateral Fixo (Sidebar): O sistema deve conter uma barra de navegação à esquerda com o logotipo do salão (White-Label) e o status da conexão (ex: "ONLINE").

    Indicadores de Notificação (Badges): Os itens do menu devem exibir contadores numéricos dinâmicos para alertar o usuário sobre tarefas pendentes (ex: "13" em Atendimentos, "8" em Validar PIX, "96" na Agenda).

    Controle de Acesso (RBAC): Os itens exibidos no menu devem obedecer às permissões do usuário logado (ex: um profissional verá apenas sua agenda e repasses, enquanto a recepção verá o painel completo).

2. Módulo: Visão Geral (Dashboard Topo)

    Saudação Dinâmica: O sistema deve exibir uma saudação baseada no horário do dia, juntamente com o dia da semana e a data atual (ex: "Bom dia, Salão! Quarta-Feira, 13 De Maio").

    Projeção de Receita (Visão Consultiva): Um indicador principal mostrando a "Receita prevista hoje" (ex: R$ 575,00), calculada pela soma dos valores de todos os serviços agendados para o dia atual.

    Métrica de Crescimento: Um selo comparativo calculando a variação percentual da receita prevista atual contra o mesmo dia da semana anterior (ex: "+ 2% vs quarta passada").

    Gráfico de Barras Semanal: Um gráfico visual indicando o volume de receita ou fluxo de clientes dos últimos 7 dias corridos, ajudando o gestor a visualizar picos de movimento.

3. Módulo: Cards de Indicadores Operacionais (KPIs)

Estes cards servem como atalhos para os processos críticos do dia a dia do salão:

    Agendamentos Hoje: Deve somar todos os blocos de horário reservados para a data atual, integrando diretamente com o motor de agendamento.

    Atendimentos p/ você: Uma visualização filtrada para o profissional logado, exibindo seus clientes do dia. Deve incluir um sistema de alertas textuais para situações atípicas (ex: tag "1 CRÍTICO" para um cliente que frequentemente se atrasa ou requer atenção especial).

    PIX para validar (Processo Manual): Refletindo nossa decisão de não integrar gateway, este card mostrará as transações em que o cliente informou ter pago via PIX, mas que a recepção ainda precisa conferir o extrato bancário do salão e dar o "check" manual no sistema. Deve possuir alerta de tempo limite (ex: "12 ATRASADOS").

    Fechamentos Pendentes: Deve contabilizar todas as comandas que foram abertas no PDV Informativo, onde os serviços já foram iniciados ou concluídos, mas o método de pagamento final ainda não foi registrado pela recepção.

4. Módulo: Listagens de Ação Rápida (Rodapé)

    Atenção Agora: Uma seção dedicada a exibir alertas urgentes do sistema (ex: sobreposição de agenda, profissional que relatou atraso, ou alertas de estoque mínimo para reposição).

    Próximos Clientes Hoje: Uma listagem resumida mostrando os horários e nomes dos próximos clientes, acompanhada de um botão/link "Ver agenda" para redirecionar o usuário diretamente para o calendário interativo completo.

    4. Módulo: Listagens de Ação Rápida (Detalhamento)

Na nossa lista anterior, mencionamos essas seções brevemente. Com as novas imagens, podemos detalhar as regras de negócio para a interface:

    Painel "Atenção agora" (Central de Alertas): Este componente deve funcionar como uma central de triagem de pendências do salão, priorizando o que precisa de ação imediata.

        Feedback de Clientes: Alertas de CRM, como reclamações ou notas baixas em pesquisas de qualidade de atendimento (ex: Tag vermelha + "Tatiane Vargas - reclamacao_qualidade").

        Atrasos de Conferência (Livro-Razão): Reforço dos KPIs do topo da tela, mostrando a urgência das pendências manuais. Deve listar "PIX aguardando validação" destacando o tempo de atraso da transação mais antiga (ex: há 168h26) e os "fechamentos pendentes" de atendimentos sem registro de pagamento.

        Alerta de Acerto Financeiro (Comissões Consultivas): Um aviso consolidado do total de comissões pendentes para pagamento aos profissionais. Seguindo nossa regra de negócio, o sistema não fará a transferência, mas avisará o gestor do montante devido (ex: "Comissão a pagar: R$ 948,20") e destacará o profissional com o maior saldo acumulado.

    Próximos clientes hoje (Timeline da Agenda):

        Marcador de Tempo Real: Uma linha do tempo visual com um indicador dinâmico ("AGORA - 10:07") que se move conforme o horário real avança.

        Detalhes do Agendamento: Lista cronológica exibindo horário, nome do cliente, serviço a ser realizado (ex: Esmaltação em Gel, Escova) e o profissional responsável.

5. Módulo: Desempenho e Engajamento (Cards Inferiores)

Estes componentes focam na inteligência de negócio, retenção e saúde técnica das integrações do SaaS.

    Card "Esta semana" (Ranking de Desempenho):

        Top Serviços: Uma listagem dos serviços que mais geraram receita (consultiva) na semana atual. Deve exibir o nome do serviço, a quantidade de vezes que foi executado, a receita gerada e uma barra horizontal indicando o volume relativo.

        Top Profissionais: Ranking dos profissionais mais produtivos da semana, exibindo as iniciais na foto de perfil (avatar), nome, quantidade de atendimentos realizados e a soma de receita gerada por eles.

    Card "Reengajamento" (CRM Ativo):

        Filtro de Clientes "Vencidos": O sistema deve calcular o tempo médio de retorno de cada serviço (ex: um corte masculino a cada 30 dias) e categorizar os clientes que não retornaram no prazo.

        Priorização: Divisão visual dos clientes vencidos em níveis de prioridade de contato ("ALTA", "MÉDIA", "BAIXA").

        Métrica de Contato: Um contador mostrando o total de mensagens de reengajamento já enviadas no mês.

        Chamada para Ação: Um botão "Ver X clientes vencidos" que levará o usuário para a tela de disparo de mensagens do CRM.

    Card "Saúde do bot" (Monitoramento de Integração):

        Status de Conexão WhatsApp: Indicador visual em tempo real (bolinha vermelha/verde) mostrando se a instância do WhatsApp do salão está conectada ao SaaS ou desconectada. Deve exibir o número de telefone vinculado.

        Impacto da Integração: Métrica de quantos agendamentos foram criados automaticamente pelo bot no dia atual.

        Alerta de Falha: Texto explicativo em caso de queda (ex: "Sem WhatsApp ativo, novos clientes não conseguem agendar pelo bot").

        Resolução Rápida: Botão "Configurar" para redirecionar o usuário à tela de leitura de QR Code do WhatsApp para reconectar o dispositivo.

        6. Módulo: Atendimentos Humanos (Central de Triagem de Transbordo)

Esta seção funciona como uma caixa de entrada focada em gerenciar os clientes que exigem interação humana, pausando a automação do bot.

    Regra de Transbordo (Bot Pause): O sistema deve pausar automaticamente o envio de mensagens do bot para os clientes listados nesta tela, exibindo um aviso claro (ex: "Conversas aguardando sua atenção — o bot está pausado para essas clientes").

    Banner de Alerta Crítico: Um componente visual no topo da tela (geralmente em vermelho) para alertar imediatamente a recepção ou gerência sobre o volume de clientes que necessitam de atenção urgente (ex: "1 atendimento crítico — atenção imediata necessária").

7. Ferramentas de Busca, Filtro e Ordenação

Para que a equipe do salão consiga lidar com o volume de mensagens de forma eficiente, a interface deve conter:

    Busca Omnichannel: Uma barra de pesquisa que permita localizar um atendimento específico cruzando dados de nome, telefone ou motivo do contato.

    Filtros Rápidos (Categorização): Botões em formato de "chips" que filtram a lista por categorias pré-definidas pelo sistema, exibindo a contagem dinâmica de cada uma (ex: "Todos (13)", "Reclamação (1)", "Impasse (8)", "Outros (4)").

    Ordenação de Fila (SLA): Opções para reordenar a lista de clientes baseadas em regras de negócio:

        Urgência: Prioriza as tags de maior gravidade (ex: Crítico vs Médio).

        Tempo de Espera: Prioriza os clientes que estão há mais tempo aguardando resposta.

8. Cards de Atendimento (Listagem de Clientes)

Cada cliente na fila deve ser representado por um card expansível contendo um resumo rico de dados:

    Identificação e Contato: Avatar (podendo ser as iniciais do cliente), Nome Completo e número de telefone/WhatsApp formatado.

    Sistema de Tags Multicor: Indicadores visuais que classificam o atendimento em duas frentes:

        Natureza da mensagem: (ex: 🔴 RECLAMAÇÃO, 🔵 IMPASSE).

        Nível de gravidade: (ex: 🔥 CRÍTICO, ➖ MÉDIO).

    Diagnóstico Sistêmico: Exibição do "Motivo" em formato de variável do sistema (ex: reclamacao_qualidade, impasse_nas_alternativas) e um resumo numérico de engajamento (ex: "1 agendamento - 2 mensagens").

    Métrica de Espera (SLA Tracker): Um contador proeminente exibindo exatamente há quanto tempo aquele cliente está esperando por uma resposta humana (ex: "6d 22h EM ESPERA").

    Ações de Resolução Rápida:

        Botão "WhatsApp": Ação primária para assumir o atendimento, abrindo a janela de chat com o cliente.

        Botão "Devolver ao bot": Ação secundária para reativar a automação assim que o problema humano for resolvido, tirando o cliente desta fila.

9. Visualização Expandida (Contexto do Atendimento)

Ao clicar no ícone de expandir do card do cliente, o sistema deve revelar o contexto daquela conversa sem obrigar o usuário a carregar uma nova página de chat completo:

    Histórico de Próximos Agendamentos: Um componente listando os serviços futuros daquele cliente, detalhando o serviço (ex: Pedicure), o profissional responsável, a data, o horário, o valor consultivo do serviço e o status do agendamento (ex: CONFIRMADO).

    Preview de Últimas Mensagens: Um mini-feed simulando a interface de um chat para dar contexto imediato ao gestor:

        Mensagem do Cliente: O gatilho que causou o problema (ex: texto relatando insatisfação com um serviço anterior).

        Mensagem do Bot (Prevu): A última resposta automática dada pela inteligência artificial informando que um humano assumirá o caso em breve.

        10. Módulo: Agenda Interativa (Navegação e Estrutura)

A visualização principal deve ser robusta, permitindo que a recepção tenha uma visão panorâmica da operação do salão.

    Controles de Visualização (Header):

        Navegação de Tempo: Botões para retroceder ou avançar os dias/semanas ("<" e ">"), um botão rápido para voltar a "Hoje" e a exibição clara do período selecionado (ex: "11 - 17 De Maio De 2026").

        Alternância de Visão: Toggle para alternar a grade entre "Semana" e "Dia".

        Atualização Manual: Um botão "Atualizar" para forçar o recarregamento dos dados da grade (útil para recepções muito movimentadas).

    Estrutura da Grade (Grid):

        Eixo X (Colunas): Representam os dias da semana e horários. Deve indicar visualmente dias de inatividade (ex: domingo marcado como "FECHADO" com hachuras).

        Eixo Y (Linhas): Representam os profissionais ativos. Cada linha deve exibir o avatar colorido, nome e um indicador rápido (bolinha com número) de quantos atendimentos aquele profissional tem no período.

    Sistema de Filtragem: * Botão "Filtrar" que abre uma barra de seleção múltipla, permitindo isolar a agenda de um ou mais profissionais específicos (ex: exibir apenas a "Camila Souza"). Deve incluir um botão "Limpar" para remover os filtros.

    Blocos de Agendamento (UI):

        Os cards na grade devem ter cores vinculadas ao profissional (ex: Rosa para Ana, Azul para Beatriz).

        Devem exibir o horário de início e o nome do cliente de forma resumida.

        Indicadores de Ocupação: Pequenos traços coloridos no topo da coluna do dia para mostrar, em uma visão macro, onde há horários bloqueados.

11. Módulo: Criação de Novo Agendamento (Sidepanel)

Acionado pelo botão principal "+ Novo agendamento", este painel lateral deve permitir a criação rápida de reservas sem que o usuário perca o contexto da grade.

    Busca e Vínculo de Cliente: Campo de texto autocompletável para buscar o cliente por nome ou telefone. Se não existir, deve permitir o cadastro rápido.

    Seleção de Serviço: Dropdown listando os serviços. Ao ser selecionado, deve exibir a duração estimada e o valor de tabela, além de uma tag de categoria (ex: "CABELO").

    Filtro Inteligente de Profissionais: O sistema deve cruzar dados e exibir no campo "Profissional" apenas aqueles que estão capacitados/configurados para realizar o serviço selecionado (ex: "Mostrando apenas profissionais que atendem este serviço (1 de 3)").

    Seletor de Data e Hora (Motor de Disponibilidade):

        Calendário mensal para escolha do dia.

        Grade de horários que exibe apenas os "slots" livres (ex: 11:15, 11:30), ocultando ou desabilitando os que já estão ocupados ou que causariam sobreposição de agenda.

    Registro de Sinal/Pagamento (Informativo): * Fiel à nossa regra de negócio consultiva , o sistema terá botões para a recepção registrar a intenção ou a confirmação de que um adiantamento foi feito por fora (ex: "Sem sinal", "Dinheiro", "Cartão", "PIX (sinal)"). Isso não acionará gateways, apenas alimentará o status no banco de dados.

12. Módulo: Gestão e Detalhes do Agendamento

Ao clicar em um bloco já existente na agenda, o sistema deve abrir um modal com o raio-x daquele compromisso.

    Cabeçalho de Status: Exibição clara do estado do agendamento através de tags (ex: verde para "CONFIRMADO").

    Ações de Comunicação: Botões de atalho rápido integrados ao card (ícone de WhatsApp e Telefone) para contatar o cliente instantaneamente.

    Resumo Financeiro e de Tempo:

        Exibição do valor consultivo do serviço e uma tag confirmando se houve sinal (ex: "R$ 80,00 SINAL PAGO").

        Contador dinâmico de proximidade (ex: "EM 2 DIAS").

    Ações de Gerenciamento: Botões primários e secundários para "Reagendar", "Editar" ou "Cancelar" o compromisso.

13. Módulo: Fluxo de Reagendamento e Notificação

Se o usuário optar por "Reagendar", a interface muda para focar na transição de datas.

    Linha do Tempo Visual: Indicador claro mostrando de onde o agendamento está saindo ("DE: Sexta-Feira... 09:30") para onde ele vai ("PARA: Sexta-Feira... 12:45").

    Manutenção ou Troca de Profissional: Dropdown permitindo manter o profissional atual ou transferir o serviço para outro membro da equipe.

    Motor de Notificação Automática (Preview): * O sistema deve exibir um aviso de que o "Cliente será avisado via WhatsApp" e gerar um balão simulando a mensagem que será enviada automaticamente pelo bot assim que o usuário salvar (ex: "Oi Patrícia Souza! Sua sessão... foi remarcada..."). Isso garante previsibilidade para a recepção.

14. Módulo: Página Pública do Salão (Landing Page sem login)

Uma página aberta ao público, sem necessidade de login, que funciona como a "vitrine" do salão na internet. É o link que o salão coloca na bio do Instagram, no Google Meu Negócio ou envia para clientes novos. Cada salão (tenant) tem a sua própria página, com a sua identidade visual (White-Label).

    Endereço Próprio por Salão (Slug):

        Cada salão deve ter um identificador público único e legível na URL (ex: "/s/studio-bella"). O prefixo "/s/" evita conflito com as rotas internas do sistema (ex: /login, /agenda).

        O slug deve ser gerado automaticamente a partir do nome do salão no cadastro (minúsculas, sem acentos, espaços trocados por hífen) e, se já existir, receber um sufixo numérico (ex: "studio-bella-2").

        O gestor pode editar o slug na tela de Configurações. O sistema deve avisar que links antigos já divulgados deixarão de funcionar após a troca.

    Controle de Publicação:

        A página nasce desativada. O gestor decide quando publicar através de um botão "Publicar página" em Configurações, com um link "Ver como o cliente vê" para pré-visualizar antes.

        Página desativada ou slug inexistente deve exibir uma mensagem neutra ("Página não encontrada"), sem revelar se o salão existe no sistema.

    Conteúdo Exibido:

        Cabeçalho: Logotipo e nome do salão (os mesmos já usados no menu lateral), uma frase curta de apresentação editável pelo gestor e o botão principal de contato.

        Catálogo de Serviços: Lista apenas dos serviços ativos, agrupados por categoria (ex: "CABELO", "UNHAS"), exibindo nome, duração estimada e valor de tabela (ex: "Escova - 45 min - R$ 60,00"). O gestor pode optar por ocultar os preços ou exibi-los como "a partir de", já que o valor final pode variar.

        Horário de Funcionamento: Tabela dos dias da semana usando os mesmos horários configurados para a Agenda (dias fechados aparecem como "FECHADO"), com um selo dinâmico "Aberto agora" ou "Fechado agora" calculado pelo horário de Brasília.

        Localização e Contato: Endereço completo com link para abrir no Google Maps, telefone/WhatsApp formatado e link para o Instagram do salão.

        Galeria de Fotos: Até 6 fotos do espaço ou de trabalhos realizados, enviadas pelo gestor em Configurações. Seguindo o mesmo limite já usado para o logotipo (sem armazenamento externo de arquivos), cada foto deve ter no máximo 500KB.

        Equipe (opcional): Se o gestor ativar, exibe o nome e o avatar (iniciais) dos profissionais ativos, com os serviços que cada um realiza.

    Agendamento e Contato (Regra de Negócio):

        Fiel à nossa decisão de não integrar a API do WhatsApp, a página não cria agendamentos sozinha. O botão principal "Agendar pelo WhatsApp" apenas abre uma conversa no WhatsApp do salão (link wa.me) com uma mensagem pronta (ex: "Olá! Vi a página do Studio Bella e gostaria de agendar uma Escova."). Se o cliente clicar a partir de um serviço específico, o nome do serviço já vem preenchido na mensagem.

        A recepção recebe a mensagem no WhatsApp normalmente e registra o agendamento na Agenda Interativa como já faz hoje.

        Agendamento online direto pela página (cliente escolhendo serviço, profissional e horário livre usando o Motor de Disponibilidade) fica como evolução futura e não faz parte desta primeira versão.

    Privacidade e Segurança:

        A página só pode exibir informações institucionais do salão. Nunca deve expor dados de clientes, ocupação da agenda, valores de comissão, faturamento ou estoque.

        Os dados públicos devem ser servidos por uma rota própria sem autenticação, que localiza o salão pelo slug e consulta apenas os campos liberados acima, mantendo o isolamento entre salões (multi-tenant).

    Experiência e Divulgação:

        Layout pensado primeiro para celular, já que a maioria dos acessos virá do Instagram e do WhatsApp.

        Título da aba e pré-visualização do link (ao compartilhar no WhatsApp/Instagram) devem mostrar o nome, a frase de apresentação e o logotipo do salão.
