# TAD — SuperChat

**Komunick Inteligência e Tecnologia** · **Atualizado em:** 04/11/2026
**Fonte oficial:** `docs/TAD.md` no repositório · **Comportamento:** `docs/PRD.md`

Levantamento parcial: este documento cobre o que o fork acrescenta ao Ticketz. O restante do sistema segue o desenho do
upstream, resumido na segunda parte do `AGENTS.md`.

## 1. Solução e tecnologias

**Visão geral:** o Ticketz (github.com/ticketz-oss/ticketz, AGPL-3.0) é um atendimento multiusuário de WhatsApp com
filas, chatbot, etiquetas, agendamentos e campanhas. O fork mantém a base e acrescenta sete recursos (PRD RF-002 a
RF-008), o link de código-fonte (RF-001) e a identidade visual da Komunick (RF-009), com mudanças pequenas nos arquivos
do upstream para facilitar a mesclagem de novas versões.

**Partes e responsabilidades:**
- `backend/src/helpers/*Rules.ts`, `AccessHours.ts`, `ScheduleRecurrence.ts`, `SlaPanel.ts`: regras de negócio em
  funções puras, sem banco (classificação do SLA, agregação do painel, atribuição da carteira, plano de movimento do
  Kanban, horário de acesso, próxima data da série).
- `backend/src/services/SlaServices`, `KanbanServices`, `ContactServices/SetContactWalletService`,
  `ScheduleServices/CreateNextOccurrenceService`: buscam os dados, aplicam a regra e gravam.
- `backend/src/helpers/TicketPauseAndClose.ts` (transição para pausado, exigência do motivo e
  `ACTIVE_TICKET_STATUSES`), `BusinessDays.ts` (feriados e próximo dia útil) e `ScheduleTargets.ts` (destinatários e
  caminho do anexo): mais regras puras.
- `backend/src/services/CloseReasonServices` (cadastro e relatório dos motivos) e
  `ScheduleServices/CreateService.ts` (`CreateSchedulesService`, um agendamento por destinatário numa transação).
- `backend/src/helpers/TagScope.ts`: normalização de setores, visibilidade das etiquetas e seleção de ids da mesma
  empresa; `TagServices/SyncTagsService` mantém a associação no atendimento ou contato conforme `tagsMode` (RF-019).
- Rotas novas: `GET /sla` (admin), `GET /kanban`, `PUT /kanban/tickets/:ticketId`, `PUT /contacts/:contactId/wallet`
  (admin), `GET /close-reasons` (qualquer usuário: os ativos; `?all=true` para admin), `POST`, `PUT` e `DELETE
  /close-reasons/:closeReasonId` e `GET /close-reasons/report` (admin), `POST /schedules/media` (envio do anexo).
- Frontend: `pages/Sla`, `pages/Kanban`, `pages/CloseReasons`, `components/AccessHoursEditor`,
  `components/CloseTicketModal`, `components/ScheduleExtras`, `helpers/sla.js`, `theme/komunick.js` (tokens de cor e
  ajustes do Material-UI) e campos novos nos formulários existentes (etiqueta, contato, usuário, agendamento,
  configurações). A tela de login foi reescrita (`pages/Login`).

**Percurso principal:**
- SLA: `MessageServices/CreateMessageService` marca `Tickets.unansweredSince` na primeira mensagem nova do cliente e
  limpa na mensagem da empresa quando o atendimento está `open`; `UpdateTicketService` e o fechamento em massa da
  conexão limpam ao fechar. `GET /sla` lê os atendimentos `open`/`pending` com o início do ciclo atual
  (`TicketTraking` sem `finishedAt`) e monta o painel com `buildSlaPanel`. A lista de atendimentos recebe
  `unansweredSince` em todo payload de ticket (REST e socket) e calcula o selo no navegador com o prazo lido da
  configuração `slaMinutes`, liberada a não administradores em `safeSettingsKeys`.
- Carteira: `FindOrCreateTicketService` consulta `walletAutoAssign`, o responsável (`Contacts.walletUserId`) e as filas
  dele e da conexão; com atribuição, cria ou reabre o atendimento como `pending` com `userId` e `queueId`, e o
  `wbotMessageListener` já pula o chatbot quando o atendimento tem `userId`.
- Kanban: as colunas são etiquetas com `kanban = 1`. `PUT /kanban/tickets/:id` calcula com `planKanbanMove` as
  etiquetas de Kanban a remover e a acrescentar, grava em `TicketTags` e emite a atualização do ticket pelo socket. O
  quadro escuta `company-<id>-ticket` e `-appMessage` e recarrega com atraso de 1 s.
  `KanbanVisibility` compartilha a elegibilidade por empresa/estado/fila/propriedade entre listagem e movimento;
  o ator atual precisa manter o vínculo à empresa do Bearer. Movimento trava ator, filas, associações e atendimento
  em transação, sem locking joins; remove/adiciona etiquetas e hidrata o retorno na mesma transação. O evento ocorre
  após commit. Colunas/destino usam `TagScope` (RF-019); a remoção explícita do legado permanece possível. Associações
  do DTO também são limitadas à empresa. Ver [correções de integração](specs/correcoes-integracao-pr29.md).
- Horário de acesso: `AuthUserService` (login) e `RefreshTokenService` (renovação) recusam com
  `ERR_OUT_OF_ACCESS_HOURS` quando `canAccessNow` é falso; sessões de impersonação não são checadas.
- Recorrência: `SendScheduledMessageService` chama `CreateNextOccurrenceService` após o envio ou a falha. A próxima
  data vem de `nextOccurrence(recurrenceAnchorAt, recurrence, max(agora, sendAt), recurrenceEndAt)` e, com
  `businessDaysOnly`, passa por `businessDayInZone`. A ocorrência copia os campos de roteamento e o fuso.
- `Schedules.timezone` guarda a zona IANA. O cliente envia a hora civil e a zona. O servidor calcula o instante
  com Luxon e mantém o calendário local para o dia útil e a série. Um instante legado com offset continua válido.
  Um registro sem fuso usa o fuso do processo até ser atualizado.
- `ReconcileSchedulesService` reconcilia o banco e o Bull pelo ID e horário da ocorrência. O worker reserva por
  atualização condicional. `deliveryStage` separa falha antes do despacho, resultado incerto e aceitação.
  `recurrencePending` mantém o avanço da série recuperável. A criação da próxima data e o consumo dessa indicação
  ocorrem na mesma transação. As migrações `20261216120000` e `20261216120100` não presumem o resultado de
  falhas anteriores à atualização. Ao reverter, interromper os workers antes de remover os marcadores.
- Roteamento agendado: o job carrega a ocorrência atual pelo ID. `Schedules.queueId` identifica a fila escolhida
  e `routingMode` conserva a exigência de fila ou atendimento mesmo após a remoção de um vínculo. Antes do
  envio, o serviço confere a empresa, o contato e o canal conectado. `GetQueueWhatsApp` aplica a mesma seleção
  de canais do Novo atendimento e restringe ao WhatsApp da conversa quando há `ticketId`.
- Pausa: `paused` é um status novo de `Tickets.status`. `UpdateTicketService` recusa com `checkStatusTransition` a pausa
  de quem não está `open`. As buscas de "atendimento ativo do contato" (`FindOrCreateTicketService`,
  `FindOrCreateTicketServiceMeta`, `CheckContactOpenTickets`, `MergeContactsService`, `WhatsAppController` e o Kanban)
  usam `ACTIVE_TICKET_STATUSES` (`open`, `pending`, `paused`), então a mensagem do cliente cai no atendimento pausado.
  O aviso pelo socket segue o do upstream (`company-<id>-<status>` e `user-<id>`); a aba "Pausados" é uma lista com
  `status=paused`. O SLA só olha `open` e `pending`, então o pausado sai do painel e do selo.
- Motivo de finalização: na transição para `closed`, `UpdateTicketService` lê a configuração `closeReasonRequired` e os
  ids ativos da empresa e aplica `checkCloseReason`; só exige quando a chamada traz o usuário (`TicketController.update`)
  e o atendimento não é grupo. Motivo e observação ficam no `TicketTraking` do ciclo que fecha; o relatório agrupa
  `TicketTraking` por `closeReasonId` com `finishedAt` nos últimos N dias.
- Agendamento completo: `POST /schedules` com `contactIds` ou `tagId` chama `CreateSchedulesService`, que junta os
  contatos da etiqueta (`ContactTags`) aos escolhidos com `mergeRecipients`, filtra pela empresa e cria todos com
  `bulkCreate` numa transação; o socket recebe um `create` por agendamento. O anexo sobe antes por
  `POST /schedules/media` (`saveMediaToFile` com `persistant`, em `public/media-persistant/<empresa>/...`) e o
  agendamento guarda só o caminho; no envio, `queues.ts` passa `path.resolve(getPublicPath(), mediaPath)` ao
  `SendMessage`. Com `businessDaysOnly`, `sendAt` é levado ao dia útil e `recurrenceAnchorAt` guarda a data pedida.

**Tecnologias:** as do upstream (Node 24, Express, TypeScript, Sequelize, Postgres 16, Redis/Bull, React 17, Material-UI
v4, i18next). O fork não acrescenta dependências. Arrastar e soltar do Kanban usa a API nativa do navegador (HTML5 drag
and drop). Situação: confirmada (é o que está no código).

**Organização do código:** os arquivos novos levam o nome do recurso; os trechos maiores alterados em arquivos do
upstream têm o comentário "Zap Komunick". Textos novos da interface ficam em
`frontend/src/translate/languages/komunick.js`, mesclado sobre os dicionários do upstream em
`translate/languages/index.js` (idiomas sem entrada caem no inglês).

**Visual (RF-009):** `theme/komunick.js` guarda os tokens de cor dos dois temas (fundo, papel, bordas, textos, chat e
balões) e as mudanças nos componentes do Material-UI (raios, botões, abas, campos, tabelas, chips). O `App.js` cria o
tema com `createKomunickTheme`, que mescla esses valores sobre o tema do upstream sem mudar as chaves que os
componentes do Ticketz usam. Cores que o upstream escreve direto nos componentes foram trocadas pelos tokens só onde
apareciam (chat em `MessagesList`, barra do topo em `layout/index.js`, itens da lista e abas). Logo e ícones padrão
estão em `public/vector/` e nos PNGs de `public/`; o Whitelabel da empresa continua por cima deles.
A marca padrão é SuperChat. `BrandLogo` usa a composição vertical no login, Sobre e menu aberto; a composição
horizontal atende aos cabeçalhos Foco/Painel e o símbolo compacto ocupa trilhos e cabeçalhos estreitos.
A sidebar preta usa a variante para fundo escuro nos dois temas; imagens personalizadas continuam respeitadas.
A [logo Essencial](specs/superchat-logo-essencial.md), escolhida pelo usuário entre quatro propostas, substitui a
composição do [topo minimalista anterior](specs/superchat-topo-minimalista.md). Os SVGs completos usam canvas
200×64 e o wordmark sem símbolo: Manrope 450 em `super`, 650 no `Chat` verde e 500 no Powered by de 8 unidades.
O endosso reúne Powered by e a assinatura oficial em uma linha abaixo do nome. O header Foco/Painel mantém a
caixa de 336×56 px e posiciona o mesmo wordmark à esquerda, ampliado em 10%, com o endosso completo à direita.
A sidebar usa altura mínima de 72 px e padding vertical de 4 px, sem fixar a altura da imagem ou impedir
crescimento para uploads Whitelabel. As medidas dos elementos estão em `public/vector/README.md`;
o símbolo compacto, favicon e seleção de ativos personalizados por `BrandLogo` permanecem preservados.
SuperChat e Powered by usam contornos. O endosso completo vem do SVG oficial publicado pela Komunick, preservado
integralmente em `vector/komunick-completa.svg`, com seu PNG embutido de 173×48. Ampliações têm o limite dessa imagem.
Nenhum dos ativos depende de fonte ou imagem externa durante a renderização. O wordmark anterior fica preservado em
`vector/komunick.svg`. `productBrand` normaliza somente nomes de produto
legados na apresentação; a leitura pública não reescreve configurações, mensagens ou históricos. Títulos iniciais,
PWA e nomes de downloads usam SuperChat, incluindo falhas de leitura da configuração. O issuer padrão de novos
cadastros 2FA muda só o rótulo; inscrições existentes e segredos permanecem válidos. Veja
[identidade SuperChat](specs/superchat-identidade.md) e [navegação e marca](specs/superchat-navegacao-marca.md).
O favicon padrão usa `vector/superchat-icon.svg`; o endereço antigo continua compatível. HTML, React e PWA usam o
endereço próprio da marca, enquanto Whitelabel mantém seus ícones personalizados. Financeiro fica fora de
`MainListItems`; Foco/Mais/paleta não oferecem esse item. Configurações não monta ContainersManager nem oferece a
seção Docker nos controles de desktop ou celular. Rotas, APIs e infraestrutura de publicação não mudam.
A Direção B do
Stitch entra como tokens: `sidebar*` (menu preto, igual nos dois temas), `accent`, `selectedRow`, `tagBackground` e
`bubbleMineBorder`, usados em `layout/index.js`, `layout/MainListItems.js` e `TicketListItemCustom`.

## 2. Dados e integrações

**Dados principais (migrações `20261021120000` a `20261021120300`):**
- `Tickets.unansweredSince` (data, nulo) e índice `(companyId, status, unansweredSince)`. A migração estima o valor dos
  atendimentos já abertos.
- `Contacts.walletUserId` (FK `Users`, `ON DELETE SET NULL`) e índice `(companyId, walletUserId)`.
- `Users.accessHours` (JSONB, nulo): `{ weekdays: number[], start: "HH:mm", end: "HH:mm" }`.
- `Schedules.recurrence` (texto, padrão `none`), `recurrenceEndAt` e `recurrenceAnchorAt` (datas, nulas).
- Configurações por empresa (`Settings`): `slaMinutes` (padrão 0), `slaOldTicketHours` (padrão 72),
  `walletAutoAssign` (padrão `disabled`), `closeReasonRequired` (padrão `disabled`).

**Dados da segunda entrega (migrações `20261021130000` e `20261021130100`):**
- Tabela `CloseReasons` (`name`, `active` padrão verdadeiro, `companyId` com `ON DELETE CASCADE`), índice por empresa.
- `TicketTraking.closeReasonId` (FK `CloseReasons`, `ON DELETE SET NULL`) e `closeReasonNote` (texto).
- `Schedules.mediaPath` e `mediaName` (texto, nulos) e `businessDaysOnly` (booleano, padrão falso).
- `Tickets.status` ganha o valor `paused` (a coluna já é texto livre; não há migração).
- `Chats.isDirect` (booleano, padrão falso; migração `20261026120000`): conversa a dois do chat interno (RF-010).
  `POST /chats/direct` `{ userId }` acha ou cria a conversa entre o usuário logado e outro da mesma empresa
  (`FindOrCreateDirectService`; 400 para si mesmo ou sem `userId`, 404 para usuário de outra empresa); editar ou excluir
  uma conversa a dois responde 403 (`ERR_CHAT_DIRECT_READONLY`). A lista de conversas passa a vir por `updatedAt`.
- `POST /tickets/bulk` `{ action: accept|transfer|close|tag, ticketIds, queueId?, userId?, closeReasonId?, closeReasonNote?, tagIds? }`
  (RF-011): `helpers/BulkTicketActions` valida e monta a alteração (até 100 ids, sem repetidos; aceitar só de
  `pending`, transferir e finalizar de `open`/`pending`/`paused`); o controlador confere a empresa e a situação de cada
  um e chama `UpdateTicketService` em sequência, sob o mesmo mutex do `PUT /tickets/:id`. Resposta `{ done, failed }`
  com o erro de cada id que não passou; uma falha não interrompe os demais. Sem tabela nova.
  A ação `tag` (RF-019) recebe de 1 a 20 ids de etiquetas e aceita também `closed` pela API (a aba Resolvidos continua
  sem seleção em lote); adiciona às associações atuais, sem duplicar, e usa `SyncTagsService`. Cada atendimento recebe
  somente etiquetas compatíveis com seu setor; sem nenhuma compatível, vai para `failed`. Em `tagsMode=contact`,
  altera `ContactTags`; em `ticket` ou `both`, altera `TicketTags`, preservando a semântica da sincronização da conversa.
- `GET /tickets` ganha os filtros do painel (RF-012): `whatsappIds`, `userIds`, `filterTags` (listas JSON, até 50),
  `createdFrom`/`createdTo` (`AAAA-MM-DD`, dia inteiro no fuso do backend), `unread`, `slaBreached`, `wallet`
  (`mine`|`none`). `helpers/TicketFilters` valida (400 com `ERR_FILTER_*`) e monta as condições somadas com `AND` às da
  lista; `userIds` só vale para administrador; as etiquetas entram no mesmo cálculo das etiquetas da busca; SLA
  estourado = aberto ou aguardando, sem chatbot e `unansweredSince` mais antigo que o prazo. No frontend,
  `components/TicketsFilters` repete a regra para os eventos do socket. Sem tabela nova.
- `GET /users/online` (administrador; RF-013): `OnlineUsersService` lê as sessões que o socket já grava em
  `UserSocketSessions` (online = alguma ativa; desde = a mais antiga ativa; visto por último = maior `updatedAt`),
  conta atendimentos `open` e `paused` de cada usuário e os finalizados hoje em `TicketTraking.finishedAt`, com as
  filas; `helpers/OnlineUsers` classifica (fora do horário pelo `canAccessNow`), ordena e resume. A página escuta
  `userOnlineChange` e `counter` (com espera de 2 s) e atualiza a cada minuto. Sem tabela nova.
- `PUT /contacts/wallet/bulk` (administrador; RF-014), declarada antes de `/contacts/:contactId/wallet`:
  `{ mode: "contacts", contactIds, walletUserId }` (até 500) ou `{ mode: "transfer", fromUserId, walletUserId }`, com
  `null` para "sem responsável". `helpers/WalletBulk` valida; `SetWalletBulkService` confere os responsáveis na
  empresa, ignora grupos e faz um `UPDATE` só nos contatos da empresa; cada contato alterado sai no evento
  `company-<id>-contact`. `GET /contacts?walletUserId=none` lista os contatos sem responsável (sem grupos). Resposta
  `{ updated, skippedGroups }`. Sem tabela nova.
- `GET /metrics?from&to&queueId&userId` (administrador; RF-015): `helpers/Metrics` valida o período (padrão: 30 dias até
  hoje; até 366; 400 com `ERR_METRICS_*`), preenche os dias vazios e monta o mapa 7×24. `MetricsService` faz consultas
  SQL com parâmetros sobre `TicketTraking` (um ciclo por linha; `waitTime` e `serviceTime` são colunas geradas) junto de
  `Tickets` (sem grupos; fila do atendimento), contando abertos por `createdAt`, finalizados por `finishedAt`, espera e
  "no prazo" por `startedAt` (`waitTime` até `slaMinutes`), dias e horas no fuso `TZ` do backend; novos contatos em
  `Contacts` e notas em `UserRatings`. Sem tabela nova.
- `GET /queue` (RF-019): `AuthorizeQueueListService` recarrega o ator por id e empresa, selecionando somente
  `id/companyId/profile/super`, e recusa vínculo, perfil ou privilégio divergentes da sessão. `QueueScopeRules`
  valida `companyId` como uma única string decimal canônica de inteiro positivo seguro. Sem parâmetro, a listagem
  continua incluindo todos os setores da empresa; informar a própria empresa preserva o acesso. Outra empresa exige
  superusuário atual confirmado, mantendo Empresas → Usuários → seleção de setores. Query inválida recebe 400 com
  `ERR_BAD_REQUEST`; ator inválido ou acesso cruzado sem privilégio recebe 403 com `ERR_NO_PERMISSION`, antes de
  `ListQueuesService`, que mantém seu filtro empresarial e ordenação por nome. Body e cabeçalhos não selecionam
  empresa. Sem migração ou alteração dos vínculos de setores dos usuários.
  Ver [especificação](specs/isolamento-setores-empresas.md).

- Mídia e opções de setores usam autorização administrativa local com ator recarregado por id/empresa e conferência
  de perfil/privilégio. A autorização precede o parser multipart. A cadeia de pais determina o setor das opções,
  incluindo filhos legados sem `queueId`; ciclos e cadeias externas são recusados. Cadastro e edição validam o
  encaminhamento efetivo; opções próprias com vínculo legado inválido continuam legíveis e podem ser reparadas com `null`.
  Listas ficam limitadas à empresa e mutações usam campos permitidos, sem mass assignment de identidade ou mídia.
  A exclusão de setores/opções verifica os descendentes antes das cascatas de `queueId` e `parentId`.
  Exclusões de arquivos validam caminho empresarial e realpath, com limpeza dos temporários de upload. Não há
  migração, exceção cross-company de superusuário ou mudança de entrega pública da mídia. Ver
  [especificação](specs/autorizacao-midia-opcoes-setores.md).
- `Tags.queueIds` (JSONB, nulo; migração `20261027130000-add-queue-ids-to-tags`): ids dos setores em que a etiqueta é
  oferecida; `null` ou lista vazia significa todos os setores. `TagController` valida os ids contra `Queues.companyId`
  antes de criar ou editar. `GET /tags` e `GET /tags/list` usam `TagScope.isTagVisible`: gerais e setores do usuário,
  ou todas para administrador; `GET /tags/list?queueId=<id>` restringe às gerais e ao setor da conversa. `queueId=0`
  representa uma conversa sem setor e oferece somente etiquetas gerais; a ausência do parâmetro mantém a listagem
  conforme os setores do usuário.
  `POST /tags` define os setores somente nos valores de criação; encontrar uma etiqueta existente não os altera.
  Mudar os setores de um registro existente continua passando pela edição autorizada em `PUT /tags/:id`.
- `GET /contacts?tagIds=[1,2]` (RF-019): lista JSON com até 20 ids inteiros positivos, combinada com busca e carteira.
  `ListContactsService` seleciona contatos com qualquer etiqueta em `ContactTags` ou em `TicketTags` de algum
  atendimento, sem restrição de status, mantendo o filtro de empresa da listagem. O filtro vazio não restringe.
  A contagem usa contatos distintos para que a associação com várias etiquetas não gere páginas extras.

**Integridade:**
- `unansweredSince` só muda com mensagem nova: `CreateMessageService` confere se a mensagem já existia antes do
  `upsert`, então edições e reações de mensagens antigas não reiniciam a espera.
- O responsável da carteira é validado na mesma empresa e só pela rota de administrador; a edição comum de contato não
  grava `walletUserId`.
- `SyncTagsService` busca atendimento e contato com `companyId` e só associa etiquetas da mesma empresa; ids enviados
  pelo cliente não podem ligar entidades de empresas diferentes. A mesma proteção vale na ação de etiquetar em lote.
  Novas associações respeitam o setor da conversa; etiquetas antigas de outro setor permanecem se vierem no pedido,
  permitindo preservar o contexto após uma transferência sem impedir sua remoção explícita.
- Kanban mexe só em etiquetas com `kanban = 1`; o atendente sem perfil admin só move o que vê.
- A série recorrente guarda a âncora para não acumular desvio de datas; editar só o texto preserva a âncora.
- O motivo de finalização é conferido na empresa e entre os ativos no servidor, com ou sem exigência; ids inválidos
  nas rotas de motivo respondem 404.
- O caminho do anexo do agendamento só é aceito no formato `media-persistant/<empresa>/<pasta>/<arquivo>`, da própria
  empresa e sem `..`; vale na criação e na edição.
- O dia útil é calculado no fuso do backend (`TZ`, que nos compose do upstream vem como `America/Sao_Paulo`).

**Integrações:** nenhuma nova. O envio continua pelo WhatsApp do Ticketz (Baileys).

**Proposta da rodada 3:** ver [`docs/specs/rodada-3-ia-integracoes.md`](specs/rodada-3-ia-integracoes.md) para o plano
de IA assistida e Acessórias/SCI. Os recortes P0 e P1/P2/P3 simulados são definidos separadamente abaixo;
conexões reais continuam propostas. O código herdado já contém transcrição por
OpenAI/Groq. Antes de novas chaves, o plano prevê separar credenciais de `Settings` e impedir sua serialização em
`Company.settings`, além de conferir autorização do contexto e a proteção de documentos externos.
O recorte P0 autorizado separadamente está definido no PRD RF-020 e em
[`docs/specs/p0-credenciais-isolamento.md`](specs/p0-credenciais-isolamento.md); os demais usos de IA e conectores
continuam propostos.
O P1 autorizado posteriormente usa apenas provedor simulado, conforme RF-021 e
[`docs/specs/p1-assistente-revisao.md`](specs/p1-assistente-revisao.md); nenhum provedor de IA real é conectado.
O P2 autorizado usa somente catálogo/pendências fictícios, conforme RF-022 e
[`docs/specs/p2-acessorias-consultas.md`](specs/p2-acessorias-consultas.md), sem conexão ao Acessórias real.

**Compatibilidade:** todas as colunas novas são opcionais e as configurações novas começam desligadas, então uma
instalação existente mantém o comportamento até o gestor ativar. As rotas e payloads existentes só ganharam campos.

## 3. Telas, acesso e cuidados

**Telas e navegação:** menu "Kanban" (atendimento), "Painel de SLA" (gerência, só admin) e "Motivos de finalização"
(administração); coluna e chave de Kanban em Etiquetas; responsável e filtros de carteira e etiquetas em Contatos; horário de
acesso no formulário do usuário; "Repetir", contatos, etiqueta, anexo e "Enviar só em dia útil" no agendamento; grupo
"SLA e carteira de clientes" e "Exigir motivo ao finalizar" em Configurações; aba "Pausados" e botões Transferir,
Pausar, Retomar e Finalizar no atendimento.

**Menu lateral (RF-009):** `layout/index.js` usa `Drawer.PaperProps.onPointerEnter` para abrir o trilho somente com
ponteiro mouse, breakpoint desktop e variante permanente. A entrada define aberto, sem toggle/timer ou fechamento
ao sair; mantém a transição visual, os controles e a persistência existentes. Foco desktop não monta Drawer e a
gaveta temporária móvel continua controlada por toque/botão.

**Login e dashboard por perfil (RF-009):** `helpers/sessionHome` compartilha o destino entre `useAuth` e `routes/Route`:
`/` para administrador com interface administrativa disponível, `/tickets` para os demais. `Route` aplica os guards
dentro do `render` de `RouterRoute`, após o match; somente `/` recebe `adminOnly` em `routes/index`. O carregamento
da sessão/perfil não monta antecipadamente a página protegida; a navegação direta também não monta o
dashboard para quem não deve vê-lo. Isso evita consultas administrativas durante o login comum sem alterar a
autorização backend: `/dashboard/tickets`, `/dashboard/users` e `/dashboard/status` mantêm `isAuth`/`isAdmin`/
`isCompliant`. `hideAdminUI` mantém o destino inicial `/tickets`, sem revogar o acesso direto de um perfil `admin`.
A [definição do recorte](specs/login-dashboard-perfil.md) preserva os demais destinos privados e 2FA.
Regressões cobrem a montagem e o redirecionamento, complementadas por login real com usuários fictícios,
restauração da sessão, acesso direto e respostas autorizadas/negadas das três APIs, em ambos os temas e celular.

**Chat interno (RF-010):** `pages/Chat` mantém a API e os eventos existentes, separando carga da lista, histórico e
envio. A identidade da conversa e a geração da busca delimitam as respostas do histórico; mensagens de HTTP/socket
são mescladas por ID. Ao repetir a carga da lista, alterações locais/socket posteriores ao início da busca prevalecem
sobre o snapshot recebido, inclusive exclusões. Falhas de leitura têm repetição por GET, sem repetir envios confirmados.
O composer aguarda confirmação antes de limpar texto/anexos, bloqueia submissão simultânea e distingue Enter,
Shift+Enter e composição de texto. Cada conversa mantém seu próprio gravador e encerra a captura ao desmontar;
áudio convertido cujo envio falhou permanece como anexo para repetição manual. Layout e bolhas usam os tokens
existentes e limites relativos à largura disponível. Textos do fork ficam em `translate/languages/komunick.js`;
não há dependência ou migration nova.

A verificação da interface cobre falha e repetição, respostas fora de ordem, deduplicação, teclado, seleção/busca e
envio/leitura entre atores fictícios, além de ambos os temas e celular. A [correção de autorização](specs/chat-interno-autorizacao.md)
aplica `helpers/ChatAuthorization` e `ChatService/AuthorizeChatService` às operações expostas. O ator é recarregado
na empresa autenticada; o snapshot usa participantes atuais da mesma empresa e somente `id/name` de usuários.
Mutações são transacionais, com bloqueio do chat e validação de participantes antes das escritas. O proprietário
é bloqueado por ID antes do chat, com releitura posterior; isso evita um ciclo com a exclusão de usuário que remove
seus chats por cascata. Esse bloqueio não autoriza nem expõe dados de um proprietário que mudou de empresa.
Leitura ignora o `userId` do corpo. O par de uma conversa direta é serializado antes dos bloqueios de usuário,
evitando criação duplicada sem introduzir um ciclo de locks entre abertura e leitura.

`SocketServices/ChatSocketService` usa salas de usuário apenas como candidatas e revalida o contexto atual antes de
emitir; envio falha fechado se não conseguir autorizar os destinatários. Um usuário removido recebe somente o ID da
conversa a remover; página/popover não reintroduzem esse preview por resposta antiga. O início do socket confere a
empresa do token contra o cadastro antes de criar sessão ou entrar nas salas.
No cliente, `SocketContext` lê a identidade pelo claim `id` emitido pelo servidor e encerra sockets anteriores em
troca de identidade/logout, inclusive limpando listeners; um encerramento atrasado não fecha a conexão do novo ator.

`authorizeChatUpload` precede o Multer; a persistência revalida a participação sob lock. `config/chatUpload` mantém
storage específico do chat com nomes aleatórios para não sobrescrever arquivos e permitir limpeza somente dos
arquivos da requisição revogada ou não confirmada. A emissão ocorre após commit. Upload múltiplo é confirmado como
um lote, mas mantém o evento legado de apenas uma mensagem; o remetente pode atualizar o histórico após o upload.
O [recorte de anexos privados](specs/chat-anexos-privados.md) acrescenta `config/chatMedia`, fora da raiz pública,
e a rota `GET/HEAD /chats/:chatId/messages/:messageId/media`. Ela revalida empresa e participação antes de servir
conteúdo, metadados, Range ou condicionais. Somente essa rota aceita também a sessão HttpOnly `jrt`, verificando
assinatura, versão e empresa atuais, horas/IP; credenciais simultâneas devem concordar. Não emite tokens nem aceita
segredo na URL. Cache é privado/no-store, a disposição e o MIME são controlados pelo servidor. O frontend usa IDs,
sessão nativa e limpeza de players/galeria por identidade, sem fallback público nem mudança no PDF download existente.
O [recorte das miniaturas privadas](specs/chat-miniaturas-privadas.md) usa o slot `render.thumbnail` do plugin real
com `ImageSlide` e `imageProps.crossOrigin`, pois `Thumbnails` 3.29.1 não herda `carousel.imageProps`. As miniaturas
ficam sob `PrivateMediaStage`, com captura de erros e liberação das referências ao desmontar. A galeria pública
continua com o renderer padrão; o teste de regressão transforma apenas essa dependência ESM e executa o plugin real.
Após autorizar, a classificação lê no máximo 512 bytes de assinatura; isso preserva formatos conhecidos sem extensão
e mantém conteúdo ativo/desconhecido como download. O corpo continua em streaming, sem carregar o arquivo inteiro.

`ChatMediaMigrationService` inventaria basenames RAW e órfãos do namespace do chat, detecta referências estruturais de
mídia compartilhadas e copia sem sobrescrever, verificando integridade antes de remover origens públicas. Mantém as
associações e o schema. O CLI `node dist/scripts/migrateChatMedia.js` é dry-run por padrão; `--execute` exige manutenção
sem escritores, e `--check` confirma prontidão. Falha parcial exige exame e retomada, não restauração automática.
`helpers/DirectorySync` abre diretórios com `O_WRONLY` no Windows: `FlushFileBuffers` precisa de acesso de escrita.
POSIX mantém `O_RDONLY | O_DIRECTORY`. Antes de publicar arquivos, a migração sincroniza os diretórios público,
privado e seus pais recém-criados; falhas de abertura, flush ou fechamento abortam. A cópia privada verificada,
inclusive em uma retomada, recebe flush antes de remover a origem pública. A publicação continua por hardlink
exclusivo, seguida de flush do diretório; o unlink público também continua seguido de flush. Não há dependência
nova ou supressão de EPERM. Ver [migração no Windows](specs/chat-migracao-anexos-windows.md).
O servidor verifica prontidão antes de escutar HTTP. `PublicFileService` bloqueia nomes do chat antes de abrir arquivos,
confina o acesso à raiz pública e recusa symlinks; o nginx usa proxy para essa decisão e não monta mais o volume público.
O descritor de arquivos do painel RF-023 também consulta essa proteção antes de abrir o caminho e seu destino real,
para não reabrir um anexo privado por uma referência de atendimento ou por um alias interno ao filesystem.

A verificação de autorização cobre empresa/participante/dono, ausência de efeitos negados em banco/arquivos/eventos,
associação legada indevida, remoção/mudança de empresa, concorrência real e rechecagem durante stream, usando somente
novas identidades e arquivos fictícios rastreados. Privacidade acrescenta migração por hash/retomada/conflito e negativas
de entrega por todos os ingressos, além de preview/reprodução/download legítimos. Não revoga cópias já baixadas ou
arquivos dos atendimentos que continuam públicos pelo contrato do RF-023.
As regressões de migração usam arquivos próprios, falhas de flush, interrupção e retomada. Windows usa junctions
reais para testar recusa de reparse paths sem exigir privilégio de symlink; POSIX conserva os symlinks de arquivo
e a verificação de modo `0600`. O pedido de criação `0600` é verificado nas duas plataformas; os bits POSIX não
comprovam ACLs do Windows. O job Windows executa os testes nativos em Node 22 e 24; o job Linux existente mantém
a suíte completa. Testes de chamadas/retomada não constituem ensaio de corte de energia ou falha do dispositivo.

**Etiquetas por setor (RF-019):** `TagModal` usa `QueueSelect` com seleção múltipla e texto explicando que a seleção
vazia vale para todos os setores; `pages/Tags` mostra a coluna "Setores". `components/TagPicker` reúne
`useSectorTags`, `TagChecklist` e `TagPickerPopover`: a linha do atendimento abre o popover e salva por
`POST /tags/sync`; `TagsContainer` recebe o setor da conversa, inclusive quando as etiquetas ficam no contato.
`TicketsBulk` reutiliza a lista na janela de aplicação em lote. Em Contatos, `tagIds` combina com
`walletUserId=me|none`; "Sem responsável" aparece para administradores. Textos ficam em
`translate/languages/komunick.js`.

**Tarefas (RF-009):** o item é omitido de `layout/MainListItems.js` e `layout/navItems.js`, cobrindo menu lateral,
abas e paleta Ctrl K. A rota `/todolist` e sua página continuam registradas.

**Interação:** o Kanban tem, além do arrastar, o menu "Mover para" em cada cartão (teclado e leitores de tela); o
movimento aparece na hora e volta atrás se o servidor recusar. O painel de SLA avisa quando o prazo não foi definido e
leva às configurações.

**Proteção:** as permissões são verificadas no servidor: `isAdmin` em `GET /sla`, `PUT /contacts/:id/wallet` e nas
rotas de escrita e relatório de `/close-reasons`; `MoveKanbanTicketService` confere dono/status como o
`UpdateTicketService`; o horário de acesso é aplicado no login e na renovação do token; a exigência de motivo e a regra
de pausa ficam no `UpdateTicketService`, não só na tela.

## 4. Estratégia de testes e operação

**Ambiente e comandos:** ver `AGENTS.md`.

O workflow `.github/workflows/build-docker.yml` concentra os checks backend e frontend com Node 24.22.1 e permissão
de leitura. Instala os lockfiles sem scripts de ciclo de vida, gera as chaves de tradução, verifica tipos e build,
executa lint da busca de contatos e de sua regressão e roda as suítes diretamente, sem os hooks de banco do
`npm test` backend. Os checks não usam segredos, Docker ou publicação de imagens; o job de publicação é separado
e depende da ação explícita descrita abaixo. A validação incorporada do PR #2 usa esse mesmo workflow.

**Estratégia de testes:**
- Regras puras com Jest em `backend/src/__tests__/helpers/` (sem banco): limites do SLA, agregação do painel,
  carteira, Kanban, horário de acesso (inclusive virada da meia-noite), datas da série (fim de mês, bissexto, atrasos,
  data final), pausa e motivo, feriados e dia útil (Páscoa, Carnaval, Corpus Christi, Consciência Negra a partir de
  2024), destinatários e caminho do anexo do agendamento, normalização e visibilidade de etiquetas por setor e
  validação da ação de etiquetar em lote.
- Etiquetas por setor: exercitar cadastro e edição de setores, seletores da conversa e da linha, aplicação em lote
  com preservação das associações, filtro de contatos por etiqueta em contato e atendimento, combinação com carteira
  e isolamento por empresa. Incluir conversa sem setor, etiquetas anteriores após transferência e lote com setores
  diferentes. Usar somente dados fictícios; os resultados de API e de tela ficam no PR.
- Rotas e permissões exercitadas contra o ambiente de desenvolvimento (Postgres real) por chamadas HTTP; serviços que
  dependem de eventos do WhatsApp (`CreateMessageService`, `FindOrCreateTicketService`, `CreateNextOccurrenceService`)
  chamados direto dentro do contêiner do backend. Esses roteiros não estão no repositório; o resultado fica no PR.
- Sem conexão de WhatsApp no ambiente local, o percurso real de mensagens, a edição de contato pela tela (que consulta
  o número no WhatsApp) e o envio do agendamento com anexo não são exercitados; ficam para a homologação.
- Telas conferidas por capturas do Playwright num contêiner (`node:24` com `playwright@1.49.1`) ligado à rede do
  ambiente de desenvolvimento, nos temas claro e escuro e na largura de celular.

**Validação de uso:** em homologação, com uma conexão de teste: mandar mensagem de um número de teste, conferir o
relógio no painel, responder, mover no Kanban, contato com carteira abrindo direto no responsável, usuário fora do
horário e um agendamento diário.

**Publicação e observação:** guia em `docs/DEPLOY.md`, para `superchat.komunick.com` (DNS no Cloudflare, registro
`A` somente DNS na primeira subida), ao lado do zap.komunick.com (que segue com o Ticketz 1.0.132; trocar é decisão do responsável, PRD seção 5). As imagens são
montadas no próprio servidor a partir do código (`docker-compose-komunick.yaml`), com a aplicação só em
`127.0.0.1:5480`, atrás do nginx do servidor (`deploy/nginx-host.conf.example`) ou do proxy com Let's Encrypt
(`docker-compose-komunick-proxy.yaml`). Diferenças para os compose do upstream: banco com senha
(`POSTGRES_PASSWORD`/`DB_PASS`), backend sem o socket do Docker (a autoatualização pela tela trocaria o fork pelas
imagens do Ticketz), `SOCKET_ADMIN=false`, senha do primeiro administrador por `ADMIN_PASSWORD` e segredos do JWT por
`crypto.randomBytes`, sem registro em log. Backup diário por `deploy/backup.sh` (banco e arquivos, 14 cópias).
Observação: `docker compose logs` no servidor; não há monitoramento externo. O workflow do fork
(`.github/workflows/build-docker.yml`) valida tipos, testes e build sem iniciar a aplicação. Publicação de imagens
exige `workflow_dispatch` com `publish_images=true`, desligado por padrão, no próprio repositório e em `dev`/`main`,
após os dois jobs de validação. Os destinos são `ghcr.io/komunick/zap-komunick-backend` e `...-frontend`, com tags
do SHA de origem; uma futura implantação deve selecionar o digest resultante. O workflow não faz deploy.

**Histórico do cliente e nota de transferência (RF-017):** `ListMessagesService` busca mensagens de `Tickets` do mesmo
`contactId` na empresa. Com `messageVisibility=message`, a regra dos outros atendimentos do cliente fica em
`helpers/HistoryVisibility` e é uma só para a página, o cursor, citações e respostas (`sectorHistoryFence`), os
arquivos (`TicketAttachmentService`) e a mensagem aberta por id (`AuthorizeMessageContextService`):
1. atendimento com fila atual entre as do atendente: inteiro;
2. atendimento que saiu: mensagens com `createdAt` até a última mensagem dele com `Messages.queueId` entre as filas do
   atendente (`sectorHistoryOf` faz uma consulta agrupada por `ticketId` só nos atendimentos que saíram;
   `ListMessagesService` passa os atendimentos do cliente que já carregou e `TicketAttachmentService` usa
   `loadSectorHistory`);
3. o resto: nada.
O filtro leva também `queueId IN (filas do atendente)`: o corte vem do banco como data de JavaScript (milissegundos) e
o PostgreSQL guarda microssegundos, então a própria última mensagem do setor poderia ficar logo depois do corte. Para
uma mensagem aberta por id, `seesHistoryMessage` resolve sem consulta os casos 1 e a mensagem do próprio setor, e
`sectorReachedMessage` pergunta ao banco o caso 2 com a mesma comparação do filtro, para a lista e o id nunca
discordarem. O atendimento aberto não passa por essa regra: quem pode abri-lo lê tudo. Citar ao responder leva o
atendimento aberto como contexto e segue a regra de leitura; reagir, editar, apagar, encaminhar e o histórico de edição
não levam contexto e continuam autorizados pelo atendimento da própria mensagem. Para a tela não oferecer o que seria
recusado, cada item de `historyTickets` leva `canOpen` (admin, atendimento aberto, ou fila atual entre as do
atendente) e `helpers/historyDivider.js` decide o título da divisória e o menu só com **Responder**. A nota de
transferência é gravada com a fila de destino. Limites: o corte é pelo `createdAt` (sempre a hora em que a linha foi
gravada; nenhum caminho grava mensagem nova com data antiga num atendimento existente), então uma mensagem anterior ao
corte que for editada depois aparece com o texto atual; e o custo é uma consulta agrupada sobre as mensagens dos
atendimentos que saíram do setor por carga (duas por pedido de arquivo) mais um termo `OR` de uns 100 bytes por
atendimento que saiu, em cada cópia do filtro (página, citação e respostas). Serve para dezenas desses atendimentos por
cliente; com centenas (por exemplo com `keepUserAndQueue` desligado, em que fechar tira a fila do atendimento), criar
antes um índice em `Messages (ticketId, queueId, createdAt)`.
`PUT /tickets/:id` aceita `transferNote` e
`transferMessageIds`: se a fila ou o atendente mudou, `CreateTransferNoteService` grava uma `Message` com
`mediaType` = `transferNote` (id `ZKNOTE…`, `fromMe`, `read`), texto e cópia das mensagens citadas em `dataJson`
(só do atendimento transferido, `helpers/TransferNote` limita tamanho e quantidade), e emite o `appMessage` normal. Ela não passa
pelo `CreateMessageService` (não mexe em `unansweredSince`) nem pelo envio do WhatsApp, e não altera
`Ticket.lastMessage`. O frontend desenha `transferNote` como cartão interno, sem menu de ações.

**Agenda do WhatsApp em Contatos (RF-018):** no evento `contacts.upsert` (`wbotMonitor`), depois de gravar a tabela
`Baileys`, `SyncAgendaContactsService` usa `helpers/AgendaContacts` (só `<número>@s.whatsapp.net`, ou o `phoneNumber`
de um contato `@lid`; um registro por número, nome salvo > nome verificado > nome do perfil > número) e faz um
`bulkCreate` só dos números ausentes, com `ignoreDuplicates` sobre o índice único `(number, companyId)`. Configuração
`syncPhoneContacts` (padrão `enabled`). No frontend, a paleta e o componente `ClientMatches` buscam `GET /contacts` e
abrem a conversa pelo fluxo existente `window.mentionClick`.

**Reconexão do WhatsApp:** `helpers/ReconnectPolicy` examina o código e a mensagem de `lastDisconnect.error`.
Quando o código é 500 e `data.message` é `biz vname fetch error`, o WhatsApp falhou ao buscar o nome comercial.
O SuperChat preserva as credenciais e as chaves e tenta de novo com a mesma espera crescente usada para 408, 428,
503 e códigos desconhecidos. A espera começa em 2 s, dobra até 5 min e recebe até 20% de variação. A contagem
volta a zero quando a conexão abre. Os demais erros 500 e os códigos 401, 403 e 411 apagam a sessão e pedem novo QR.
O código 440 indica que outro cliente abriu a mesma sessão. O SuperChat para a conexão, preserva as credenciais e
avisa os administradores. O código 515, comum após o pareamento, reconecta em 0,5 s.
Cada queda fica no log como `Socket <nome> closed: <motivo> -> <ação>`. Antes, toda queda que não fosse 401
reconectava em 2 s fixos, inclusive 440, e o 403 apagava a sessão e ainda tentava reconectar. Se a tentativa em si
falha (banco fora do ar, por exemplo), `helpers/ReconnectRetry` tenta de novo com espera crescente, até a conexão
existir de novo ou ser excluída do cadastro.

**WhatsApp mudo:** a biblioteca processa mensagens, confirmações e avisos em uma fila única (`processingMutex`), sem
limite de tempo. Um item que não termina prende os seguintes, mas o socket continua aberto e respondendo ao
keepalive; por isso o status segue `CONNECTED` e o envio funciona, com a mensagem no relógio por falta de confirmação.
Há três proteções:

- `helpers/HttpStreamGuard`: a biblioteca decifra downloads com `pipe()`, que não repassa erro da origem. A guarda
  entra por `transformResponse` nas opções do axios e faz o destino falhar quando a origem falha, fecha antes do fim
  ou fica 60 s sem dados. Vale para estado do aplicativo, histórico e mídia.
- `helpers/WhatsAppQueueGuard`: mede cada item da fila. Acima de 2 min, o socket fecha com 408 e o
  `ReconnectPolicy` reconecta com as mesmas credenciais. O limite dobra a cada travamento na mesma hora, até 10 min,
  para um item ruim não reiniciar a conexão sem parar. O que esperava na fila antiga não roda: decifrá-lo ali gastaria
  as chaves sem entregar a mensagem, e sem confirmação o WhatsApp o entrega de novo. O log registra
  `Socket <nome>: incoming queue stalled`. Vale para o socket no processo principal; o modo multithread não expõe a
  fila.
- `CB:status`: a estrofe `<status>` de topo, que a biblioteca não conhece, recebe confirmação simples
  (WhiskeySockets/Baileys#2858). O conteúdo continua ignorado.

`WhatsAppQueueGuardLibrary.spec` usa a biblioteca real e falha se uma atualização mudar a fila exposta.

**Saída pelo proxy (RNF):** quando `SUPERCHAT_WHATSAPP_PROXY_URL` está definida, `helpers/WhatsAppProxyAgent`
entrega o mesmo agente HTTPS para três caminhos: o WebSocket (`agent`), o upload de mídia (`fetchAgent`) e as
requisições HTTP da biblioteca via axios (`options` do socket e `getWhatsAppMediaDownloadOptions`) — downloads de
estado do aplicativo (mmg.whatsapp.net), de histórico e de conteúdo das mensagens. Sem o campo `options`, esses
downloads saíam direto do contêiner; numa rede onde só o proxy alcança a internet, falhavam com `EAI_AGAIN`,
quebravam o `resyncAppState` após cada reconexão e geravam erros em série no tratamento de mensagens. O axios fica
com `proxy: false` (não lê `HTTP(S)_PROXY` do ambiente) e recusa redirecionamentos fora de HTTPS.

**Versão do WhatsApp:** o WhatsApp recusa versões antigas do WhatsApp Web com 405 ("Connection Failure"), antes do
QR. `helpers/WhatsAppVersion` consulta três fontes ao mesmo tempo, com as opções do axios do proxy quando há proxy:
`web.whatsapp.com/sw.js` (o `client_revision`, versão que o WhatsApp Web está servindo), `waversion.ticke.tz`
(Ticketz, redireciona para o jsDelivr) e a `baileys-version.json` do Baileys. Vale a maior entre as respostas e
`backend/src/waversion.json`, que é o piso. O proxy da ARM04 (`deploy/arm04`) só abre túnel para
`whatsapp.com`, `whatsapp.net` e os dois endereços da API oficial, então na produção só o `sw.js` responde; as outras
duas recebem 403 no CONNECT e ficam só no log. O resultado fica 24 h em cache (5 min quando nenhuma fonte
responde) e é descartado quando uma
conexão fecha com 405. Essa queda vai para o log como erro, com a versão usada e a causa provável. Até 09/12/2026,
com proxy, só o arquivo valia: de 07/12 a 09/12 todas as conexões caíram com 405 até o arquivo ser atualizado à mão
(PR 95).

**Aparelho hospedado:** uma empresa que usa o WhatsApp Business junto com a API do WhatsApp na nuvem tem, além do
celular, um aparelho "hospedado" (id 99, `is_hosted="true"` na lista de aparelhos). O WhatsApp só aceita esse aparelho
no domínio próprio dele; a `libzapitu-rf` o trata como aparelho comum, a busca de chaves antes do envio volta com
"bad-request" e a mensagem inteira falha com `ERR_SENDING_WAPP_MSG`, só para esses contatos. O Baileys 7 move o aparelho
para o domínio certo, e a biblioteca não tem esse domínio. Por isso `helpers/HostedDeviceFilter`, instalado no
carregamento de `libs/wbot`, tira o aparelho hospedado da lista e a mensagem vai para o celular e os outros aparelhos
do contato. Cada aparelho retirado vai para o log como aviso, só com a contagem. Vale para o socket de processo único;
o multithread (`useMultiThreadedWbot`) roda a biblioteca em outra thread e não é coberto.

**Busca de chaves pelo LID:** antes da primeira mensagem para um aparelho, a biblioteca pede as chaves dele ao
WhatsApp (`<iq xmlns="encrypt" type="get"><key><user jid=…/>`). Desde cerca de 19:00 UTC de 07/12/2026 o WhatsApp
recusa esse pedido com 400 "bad-request" para alguns contatos quando os aparelhos vão pelo número
(`…@s.whatsapp.net`), e um aparelho recusado derruba o envio inteiro. O Baileys 7 e o WhatsApp Web pedem pelo LID.
`helpers/KeyFetchAddressing` usa o LID do contato resolvido pela biblioteca para o envio individual e o LID da
própria conta para os outros aparelhos dela. Cada chamada de `sendMessage` tem seu próprio contexto assíncrono.
O número do aparelho é preservado e os grupos não usam a conversão da conta. Quando a resposta já traz o LID
da conta, o adaptador o mantém. Na `libzapitu-rf` alpha.26, `convertlidDevice` compara um identificador sem domínio
com um endereço completo e pode atribuir a chave de um aparelho da conta ao contato. Os testes simulam o envio e
a resposta com aparelhos de mesmo número em contas distintas. Uma recusa fica no log com o formato do pedido
(`pn:0, lid:3`), sem números de telefone. Vale a mesma limitação do multithread do item anterior.

**Recuperação:** as migrações de avanço não removem dados existentes. As migrações têm `down`, mas a reversão pode
perder dados (o `down` da `20261021130000` apaga os motivos cadastrados). Desligar `slaMinutes`, `walletAutoAssign` e
`closeReasonRequired` devolve o comportamento original
sem migração reversa. Antes de voltar a uma versão sem o status `paused`, retomar ou finalizar os atendimentos
pausados: o Ticketz original não mostra esse status em nenhuma aba.

Para voltar à aplicação sem etiquetas por setor, manter `Tags.queueIds` no banco preserva as restrições cadastradas
para uma futura atualização; a versão anterior ignora esse campo. O `down` da migração `20261027130000` remove só a
coluna, sem apagar etiquetas ou associações, mas perde a configuração de setores. Não é necessário executá-lo para
recuar a aplicação.

## Segurança da conta, IPs permitidos e auditoria (RF-016)

- As migrações `20261027120000` e `20261027120100` criam `AuditLogs` e acrescentam `twoFactorEnabled`,
  `twoFactorSecret`, `twoFactorPendingSecret` e `twoFactorRecoveryCodes` a `Users`. Contas existentes começam sem
  2FA. O segredo TOTP fica no banco privado; o escopo padrão e `User.toJSON` o excluem das consultas e respostas,
  inclusive associações. Serviços de autenticação/segurança carregam os campos privados explicitamente. Os códigos
  de recuperação são armazenados como hashes bcrypt e apresentados ao usuário apenas ao ativar ou regenerar.
- `helpers/Totp` implementa TOTP com HMAC-SHA1, período de 30 segundos, seis dígitos e tolerância de um período.
  O cadastro começa com `POST /security/2fa/setup` (`secret`, URI `otpauth`); `POST /security/2fa/enable` confirma o
  código e retorna oito códigos de recuperação. `POST /security/2fa/recovery-codes` exige um novo TOTP e invalida os
  códigos anteriores. `POST /security/2fa/disable` exige senha e TOTP ou recuperação; `GET /security/me` expõe só
  status, quantidade restante de códigos e IP reconhecido. Segredo/URI e códigos em claro ficam somente na memória
  da página; a opção de baixar os códigos gera o arquivo apenas por ação do usuário.
- `AuthUserService` mantém o login normal para contas sem 2FA. Com 2FA, senha válida retorna
  `{ twoFactorRequired: true, challenge }`, sem sessão. `POST /auth/2fa` recebe `{ challenge, code }` e somente a
  confirmação válida emite token/cookie. O desafio é HS256, tem propósito/chave próprios, identificador aleatório,
  `tokenVersion` e validade de cinco minutos; não serve como access token. Redis faz a reserva atômica de desafios
  e períodos TOTP consumidos e controla cinco tentativas por janela fixa de dez minutos, contada da primeira tentativa
  (`429`, `Retry-After: 600` como espera máxima conservadora). A recuperação
  usa atualização condicional no banco para impedir consumo concorrente duplicado.
- Ativar, desativar e redefinir 2FA incrementa `tokenVersion`; operações condicionais impedem reativar uma configuração
  invalidada por reset concorrente. A sessão normal atual recebe novo refresh cookie ao ativar/desativar; sessões
  impersonadas limpam o cookie e exigem novo login. Outras renovações e desafios antigos ficam inválidos.
  O access token anterior continua sujeito ao TTL existente de quinze minutos.
  `DELETE /users/:userId/2fa` é administrativo, confere empresa e privilégio de superusuário, e não permite reset da
  própria conta. `ListUsersService` expõe `twoFactorEnabled` e `super` para indicação e disponibilidade da ação.
- `AuthorizeSecurityActorService` reconsulta o cadastro pela identidade e empresa da sessão antes das operações de
  segurança. Empresa, perfil ou privilégio de superusuário divergentes do token são recusados; operações administrativas
  exigem o perfil atual de administrador. Allowlist, auditoria e reset usam o ator revalidado, sem ampliar a autenticação
  global. `CredentialTelemetry` também classifica autenticação, segurança, auditoria e reset de 2FA como sensíveis;
  o handler remove corpos, mensagens de parser/ORM e parâmetros antes de logs/Sentry, preservando códigos e status
  públicos e `Retry-After: 600` na limitação de tentativas de 2FA.
- `helpers/IpAllowlist` valida IPv4/IPv6 e CIDR; aceita uma entrada por linha, separadores vírgula/ponto e vírgula e
  comentários `#`. `GET/PUT /security/ip-allowlist` são administrativos. A gravação exige entradas válidas, até 100,
  lista não vazia quando ativa e inclusão do IP do administrador (superusuário é a exceção de recuperação).
  `IpAllowlistService` persiste `ipAllowlist` e `ipAllowlistEnabled` em uma transação, serializando edições da empresa;
  consulta ambas juntas para aplicar a restrição no login, 2FA e refresh. A rota genérica de settings recusa essas chaves.
- `TRUST_PROXY` vem desligado por padrão. Antes de ativar IPs permitidos atrás de um proxy, configurar explicitamente
  os proxies conhecidos (por exemplo `loopback` quando o proxy está no mesmo host, ou os CIDRs da rede do proxy),
  garantindo que acesso direto e cabeçalhos `X-Forwarded-For` não possam forjar o IP. A tela mostra o IP usado pelo
  servidor para essa conferência. `TWO_FACTOR_ISSUER` personaliza o nome do autenticador (padrão `SuperChat`).
- Impersonação: `authRoutes` mantém a autenticação e remove o alias incorreto de `isAdmin`; `SessionController`
  usa autorização específica de entrada/retorno, sem alterar globalmente `isAuth` ou `isSuper`. A entrada vincula
  bearer e `jrt` normais, confere ator atual, empresa, perfil, privilégio e versão do cookie antes de buscar o alvo.
  `CreateTokens` e `DecodeRefreshToken` transportam `originalUserId/originalCompanyId/originalTokenVersion` nos pares
  derivados. O retorno exige par impersonado do mesmo alvo e metadados de origem iguais, revalidando alvo e origem;
  restaura o cadastro completo atual da origem, com resposta compatível com a ação Sair do frontend.
- `RefreshTokenService` revalida alvo/empresa/versão e origem/empresa/super/versão das sessões impersonadas antes
  de criar outro par e preserva os metadados. A checagem de IP da identidade de destino antecede a emissão e conserva
  `ERR_IP_NOT_ALLOWED` com 403, fora da conversão de erros de sessão. Renovação normal e tratamento herdado de
  horários das sessões impersonadas permanecem preservados. O cookie normal atual da origem comprova sessão
  completa; desafios 2FA não permitem impersonação e não se pedem credenciais do alvo.
- `SecurityController` verifica a marca assinada do bearer antes de ativar/desativar 2FA; após a alteração, limpa
  `jrt` para sessões derivadas em vez de emitir cookie normal. O incremento de versão invalida a renovação anterior.
  Sessões normais mantêm a rotação existente. Cookies já convertidos em normais na versão anterior não podem ser
  distinguidos retroativamente; não há revogação em massa nesta correção.
- Após o gate `isAuth`, contexto derivado inválido no retorno recebe 401 e limpa `jrt`; par normal recebe 400 com
  `ERR_NOT_IMPERSONATING`. Derivados legados sem versão da origem exigem reautenticação. Sem migração SQL: a
  proteção abrange entrada, retorno e refresh, mantendo o TTL de até quinze minutos dos access tokens já emitidos.
  Os ingressos HTTP gerais, socket e mídia não ganham revogação imediata neste recorte. Ver
  [especificação](specs/autorizacao-impersonacao.md).
- `RecordAuditService` registra as famílias `auth.`, `security.`, `user.` e `setting.` com empresa, usuário, entidade,
  data, IP e user-agent limitado a 512 caracteres. Falha de gravação é registrada no log sem interromper a ação.
  `GET /audit-logs` é administrativo e filtra a empresa autenticada, período (`from`, `to`), usuário e ação/família;
  páginas de 50 registros, ordem por data/id decrescentes. Filtros inválidos são recusados. Não existem rotas de
  alteração da trilha. Alterações de usuário/configuração guardam metadados, sem senha, valor de configuração,
  códigos ou tokens; o trace HTTP registra método/caminho, sem body, query ou cabeçalhos de autenticação.
- Frontend: `/account-security` no menu do perfil e paleta; `/ip-allowlist` e `/audit-logs` no menu administrativo e
  paleta; Usuários mostra 2FA e o reset com confirmação. `Login/TwoFactorForm` mantém o desafio só em estado local,
  limpa a senha, oferece autenticador/recuperação, mostra expiração e ignora respostas de uma tentativa cancelada.
  Falhas de senha/código nos formulários autenticados preservam a sessão para correção dos dados.

**Verificação prevista:** testes dos helpers e serviços de segurança, concorrência/replay, expiração e limites;
API com PostgreSQL/Redis reais para autenticação, cookies, autorização, IPs, filtros e privacidade da auditoria;
percurso de tela com contas fictícias para ativar, recuperar, desativar, redefinir e consultar registros. Nunca incluir
segredo, QR ou códigos de recuperação em logs ou prints de evidência. Os resultados executados ficam no PR.
Para impersonação, incluir rotas/JWTs/cookies reais, pares misturados, atores e versões revogados, metadados legados,
negação sem emissão indevida e o ciclo autorizado de entrada, renovação e retorno com duas empresas fictícias.

**Recuperação:** manter as colunas e a tabela ao recuar a aplicação preserva os dados. Os `down` removem configuração
2FA e trilha de auditoria e não são necessários para recuar o código; não usá-los como procedimento padrão. Uma versão
anterior sem 2FA/allowlist deixa de aplicar essas proteções e requer decisão operacional humana antes de ser publicada.

## Credenciais e isolamento do contexto (RF-020)

- `CompanyCredentials` guarda uma credencial por `(companyId, key)`, em envelope autenticado AES-256-GCM. O contexto
  autenticado da cifra inclui empresa e identificador da credencial, impedindo reutilizar um envelope de outro escopo.
  `CREDENTIALS_MASTER_KEY` contém 32 bytes aleatórios em base64, exclusivamente no ambiente do backend; não é derivada
  do JWT nem guardada no banco/Redis. `CREDENTIALS_PREVIOUS_MASTER_KEY` serve somente para rotação controlada.
  A migração `20261027150000` cria a tabela e a restrição única, sem mover o legado; seu `down` recusa a destruição.
- O catálogo inicial é `openAiKey`, `acessoriasApiToken`, `sciPartnerToken` e `sciClientToken`. A existência do catálogo
  não habilita integração. As rotas `/credentials` são administrativas e usam a empresa da sessão. GET devolve somente
  estado; PUT substitui o valor; DELETE remove; POST `/credentials/migrate` move o legado e recifra na rotação. A chave
  mestra não tem rota de consulta nem é recebida no body dessas operações.
- `withCredentialAdmin` revalida o ator e o perfil atuais na empresa da sessão antes de qualquer operação do cofre.
  Bloqueia Company antes de User e mantém os locks até o commit; escrita e status usam a mesma transação, sem
  transações aninhadas. Ator removido, transferido ou rebaixado é recusado mesmo com Bearer antigo válido. Chamadas
  internas de resolução/transcrição mantêm o contrato backend-only; não há redesenho de JWT global.
- A migração de esquema cria a tabela sem ler/mover valores herdados. A migração de dados é explícita e transacional,
  restrita à empresa autenticada. Sem chave mestra válida, recusar gravação/migração; não descartar dados por falha de
  decifragem ou conflito. Após migração bem-sucedida, a cópia legível em `Settings` é removida. A transcrição pode usar
  o legado privado enquanto pendente; o estado informa essa pendência, sem devolver o valor.
- Leituras genéricas de settings mascaram as chaves do catálogo, e a escrita dessas chaves exige a rota específica.
  Serialização da empresa/autenticação também exclui segredos conhecidos dos módulos herdados. Isso não converte
  tokens locais, pagamentos, certificados ou sessões WhatsApp em armazenamento cifrado; esses módulos mantêm seus
  caminhos administrativos existentes. Auditoria registra ação, chave e identificadores, nunca valor/envelope.
- Erros das rotas de credenciais, inclusive JSON inválido antes do controller, passam por handler seguro antes do
  Sentry/logger genérico: somente código/status, sem corpo, SQL ou mensagem original. A telemetria também exclui essas
  rotas, inclusive variações de maiúsculas aceitas pelo Express. O monitor do pool guarda apenas a operação SQL conhecida,
  sem texto de consulta/parâmetros, que poderiam conter segredo mesmo com o logging do ORM desligado.
- `CompanyCredentialSettings` substitui o campo de chave de IA que antes era preenchido e salvo ao desfocar: estado
  público, campo de senha vazio, salvar/substituir explícito, remoção confirmada e migração. O valor digitado permanece
  só na memória do formulário, sem localStorage/sessionStorage. Falha preserva o rascunho, sem exibir detalhes secretos.
- Autorização contextual valida a empresa e o cliente do atendimento antes das notas e do histórico. Perfil admin
  não atravessa empresa; atendente precisa de um setor permitido, e lista vazia não elimina o filtro. ID/UUID, par
  nota/cliente/atendimento, cursor e mensagens referenciadas passam pelas mesmas restrições. A agenda de contatos
  continua geral dentro da empresa. O filtro de privacidade do histórico anterior e o contexto do ticket atual
  transferido são preservados.
- `SocketServices/TicketContextSocketService` mantém as salas candidatas existentes, revalida os destinatários por
  empresa/cliente/setor e filtra mensagens referenciadas antes dos eventos contextuais. Atribuição e sala antiga não
  concedem acesso. Transferência revoga salas do atendimento antes dos eventos; editar perfil/filas atualiza as
  assinaturas do usuário. A entrada na conversa consulta permissões atuais, sem depender do usuário em cache do socket.

**Verificação prevista:** regressões dos serviços e da serialização, testes de cifra/troca de escopo/falha de chave,
substituição/remoção/migração, duas empresas fictícias em PostgreSQL com usuários e clientes distintos e API real de
login/refresh/configurações/contexto, além de sockets reais e revogação após transferência/perda de setor. Interface com
carregamento, erro, salvar explícito, migração e remoção confirmada.
Nenhuma chamada ao WhatsApp/fornecedores, segredo real ou captura de tela com credenciais. Resultados executados no PR.

**Configuração e recuperação:** ver `DEPLOY.md`, seção 9. Guardar backup da chave mestra separadamente do banco;
perdê-la impede decifrar as credenciais. Não executar `down` para recuar a aplicação: manter a tabela preserva os
envelopes. Código anterior ao P0 não lê esse armazenamento e volta a expor configurações herdadas; o retorno exige
decisão operacional e recadastro seguro, sem restaurar automaticamente os valores em texto comum.

## Assistente com revisão humana — P1 simulado (RF-021)

- `AI_ASSISTANT_MODE` só permite `mock`; ausente, `disabled` ou valor desconhecido mantém a geração desligada.
  `aiAssistantEnabled` é uma configuração administrativa por empresa, desligada por padrão. São duas condições
  independentes; a chave de transcrição herdada e seu provedor não são lidos nem alterados por este assistente.
- `GET /tickets/:ticketId/assistant/status` e `POST /tickets/:ticketId/assistant` usam autenticação e a autorização
  contextual do P0. O POST aceita somente `{kind: "summary" | "reply"}`; empresa, contato e texto vêm do servidor.
  Conferir acesso antes de consultar o contexto e novamente antes de devolver a geração.
- O contexto seleciona até 30 mensagens de texto elegíveis do ticket atual, limitado a 12.000 caracteres. Não passa
  objetos completos do Sequelize, segredos, URLs de mídia, anexos, notas ou outros atendimentos. Referências incluem
  apenas ID e trecho das mensagens selecionadas. A saída informa `simulated`, `requiresReview`, limites e avisos.
- O provedor mock é determinístico e local: resumo extrativo e sugestão neutra para revisão. Conteúdo não confiável
  é apenas citado; o resumo mostra até seis mensagens recentes da janela, sem ser uma avaliação de um modelo real.
  Não é executado como instrução e não tem ferramentas. O contrato/validador recusa saída malformada ou referência
  fora do contexto. Revalidação impede devolver referência editada/excluída ou acesso perdido durante a geração.
- Sem persistência de prompt/resultado, fila, cache compartilhado ou conexão externa. Auditoria guarda somente
  tipo, provedor, identificadores e metadados. Erros de assistant, inclusive JSON inválido/extras, usam tratamento
  seguro anterior ao logger/Sentry; corpos com texto indevido não entram na telemetria.
- O diálogo do assistente usa texto simples, mostra a simulação, referências e contexto parcial, e permite editar a
  sugestão. Cancelamento/timeout e identidade da solicitação invalidam respostas atrasadas. Anexar ao composer é uma
  ação humana separada, que preserva texto atual e não chama envio; o rascunho aceito segue a persistência local herdada.
  O campo de revisão fica bloqueado enquanto a autorização do aceite está pendente, evitando inserir uma versão
  anterior à última edição. O hook de rascunho vincula estado/chave ao ticket e ignora setters de conversas antigas.
  O pai `Ticket` monta o editor somente após carregar ID/UUID coerentes com a rota; cancela e ignora fetches antigos.
  Composer, assistente e hook também recusam IDs inválidos, impedindo solicitação ou rascunho com proprietário ausente.

**Verificação prevista:** testes de montagem/validação do contexto, provedor simulado, autorização/revalidação e
privacidade sem chamadas de rede; API com duas empresas e mensagens fictícias e snapshots de leitura/SLA/estado;
interface com revisão/edição/anexo explícito, cancelamento, erro, timeout, troca de conversa, resposta atrasada e
rascunhos preservados, em claro/escuro e desktop/celular. Resultados executados ficam no PR.

**Operação e recuperação:** guia `DEPLOY.md`, seção 10. Sem migração de esquema ou chave de modelo; desligar a
configuração da empresa e/ou o modo do backend desativa o percurso. Nenhum dado de atendimento precisa ser revertido.
Provedor real, bases internas aprovadas, políticas de dados e avaliação de modelo/custo continuam para outro recorte.

## Consultas Acessórias — P2 simulado (RF-022)

- `ACESSORIAS_MODE=mock` e `acessoriasEnabled=enabled` na empresa são condições independentes; ambos começam desligados.
  O mock é local, sem HTTP/SDK/MCP, credencial, fila, cache compartilhado ou dependência nova. Os DTOs são internos e
  fictícios, sem promessa de compatibilidade com a API do fornecedor. P1/IA não recebe os dados desse painel.
- As rotas `/tickets/:ticketId/acessorias` reutilizam autenticação/compliance e autorização contextual P0. `status`
  informa disponibilidade/capacidade administrativa; `clients` lista só vínculos do contato; `catalog` é administrativo.
  POST `links` recebe somente `{externalClientId}`; DELETE `links/:externalClientId` remove apenas o vínculo local.
  A empresa/contato/provedor vêm do servidor. Consulta usa `clients/:externalClientId?page=N`, com página de cinco itens.
- O vínculo persistido é único por empresa/contato/provedor/ID externo, e permite múltiplos clientes por contato.
  `ContactExternalClientLinks` é criada pela migração `20261027160000-create-contact-external-client-links`, com
  chaves estrangeiras e unicidade composta; alterações locais são serializadas por contato em transação. A guarda
  contextual e a leitura da flag usam essa mesma conexão dentro do CRUD, evitando espera por conexões retidas por
  transações que aguardam o contato.
  IDs externos iguais em empresas diferentes não compartilham estado. Duplicar/remover é idempotente; remoção local
  administrativa independe de modo/credencial de fornecedor. Verificar autorização atual antes da alteração.
- Consultas validam entrada, saída, fonte/horários e paginação, e conferem novamente acesso/configuração e versão do
  vínculo após aguardar o provedor. Remover/recriar o mesmo ID não preserva a autorização antiga. O adaptador mock possui
  casos explícitos de vazio, desatualizado, erro funcional HTTP 200, autorização recusada, limite e timeout.
- Evento `company-<id>-acessorias-links`, na sala da própria empresa, contém somente `{contactId}` e invalida o painel
  desse contato. Não transporta documento/ID externo/pendências. É uma notificação de invalidação, não cache de dados;
  desconexão de eventos não substitui a revalidação de toda consulta no servidor.
- Interface responsiva mantém seleção explícita e resultados somente em memória. Cancelamento/timeout/identidade da
  solicitação e mudanças de seleção/ticket/vínculo impedem respostas antigas. Origem, consulta, atualização da fonte e
  `stale` são exibidos; erro limpa resultado anterior. Vínculo local tem confirmação e não modifica cadastro externo.
- Auditoria contém somente ação/identificadores/metadados. Erros de provedor/ORM são normalizados; corpos inválidos de
  rotas do painel e de sua flag passam pelo handler seguro antes de logger/Sentry. Não registrar cadastros ou pendências.

**Verificação prevista:** regras e serviços com mocks, autorização/saída/paginação/falhas/revalidação de vínculos;
API com duas empresas fictícias, IDs externos repetidos, vínculos múltiplos e snapshots de negócio; UI em claro/escuro,
desktop/celular com vínculo, seleção, consulta, paginação, vazio/erro/stale, cancelamento e troca de contexto. Sem rede
do fornecedor, leitura de chaves, envio de mensagens ou dados reais. Evidências executadas ficam no PR.

**Configuração e recuperação:** `DEPLOY.md`, seção 11. Desligar modo/flag interrompe consulta sem apagar mapeamentos.
Manter a tabela ao recuar preserva vínculos; não executar uma reversão que destrua o cadastro local como rotina.
Contrato/licença, acesso ao fornecedor real, sincronização, documentos e uso pela IA continuam fora deste recorte.

## Arquivos da conversa — RF-023

- [Recorte](specs/anexos-visualizadores.md) sobre o P2: reutiliza armazenamento e mensagens existentes, sem migração.
  GET `/tickets/:ticketId/attachments` pagina o histórico RF-017 autorizado por cursor de criação/id/ticket de origem.
  O cursor não autoriza acesso. GET `/:sourceTicketId/:messageId` devolve metadados mínimos, sem body/dataJson/caminho
  físico. Filtros são no servidor; busca por nome opera explicitamente nos itens carregados no cliente.
- HEAD/GET `/:sourceTicketId/:messageId/content` usa Bearer e autenticação/compliance/P0 atuais. Lookup inclui a PK
  composta da mensagem e o contexto aberto. Arquivo precisa ser local, regular e ter caminho real contido em public;
  prefixo de mídia de outra empresa é negado. Não faz proxy/fetch de URL externa. Revalida após filesystem antes dos
  headers; exclusão, troca de arquivo ou perda de acesso durante a operação impedem resposta no contexto antigo.
- Assinaturas/MIME permitem PDF/JPEG/PNG/GIF/WebP/MP4/WebM, até 25 MiB. Conteúdo usa HEAD, Range simples 206/416,
  nome seguro em Content-Disposition, `private, no-store` e `nosniff`. Outros tipos têm ação explícita pelo legado,
  sem interpretação HTML/iframe e sem fallback automático após falha de autorização. Erros têm códigos constantes;
  corpos, URLs, nomes e caminhos físicos não entram no diagnóstico da nova API.
- Frontend compartilha o visualizador entre mensagem e área de arquivos. Usa o cliente api autenticado para Blob,
  uma prévia por vez, tamanho limitado, AbortController/identidade/timeout e Object URL revogada no encerramento.
  Contexto inclui ticket/contato/setor/responsável/status e sessão; durante carga/UUID divergente não abre arquivo antigo.
- PDF usa o pdfjs-dist existente em canvas, uma página por vez, orçamento de pixels e controles próprios. Não renderiza
  scripts, XFA, formulários ou links/annotations; `isEvalSupported: false` é aplicado na carga conforme a
  [orientação oficial de segurança](https://github.com/mozilla/pdf.js/security/advisories/GHSA-wgrm-67xf-hhpq).
  Imagem permite zoom/rotação; vídeo usa controles nativos sem autoplay. Compatibilidade de codec é do navegador.
- **Compatibilidade/limite:** arquivos dos atendimentos em `/public/*` continuam públicos, inclusive os links grandes
  entregues ao destinatário. A API autorizada do painel não privatiza esses bytes. A entrega pública passa pelo backend;
  o alias nginx foi removido para proteger os anexos do chat interno, que seguem armazenamento privado e migração do
  RF-010. Não confundir os dois contratos nem apagar arquivos desconhecidos dos demais módulos.

**Verificação prevista:** regras/classificação/cursor/Range e serviços com duas empresas, IDs compostos repetidos,
histórico e troca de acesso; filesystem local com arquivo ausente, assinatura divergente, limite e escape/symlink;
API real HEAD/GET/206/416 e download por hash; UI com PDF de duas páginas, imagem/vídeo fictícios, teclado/foco,
erros, cancelamento/resposta tardia e rascunho preservado em claro/escuro e desktop/celular. Provar regressões antes/depois.
Runners usam somente fixtures rastreadas e não enviam mensagens. Resultados executados ficam no PR.

**Recuperação:** voltar o código preserva todos os arquivos e registros; não há DDL nem migração/remoção de mídia.
Configuração e limites estão em DEPLOY, seção 12. Nenhuma mudança de credencial, IA ou fornecedor faz parte do percurso.

### Envio de vários anexos no atendimento

O campo de mensagem do atendimento (`components/MessageInputCustom`) envia os arquivos escolhidos por
`helpers/mediaUpload.js`: um `POST /messages/:ticketId` por arquivo, em sequência e na ordem escolhida. A imagem é
reduzida (`compressorjs`, qualidade 0,7) logo antes do seu pedido; se a redução falhar, vai o arquivo original. A
primeira falha interrompe a lista, e o arquivo que falhou e os seguintes continuam selecionados. O código herdado
montava um único pedido e o enviava depois de 2 segundos fixos, sem esperar a redução das imagens, que é assíncrona:
o que não estivesse pronto ficava de fora, e o servidor respondia sucesso a um pedido sem arquivos.

Um pedido por arquivo também mantém cada envio dentro dos limites do proxy (65 MB e 120 s por pedido, em
`deploy/arm07/nginx.conf`) e dá o resultado de cada arquivo em separado.

No servidor, `MessageController.store` usa `helpers/UploadsInOrder.ts`. Os arquivos de um pedido (telas antigas ainda
abertas e clientes da API mandam vários) saem um por vez, na ordem; antes saíam juntos por `Promise.all`, o que não
garantia a ordem de chegada e punha na pasta temporária, ao mesmo tempo, a cópia cifrada de todos (128 MB de `/tmp` na
publicação). A cópia gravada pelo Multer é removida depois da vez de cada arquivo, inclusive em falha. Pedido multipart
sem arquivo e sem texto responde `ERR_NO_MEDIA_RECEIVED` (400) antes de tocar no atendimento.

**Verificação:** `mediaUpload.test.js` e `MessageInputCustom/mediaSend.test.js` (redução mais lenta que 2 s, ordem,
falha no meio, segundo clique, troca de atendimento durante o envio, colar vários); `UploadsInOrder.spec.ts` e
`MessageControllerAuthorization.spec.ts` (ordem, um por vez, limpeza, pedido vazio). O envio real pelo WhatsApp não é
exercitado pelos testes; fica para a homologação, com número de teste.

### Publicações SCI simuladas — RF-024

O P3 de `docs/specs/p3-sci-consultas.md` segue autorização P0 e usa exclusivamente provedor local com contrato
interno de metadados. `SCI_MODE=mock` e flag administrativa `sciEnabled=enabled` são condições independentes, ambas
inicialmente desligadas; modo desconhecido e duplicatas divergentes falham fechados. A ARM04 mantém SCI desativada,
e seu wrapper recusa mock/modo ausente nesse perfil operacional. Não existe adaptador de rede, leitura de tokens,
SDK/MCP, fila, download, sincronização, marcação de leitura ou consulta pela IA neste percurso.

As rotas `/tickets/:ticketId/sci` usam sessão/compliance e o usuário atual do banco. Serviços conferem empresa,
contato, setor, perfil e versão do vínculo antes/depois de awaits; a finalização das leituras e o CRUD local
serializam o contato e compartilham a transação com a autorização. A espera do provedor fica fora do bloqueio. `ContactExternalClientLinks` existente guarda provider fixo `sci`, preservando unicidade
empresa/contato/provedor/ID e todo vínculo Acessórias. Não há DDL ou migração nova. Remover vínculo SCI conhecido
continua permitido à administração autorizada pela API off, sem consultar catálogo; o painel de consulta fica oculto.

O frontend oferece seleção explícita, confirmação administrativa e paginação de metadados fictícios, com origem,
consulta/atualização e estado stale. Valida contratos, cancela/ignora respostas tardias e descarta resultados após
revogação/troca de contexto. Nenhum resultado vai a storage; auditoria/eventos e erros não contêm publicações/cadastro.
Regras de telemetria cobrem SCI inclusive em paths codificados ou JSON inválido, antes do Sentry/handler genérico.

A validação prevista cobre disabled/mock, duplicatas de flag, duas empresas/provedores com IDs repetidos,
revogação entre awaits e CRUD idempotente; paginação/vazio/stale/falhas e UI em claro/escuro e desktop/celular.
Fixtures são rastreadas em projeto descartável sem saída; snapshots de negócio, rascunho e credenciais devem coincidir.
Resultados executados e limitações ficam no PR. Recuar o código preserva a tabela e seus vínculos, sem undo destrutivo.

### Consultas integradas com revisão humana — P4 simulado (RF-025)

O contrato está em [specs/p4-consultas-integradas.md](specs/p4-consultas-integradas.md). O serviço integrado tem
rotas/flag próprios e reutiliza a consulta textual elegível de P1 e os serviços de detalhe autorizados de P2/P3.
Não altera os contratos públicos desses percursos. `INTEGRATED_ASSISTANT_MODE=mock`,
`integratedAssistantEnabled=enabled` e P1 habilitado são condições cumulativas; cada fonte mantém sua habilitação.

O backend aceita apenas tipo e seleções explícitas de vínculos/páginas. Limita contexto a 30 mensagens e 12.000 caracteres
e fontes a uma página de 5 itens cada. Regras puras validam entradas/saídas e compõem texto determinístico a partir de
mensagens/metadados autorizados. Falhas operacionais são envelopes parciais por fonte; perda de acesso, versão de
vínculo, contexto ou flag invalida todo o agregado. Não há ferramenta escolhida por mensagem ou modelo.

Antes/depois dos awaits, o serviço confere ator atual, empresa, contato, ticket, perfil/setores, contexto de mensagens,
flags e versões dos vínculos selecionados. A verificação final usa uma transação e Contact FOR UPDATE compartilhado
com o CRUD; chamadas de mocks ficam fora do lock. A consulta P1 compartilhada aceita a conexão da verificação final.
O snapshot também inclui responsável e status do ticket, conferidos contra o núcleo do ticket autorizado; trocar
responsável na mesma fila ou fechar/pausar invalida a versão anterior, preservando a autorização P0 de consultas novas.
`contextVersion` é SHA256 do estado local estável e seleção, sem texto legível. Não é autorização: POST/review
recarrega permissões/snapshot locais independentemente e compara a versão antes do aceite humano, sem chamar fonte.
Não inclui horários voláteis do mock nem promete atualizar um fornecedor real. Não cria sessão/cache de resultados.

O componente integrado no composer mantém seleções e sugestão editada apenas em memória, aborta/descarta resultados
antigos e reage a eventos de contexto/flags/vínculos. Antes do callback síncrono de anexar, revalida a versão local;
o callback existente ainda confere ticket e bloqueios de mídia/gravação/edição. Texto aceito entra no rascunho normal,
sem envio. Traduções seguem os quatro idiomas e cores seguem tokens do tema. Settings da flag nova verifica admin atual.

Rotas, erros e configuração são classificados como sensíveis antes de telemetria, inclusive caminhos codificados e
JSON inválido. Auditoria guarda apenas ação, identificadores e metadados mínimos. Sem resultado, texto, documento,
credencial ou hash de contexto em logs/jobs. Sem DDL/dependência nova; recuar o código preserva mensagens/vínculos.
A validação usa projeto local novo sem saída, duas empresas/clientes, provedores com IDs iguais, mudanças durante
awaits e antes do review, paginação/falhas/stale, rascunho e snapshots, além dos dois temas e desktop/celular.
Resultados executados ficam no PR. A ARM04 mantém o modo integrado desativado e usa bancos próprios por ambiente.

### Ambientes na ARM04

Na ARM04 (`144.24.36.23`), a base de build ARM64 em `deploy/arm07/` define dois perfis: `development`, domínio
`superchatdev.komunick.com` e projeto Compose `superchatdev`; `production`, domínio
`superchat.komunick.com` e projeto `superchat`. Usa imagens Linux ARM64 identificadas por revisão,
construídas de uma exportação Git. Não usa o diretório de trabalho que contém mídias
e configurações de desenvolvimento. Migração e bootstrap são operações explícitas;
o runtime não executa seeds. O bootstrap exige base sem dados de negócio e
administrador forte. As traduções globais precisam corresponder exatamente ao
conjunto instalado pelas migrações; valores extras, alterados ou ausentes são recusados.

A migração `20261028170000` qualifica `public.unaccent` no wrapper existente de
busca, mantendo assinatura, volatilidade e resultados. Corrige a recriação do
índice de Tags em restaurações que usam search_path vazio; não remove índices nem
reescreve registros. O down mantém a correção compatível. A validação cobre busca
com/sem acentos e backup/restauração integral em banco fictício separado.

Cada instalação tem banco/Redis/volumes, administrador e segredos próprios. As redes
Docker não se sobrepõem: desenvolvimento usa `172.29.249.0/28` (edge) e
`172.29.250.0/28` (interna), produção usa `172.29.251.0/28` e `172.29.252.0/28`.
O backend comum fica numa rede interna sem saída externa; o frontend de cada perfil
alcança sua rede e publica uma porta em loopback (5481 em desenvolvimento,
5480 em produção). O Traefik encaminha cada domínio ao frontend do perfil correspondente.
A cadeia de proxies aceita apenas os endereços previstos para o perfil e
sobrescreve o encaminhamento recebido do cliente. O frontend publica configuração
por lista explícita, mantendo os segredos no backend/banco. Domínio e gateway do
nginx são fixados no build da variante frontend, com labels de perfil/domínio;
o preflight recusa misturá-la com outro ambiente. O pacote da revisão contém ambas
as variantes homologadas; promover a aplicação preserva seus hashes e não copia
banco, mídias, master ou sessão de desenvolvimento para produção. A sessão local
não é migrada e IA/Acessórias permanecem desligados.

O [guia de publicação](DEPLOY.md#13-superchat-na-arm04) registra a operação na ARM04.
A estratégia de validação cobre ARM nativo, bootstrap/recusa/reinício, ausência de
segredos públicos, isolamento de saída e API/Socket/anexos pelo ingresso HTTPS em
ambiente fictício separado, além da coexistência dos perfis e recusa de autenticação
cruzada entre bases. O desenho original da ARM07 fica em `docs/specs/deploy-arm07-superchat.md`.

## Canal oficial da Meta e robô externo — RF-036 e RF-037

Comportamento, contrato e critérios em `docs/specs/api-oficial-meta-e-robo-externo.md`, aceitos em 03/12/2026. O
robô externo vem primeiro; o canal oficial, depois.

- **Canal oficial (implementado em 03/12/2026):** o plano anterior era um `channel` novo (`whatsapp_oficial`) e
  pontos de envio escolhendo pelo canal. Na implementação o desenho mudou **(decidido pelo agente)**, para mexer menos
  no código do Ticketz:
  - `Whatsapps.channel` continua `whatsapp` e a coluna nova `Whatsapps.official` marca o tipo. Tudo o que testa
    `channel === "whatsapp"` (menu, triagem, robô, horário, SLA) vale para o canal oficial sem mudança.
  - A conta fica em `WhatsappOfficialAccounts` (uma por canal: Phone number ID único, WABA ID, número e nome que a
    Meta devolve, token cifrado). O token usa o `CredentialCipher` com o nome `whatsappOfficial:<id do canal>`
    (`ScopedCredentialKey`), nunca colunas abertas como `tokenMeta`. Migrações
    `20261204120000-create-whatsapp-official-accounts` e `20261204120100-add-translation-for-official-list-label`.
  - `services/WhatsappOfficialServices/OfficialSession.ts` cria uma "sessão" com os métodos do socket do Baileys que o
    código usa (`sendMessage`, `readMessages`, `onWhatsApp`, `cacheMessage` e afins). `sendMessage` traduz o conteúdo do
    Baileys para a Graph API, sobe a mídia antes e devolve a mensagem no formato que `verifyMessage` grava.
    `registerSession` (em `libs/wbot.ts`) põe essa sessão na lista do `getWbot`, então `GetTicketWbot`,
    `SendWhatsAppMessage`, `SendWhatsAppMedia`, menu e robô funcionam sem caminho próprio. O que a API não faz
    (editar, apagar, grupos, privacidade) é recusado com código de erro.
  - `StartWhatsAppSession` desvia para `startOfficialSession` (`OfficialChannel.ts`): sem QR code e sem socket; o canal
    fica `CONNECTED` com conta e token que abre e `DISCONNECTED` sem eles. `WhatsAppSessionController` recusa QR code,
    desconectar, atualizar, resetar e importar sessão com `ERR_WHATSAPP_OFFICIAL_NO_SESSION`.
  - `downloadMedia` (no listener) baixa pela sessão oficial quando ela existe (`downloadOfficialMedia`), depois da
    regra de tamanho de hoje.
- **Webhook:** `routes/whatsappOfficialRoutes.ts`, fora de `isAuth`; `app.ts` monta `express.raw` só nesse caminho,
  antes do `express.json`, para conferir o `X-Hub-Signature-256` no corpo cru. Se a ordem quebrar, o corpo chega como
  objeto e a assinatura falha (401), nunca aceita. O controlador responde 200 e põe o lote na fila Bull
  `WhatsappOfficialEvents` (`OfficialEvents.ts`, criada no primeiro uso). O processamento acha o canal pelo
  `phone_number_id`, deduplica pelo `wamid` (que vira `Messages.id`, mais trava no Redis), converte a mensagem para o
  formato do Baileys (`officialToWAMessage`) e chama o `handleMessage` de hoje. Status de entrega viram `ack` e
  `error` da mensagem, com o mesmo aviso por socket do Baileys.
- **Graph API:** `GraphClient.ts`, com axios, tempo limite e sem seguir redirecionamento (o download de mídia segue só
  em HTTPS e para no limite de tamanho). O `fetch` do Node ignora o proxy de saída; o axios usa o mesmo agente do
  WhatsApp (`getWhatsAppHttpAgent`), e um endereço de proxy inválido falha em vez de sair direto. O erro leva o motivo
  da Meta e nunca o token. Versão em `META_GRAPH_VERSION` (só formato `vNN.N`; padrão `v26.0`).
- **Inscrição do app:** `saveOfficialAccount` confere o número e chama `subscribeOfficialApp` antes de gravar.
- **Ordem dos status:** `officialAckApplies` decide se o status vale: o ack só sobe, e -1 (falha) é definitivo.
- **Janela de 24 horas:** regra pura em `helpers/WhatsappOfficialRules.ts`; `OfficialWindow.ts` busca a última
  mensagem do cliente nos atendimentos dele no mesmo canal. A sessão confere antes de cada envio;
  `SendWhatsAppMessage` e `SendWhatsAppMedia` deixam passar os erros `ERR_WHATSAPP_OFFICIAL_*` em vez de trocar por
  `ERR_SENDING_WAPP_MSG`. A tela consulta `GET /tickets/:id/official-window` (`hooks/useOfficialWindow`) só em
  atendimento de canal oficial, porque `ShowTicketService` e `ShowTicketFromUUIDService` passam a trazer
  `whatsapp.official`.
- **Regras puras do canal oficial:** `helpers/WhatsappOfficialRules.ts` (assinatura, verificação do webhook, leitura do
  webhook, conversão para o formato do Baileys, ack, ordem dos status, janela, conteúdo de saída, corpo da Graph API,
  botões e lista do robô, validação da conta, erro da Meta, número mascarado no log).
- **Tela:** tipo da conexão ao criar e `components/OfficialChannelSettings` na `WhatsAppModal`; selo "API oficial" e
  ações próprias em Conexões; `components/OfficialWindowNotice` e campo fechado em `MessageInputCustom`.
- **Robô externo (implementado em 03/12/2026):**
  - Tabela `ExternalBots` (uma linha por canal: endereço, hash SHA-256 da chave e chave cifrada) e coluna
    `externalBot` em `Tickets` ("com o robô") e em `Messages` ("enviada pelo robô"), na migração
    `20261203120000-create-external-bots`. A chave usa o `CredentialCipher` com o nome `externalBot:<id do canal>`
    (`ScopedCredentialKey`), que entra no AAD: a chave cifrada de um canal não abre em outro.
  - Regras puras em `helpers/ExternalBotRules.ts`: quando o robô assume, tipo e opção da mensagem recebida, validação
    das chamadas do robô, texto numerado, chave, assinatura, montagem do evento, espera entre tentativas, quem tira o
    robô do atendimento e endereço permitido.
  - `services/ExternalBotServices/`: `HandleExternalBotMessage` (chamado no `wbotMessageListener` antes do menu de
    setores), `ExternalBotEvents` (fila Bull `ExternalBotEvents`, 3 tentativas com espera de 5 s e 30 s, volta ao menu
    quando a última falha), `ExternalBotActions` (mensagens, encaminhar, encerrar) e `ExternalBotSettingsService`.
    O menu de setores entra na fila por `setExternalBotFallback`, registrado pelo listener, para não haver import
    circular.
  - `UpdateTicketService` desliga a marca e avisa o robô quando alguém aceita, transfere ou fecha um atendimento que
    estava com ele. As ações do próprio robô desligam a marca antes, então ele não recebe aviso do que ele mesmo fez.
  - Horário: no `wbotMessageListener`, o bloco do horário da empresa roda antes de `HandleExternalBotMessage` e não põe
    na triagem geral o atendimento que está com o robô. No modo por setor, `forwardFromExternalBot` consulta o horário
    do setor de destino (`externalBotForwardOutOfHours`), manda a mensagem de fora do horário dele e chama
    `rememberOutOfHoursMessage`, para a próxima mensagem do cliente não repetir o aviso. Testes em
    `ExternalBotHours.spec.ts` e `ExternalBotForwardHours.spec.ts`.
  - Rotas em `routes/externalBotRoutes.ts`: `/api/robo/*` com `middleware/externalBotAuth` e erros em `{"erro"}`;
    `/whatsapp/:id/external-bot` para o administrador (`isAuth` + `isAdmin`).
  - Tela: `components/ExternalBotSettings` dentro da `WhatsAppModal`; marcas na lista de atendimentos e nas mensagens.
  - Perfil do robô por empresa (RF-044, proposta): coluna `Companies.robotProfile` (JSONB, migração
    `20261218120000-add-robot-profile-to-companies`), guardada com chaves em inglês (`niche`, `displayName`,
    `assistantName`, `hours`, `address`, `site`, `phone`, `notes`). `helpers/RobotProfileRules.ts` confere o catálogo e
    os limites (`normalizeRobotProfile`, usado ao criar e editar a empresa) e traduz para o bloco `empresa.robo` do
    evento (`robotProfileForEvent`); um perfil gravado que não passa mais nas regras vai como `null`. `notifyExternalBot`
    lê a empresa a cada evento. Só as rotas `POST`/`PUT /companies` (super administrador) gravam o perfil; o cadastro
    público descarta o campo. Tela: seção no `CompanyForm` de `components/CompaniesManager`, com
    `helpers/robotProfile.js` (catálogo e limites repetidos do backend).
- **Testes:** helpers com Jest e exemplos de webhook da documentação pública da Meta; serviços com `fetch` falso
  (`WhatsappOfficialSession.spec.ts`, `WhatsappOfficialWebhook.spec.ts`, `WhatsappOfficialSettings.spec.ts`,
  `ExternalBotOfficialChannel.spec.ts`). Nenhum teste chama a Meta nem um robô real. Ponta a ponta só na homologação,
  com o número de teste da Meta.

## Busca dentro da conversa — RF-041

- `GET /messages/:ticketId/search?searchParam=&offset=` (`SearchMessagesService`): páginas de 50, da mais recente para a
  mais antiga, com total e trecho (`helpers/ConversationSearch`). Compara com `strpos` sobre o texto sem acento e em
  minúsculas, então `%` e `_` são texto comum. O termo não vai para o log.
- `ConversationHistoryScope` guarda a regra do histórico visível (RF-017 e RF-027), usada pela lista e pela busca: as duas
  não podem divergir.
- `GET /messages/:ticketId` aceita `aroundId`/`aroundTicketId` (janela em volta de uma mensagem) e
  `afterId`/`afterTicketId` (página seguinte), e devolve `newerCursor` enquanto houver mensagem mais nova. O par leva o
  atendimento porque o ID da mensagem pode se repetir entre atendimentos.
- Sem migração nem índice novo: a busca lê só as mensagens do cliente. No Postgres 16 local, com dados fictícios, levou
  cerca de 15 ms com 600 mensagens e 0,6 s com 50 mil.

## Corretor de palavras — RF-043

- `hunspell-asm` (MIT, Hunspell em WebAssembly) com `dictionary-pt` (VERO, LGPL-3.0 ou MPL-2.0), num Web Worker
  (`services/spellchecker`). Não há endpoint: nada do texto sai do navegador.
- O dicionário (cerca de 5,5 MB sem compressão) e a biblioteca (cerca de 0,8 MB) só são baixados na primeira palavra
  selecionada; em `/static`, o navegador os guarda por um ano. Se o download falhar, a próxima palavra tenta de novo.
- O worker aponta para os arquivos do pacote por caminho, porque ele só exporta um carregador para Node.
- `helpers/spelling.js` guarda as regras: que palavra conferir, as palavras da equipe e a ordem das sugestões.
- O Jest não lê `import.meta`: `createWorker` é trocado pelo de `__mocks__` (`moduleNameMapper`).

## 5. Decisões e pendências

**Escolhas que precisam de explicação:**
- Marca de espera em coluna do ticket em vez de calcular por consulta a cada listagem: o payload do ticket já vai para
  a lista por REST e socket, então o selo fica certo em tempo real sem consultas extras; a consulta só acontece no
  painel.
- Mensagem da empresa só conta como resposta com o atendimento `open`: não há como diferenciar, no registro da
  mensagem, o que veio do chatbot ou de uma pessoa.
- Carteira atribui como `pending` com `userId`, o mesmo estado que o Ticketz já usa ao reabrir atendimento mantendo o
  atendente; assim o chatbot é pulado sem mexer no `wbotMessageListener`.
- Textos em arquivo próprio e regras em helpers para reduzir conflitos ao trazer versões novas do Ticketz.
- Pausa como status novo em vez de uma marca à parte: a lista, o socket e as abas do Ticketz já se organizam por
  status, então a aba "Pausados" sai sem consulta nova; o custo é lembrar o `paused` nas buscas de atendimento ativo
  (`ACTIVE_TICKET_STATUSES`).
- Motivo no `TicketTraking` e não no `Tickets`: o atendimento pode reabrir e fechar de novo, e cada ciclo guarda o seu
  motivo.
- Anexo enviado uma vez e só referenciado pelos agendamentos, para não copiar o arquivo para cada contato.
- Tema por tokens mesclados sobre o tema do upstream (e não por um tema novo), para os componentes do Ticketz que leem
  `theme.palette.*` continuarem funcionando sem mudança.

**Dúvidas ou riscos:** os do PRD, seção 5. Além deles: o `npm ci` da imagem `node:24` atual não roda scripts de
instalação de alguns pacotes (aviso "install-scripts" do npm 11), o que pode afetar o `ffmpeg` do backend em imagens
geradas daqui; conferir no build de homologação.
