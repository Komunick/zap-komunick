# Canal pela API oficial da Meta e robô externo

## Pedido e limite da mudança

Em 03/12/2026 o responsável pediu: "prepare o ambiente para integração com a API oficial da Meta e integração com o
SuperChat". O pedido veio do projeto dos bots de advocacia e contabilidade
(`Komunick/Chatbots/chatbot-whatsapp`, ainda sem repositório no GitHub). Entre três desenhos, o responsável escolheu
**"SuperChat na frente"**:

- o SuperChat recebe as mensagens da Meta;
- enquanto a conversa está com o robô, o SuperChat repassa as mensagens a ele;
- ao encaminhar, o robô põe a conversa no setor e sai.

O desenho é decisão confirmada. Em 03/12/2026 o responsável também confirmou todas as propostas deste documento
("confirmo todos"), disse que o app da Meta já está pronto, deixou os modelos para depois e pediu **foco total no
robô**: a parte B vem primeiro, sobre os canais que já existem, e o canal oficial (parte A) vem em seguida.

Base examinada: `5c46cd29` (`dev`, igual à produção em 01/12/2026).

**O que existe hoje (observação do sistema, não requisito):**
- WhatsApp só pelo Baileys (`libzapitu-rf`), com QR code.
- Os campos `facebookUserToken`, `tokenMeta` e `channel` = `facebook`/`instagram` em `Whatsapps` vieram do Ticketz, mas
  não existe nenhum receptor de webhook da Meta.
- A API externa é só `POST /api/messages/send` (token da conexão) e apenas envia: um robô de fora não recebe mensagens
  nem pode mudar o setor de um atendimento.
- O robô interno é o menu de setores (`WhatsappQueueMenu`; `verifyQueue` e `handleChartbot` em `wbotMessageListener.ts`)
  com a triagem geral (RF-033).
- O PRD já registra que o Ticketz PRO tem canais oficiais. Ele é fechado: nada dele (nem do bundle do zap.komunick.com)
  entra aqui. A implementação é própria, a partir da documentação pública da Meta.

**Fora desta mudança:** cadastro de clientes pela Meta (Embedded Signup, Tech Provider), envio de modelos (templates),
Instagram e Messenger, ligações, migração de números em uso (o da JB Fraga continua no Baileys com o Zappy),
publicação em produção e qualquer mudança nas conexões Baileys existentes.

## Parte A: canal "WhatsApp (API oficial)" (RF-036)

**Cadastro.** Em Conexões, o administrador da empresa cria um canal do tipo "WhatsApp (API oficial)" com:
- **Identificação do número de telefone** (Phone number ID);
- **Identificação da conta do WhatsApp Business** (WABA ID);
- **token de acesso**.

O token é guardado cifrado pelo `CredentialCipher` (RF-020) e nunca volta para a tela; ela mostra só "configurado" e
o botão para trocar. Ao salvar, o servidor consulta o número na Graph API e mostra o número e o nome verificado. Se a
Meta recusar, a tela mostra o motivo. Esse canal não tem QR code nem sessão para reconectar. Setores, horário,
mensagens automáticas e demais opções do canal funcionam como nos canais Baileys.

**Webhook.** Há um endereço só para a instalação inteira: `GET` e `POST /webhooks/whatsapp-oficial` no backend, que
fica publicado como `https://<domínio>/backend/webhooks/whatsapp-oficial`.
- A verificação (`hub.mode=subscribe`) responde o `hub.challenge` apenas quando o token confere com
  `META_WEBHOOK_VERIFY_TOKEN`.
- Todo `POST` exige `X-Hub-Signature-256`, um HMAC-SHA256 do corpo cru com `META_APP_SECRET`, comparado em tempo
  constante. Se faltar assinatura, ou se ela estiver errada, a resposta é 401 e nada é gravado. Sem
  `META_APP_SECRET` configurado, o endereço responde 503: a mensagem nunca é aceita sem verificação.
- O servidor responde 200 logo e processa numa fila (Bull), porque a Meta reenvia o que demora.
- A mensagem é deduplicada pelo `wamid`, que vira o `id` da mensagem no SuperChat, como já acontece com o id do
  Baileys.
- O canal é escolhido pelo `metadata.phone_number_id`. Número desconhecido ou de canal apagado é ignorado, e o log
  registra só o fato, sem o conteúdo nem o telefone completo.

**Entrada.** As mensagens do cliente entram:
- texto;
- resposta de botão ou de lista, que aparece com o título escolhido;
- imagem, áudio, vídeo, documento e figurinha, com a mídia baixada pela Graph API e guardada pelas mesmas regras de
  anexos do RF-023;
- localização e contato;
- reação, junto da mensagem original, como no #58.

Daí em diante o atendimento segue o fluxo de hoje: setores, triagem geral, SLA, carteira e histórico.

**Saída.** O atendente envia:
- texto;
- imagem, áudio (inclusive o gravado no navegador), vídeo e documento, com a mídia enviada para a Meta antes da
  mensagem.

Abrir o atendimento marca as mensagens do cliente como lidas na Meta, como o canal Baileys faz hoje. Os avisos de
status (`sent`, `delivered`, `read`, `failed`) viram os mesmos indicadores de entrega das mensagens (ack). Uma falha
mostra na mensagem o motivo devolvido pela Meta.

**Janela de 24 horas.** Pela API oficial, texto livre só pode ser enviado até 24 horas depois da última mensagem do
cliente. Fora dessa janela:
- o campo de resposta avisa "Passaram 24 horas da última mensagem do cliente. Pela API oficial, agora só dá para
  enviar um modelo aprovado pela Meta.";
- o servidor recusa o envio com `ERR_WHATSAPP_OFFICIAL_WINDOW_CLOSED`;
- agendamentos, envios em lote e mensagens automáticas num canal oficial seguem a mesma regra: fora da janela, falham
  com esse motivo visível, sem tentar de novo.

O envio de modelos fica para uma mudança futura.

## Parte B: robô externo (RF-037)

**Cadastro.** Em Conexões → editar canal → **Robô externo**, o administrador informa o endereço do robô (só `https`;
`http://localhost` só fora de produção) e gera a **chave do robô**. A chave aparece uma única vez e fica guardada
cifrada. A mesma chave assina o que o SuperChat envia ao robô e autentica o que o robô envia ao SuperChat. Gerar de
novo invalida a anterior. O robô externo funciona nos dois tipos de canal. Como a parte B vem primeiro, a primeira
validação é num canal Baileys de teste da homologação (nunca o número da JB Fraga).

**Quando o robô atende.** O robô assume a conversa quando chega mensagem de um cliente num canal com robô
externo e o atendimento:
- não tem setor;
- não tem atendente;
- não é de grupo.

Num canal com uma fila só, o SuperChat põe o atendimento novo direto nessa fila. Com o robô ligado, isso não
acontece: o atendimento novo do cliente começa sem fila, para o robô recebê-lo, e vai para a fila quando o robô
encaminha ou, se o robô não responder, pelo menu de hoje (correção de 18/12/2026, KOM-538).

Nesse caso, o robô entra no lugar do menu de setores e da triagem geral. O atendimento fica aguardando, com a marca
"Com o robô". Só o administrador o vê, como acontece hoje com quem está no menu, e o relógio da triagem geral não
corre.

**Quais atendimentos o robô atende (KOM-539, KOM-622).** Na configuração do robô, o campo tem três opções:
- **Só os novos, sem setor** (padrão): a regra acima.
- **Todos os que aguardam, até alguém aceitar** (KOM-622, pedido de 28/12/2026): o robô recebe toda mensagem de
  cliente em atendimento aguardando, com ou sem setor ou atendente. Quando um atendente aceita, as mensagens seguintes
  ficam com o atendente. Encaminhar para um setor não afasta o robô: enquanto ninguém aceitar, a próxima mensagem do
  cliente volta para ele. Ficam de fora os mesmos casos da opção **Todos**, e a falha do robô é tratada do mesmo
  jeito. O atendimento que um atendente transferiu para o robô continua com ele depois de aceito (KOM-540). Escolher
  esta opção tira do robô os atendimentos que já foram aceitos.
- **Todos, inclusive em atendimento**: o robô recebe toda mensagem de cliente em atendimento aguardando ou em
  atendimento, com ou sem setor ou atendente. Grupos, contatos com o robô desligado e quem está no menu de setores ou
  na triagem geral ficam de fora. O atendimento continua visível para quem já o via. Se o robô não responder, um
  atendimento com setor ou atendente só perde a marca "Com o robô"; o menu de setores fica para quem não tem nem
  setor nem atendente. Voltar para **Só os novos** tira do robô os atendimentos que essa regra não pega.
  Nessa opção, encaminhar para um setor ou um atendente assumir não afasta o robô: a próxima mensagem do cliente volta
  para ele.

**O que o robô faz.**
- Cada mensagem do cliente vai para o robô (contrato abaixo).
- O que o robô responde fica no histórico do atendimento como mensagem enviada, com a marca "Robô", e o atendente vê a
  conversa inteira depois.
- O robô pode mandar opções. No canal oficial, até 3 opções de título curto saem como botões e até 10 como lista. No
  Baileys, ou acima disso, saem como texto numerado. Quando o cliente responde com o número ou o título de uma das
  últimas opções, o robô recebe o `opcaoId` correspondente.
- **Encaminhar:** o robô escolhe um setor ligado ao canal e manda um resumo e, se quiser, uma última mensagem ao
  cliente. O atendimento vai para o setor, aguardando,
  com o resumo como nota interna, e o SLA começa a contar nessa hora. Daí em diante o robô não recebe
  mais nada desse atendimento.
- **Encerrar:** o robô fecha o atendimento sem motivo e sem a mensagem de finalização, porque ele mesmo já se despediu
  **(proposta)**.

**O atendente pode assumir a qualquer hora.** Aceitar ou transferir um atendimento que está com o robô tira o robô da
conversa. O robô recebe o evento `atendimento_assumido` e para de responder.

**O atendente pode passar para o robô (KOM-540).** No atendimento aceito, o botão **Transferir para o robô** faz o robô
responder o cliente, em qualquer opção de **Quais atendimentos o robô atende**.
- O atendimento continua aceito, com o mesmo atendente e o mesmo setor, e ganha a marca "Com o robô".
- Se a última mensagem é um texto do cliente sem resposta, ela vai para o robô na hora. Senão, ele começa na próxima.
- O botão vira **Assumir do robô**. Assumir manda `atendimento_assumido` ao robô. Com a opção **Todos, inclusive em
  atendimento**, a próxima mensagem do cliente volta ao robô mesmo assim.
- Se o robô encaminhar para um setor, o atendimento sai do atendente e fica aguardando nesse setor.
- Só quem está com o atendimento, ou o administrador, vê o botão. Grupos, contatos com o robô desligado e canais sem
  robô não têm.
- Com o expediente por setor, fora do horário do setor o cliente recebe a mensagem de fora do horário, não o robô.
- Se o robô não responder, a marca some e o atendente continua com a conversa. O cliente não recebe o menu.
- Rotas: `GET`, `POST` e `DELETE /tickets/:ticketId/external-bot`.

**Se o robô falhar.** Quando o robô não confirma o recebimento em 10 segundos depois de 3 tentativas (espera
de 5 s e 30 s entre elas), o atendimento volta ao fluxo de hoje: menu de setores ou triagem geral. Assim o cliente
nunca fica sem resposta. O log registra a falha sem o conteúdo da mensagem.

### Aba "Com o robô" na tela de atendimentos (KOM-630)

Pedido do responsável em 28/12/2026: a tela precisa deixar claro quando o cliente está em contato com o robô. No
teste desse dia a equipe não achou as conversas que o robô atendia, que ficavam em "Aguardando" com a etiqueta "Com o
robô", misturadas com quem esperava uma pessoa.

- A tela de atendimentos ganha a aba **Com o robô**, entre "Aguardando" e "Pausados", com a contagem. Ela lista os
  atendimentos aguardando que estão com o robô agora.
- **Aguardando** continua listando todo atendimento que aguarda, inclusive os que estão com o robô, com a marca "Com o
  robô" (KOM-635, abaixo). A primeira versão desta entrega tirava esses atendimentos de "Aguardando".
- Quando o robô pega um atendimento, ele entra em "Com o robô" na hora. Quando o robô encaminha para um setor e deixa
  o atendimento, ele sai da aba do robô. Quando o robô encerra, o atendimento sai das duas.
- Quem vê cada atendimento não muda: valem os setores do usuário e os filtros da tela, como em "Aguardando".
- Na aba do robô o atendente abre a conversa, lê as mensagens do cliente e do robô e pode aceitar. Aceitar tira o
  atendimento do robô, como antes.
- A aba só aparece quando há atendimento com o robô, ou enquanto está selecionada.
- O atendimento aceito que o atendente transferiu para o robô (KOM-540) continua em "Meus", com a etiqueta.
- As ações em lote não valem nessa aba.

**(Decidido pelo agente)** Esconder a aba quando ela está vazia. A outra decisão do agente, tirar de "Aguardando" o
que está com o robô em vez de mostrar nas duas abas, foi desfeita na KOM-635.

No servidor, `GET /tickets` aceita `robot=only` (só os que estão com o robô) e `robot=exclude` (deixa esses de fora).
Outro valor é recusado com `ERR_FILTER_INVALID_ROBOT`. A tela usa só `robot=only`.

### Atendimento com o robô também em "Aguardando" (KOM-635)

Pedido do responsável em 28/12/2026, depois de olhar a aba nova na homologação: o atendente deve acompanhar o que o
robô digita. Ele procurou a conversa em "Aguardando" e não achou.

Dois motivos para mostrar nas duas abas:

- É em "Aguardando" que a equipe procura quem escreveu.
- Com o robô atendendo todos os que aguardam até alguém aceitar (KOM-622), encaminhar para um setor não afasta o
  robô. Na mensagem seguinte do cliente o atendimento voltava a ficar com o robô e saía de "Aguardando", e o setor que
  o recebeu não via quem esperava. Observado na homologação em 28/12/2026.

O que muda:

- "Aguardando" lista também os atendimentos que estão com o robô, com a marca "Com o robô" que a linha já tinha. Eles
  contam no número da aba.
- A aba "Com o robô" continua igual, só com esses atendimentos.
- Quem vê cada atendimento não muda.

**(Decidido pelo agente)** Contar os atendimentos do robô no número de "Aguardando" e manter a aba "Com o robô".

## Contrato entre o SuperChat e o robô

**SuperChat → robô:** `POST <endereço do robô>`, com `Content-Type: application/json` e
`X-SuperChat-Assinatura: sha256=<HMAC-SHA256 do corpo, em hexadecimal, com a chave do robô>`.

```json
{
  "evento": "mensagem",
  "id": "evt_3f1c0c2e-7a51-4d0e-9a54-6a1f0f2b9c11",
  "enviadoEm": "2026-12-03T15:04:05.000Z",
  "conexao": { "id": 9, "canal": "whatsapp_oficial" },
  "atendimento": { "id": 81234 },
  "contato": { "numero": "5571900000000", "nome": "Maria" },
  "empresa": { "id": 4, "nome": "Contábil Exemplo", "robo": { "nicho": "contabilidade", "horario": "8h às 17h" } },
  "setores": [{ "id": 2, "nome": "Fiscal" }, { "id": 7, "nome": "Atendimento geral" }],
  "mensagem": { "id": "wamid.HBgM...", "tipo": "texto", "texto": "Preciso abrir um MEI", "opcaoId": null }
}
```

- `evento` é `mensagem`, `atendimento_assumido` ou `atendimento_encerrado`. Os dois últimos não trazem `mensagem`.
- `mensagem.tipo` é `texto`, `opcao` (com `opcaoId` e o título em `texto`), `audio`, `imagem`, `video`, `documento`,
  `localizacao` ou `outro`. Mídia não é repassada ao robô nesta mudança: ele recebe só o tipo.
- `setores` são os setores ligados ao canal, os únicos para onde o robô pode encaminhar.
- `empresa` (RF-044, acrescentado em 18/12/2026) vai em todos os eventos: `id`, `nome` e `robo`, o perfil escolhido em
  Configurações → Empresas. `robo` é `null` sem nicho; com nicho, traz `nicho` e só os campos preenchidos entre
  `nomeExibido`, `assistente`, `horario`, `endereco`, `site`, `telefone` e `informacoes`. Detalhes em
  `docs/specs/robo-por-nicho.md`.
- O robô confirma com qualquer 2xx em até 10 segundos e responde depois, pela API. Isso dá tempo para a IA pensar.
- O mesmo `id` pode chegar mais de uma vez (nova tentativa); o robô ignora o repetido.

**Robô → SuperChat:** `Authorization: Bearer <chave do robô>`, em `https://<domínio>/backend/api/robo`.

| Método e caminho | Corpo | Efeito |
| --- | --- | --- |
| `POST /atendimentos/:id/mensagens` | `{"texto": "...", "opcoes": [{"id": "...", "titulo": "...", "descricao": "..."}], "rotuloLista": "Ver opções"}` | Envia ao cliente; `opcoes` é opcional |
| `POST /atendimentos/:id/encaminhar` | `{"setorId": 2, "resumo": "...", "mensagem": "..."}` | Envia `mensagem` (opcional) ao cliente e põe o atendimento no setor, com o resumo como nota interna |
| `POST /atendimentos/:id/encerrar` | `{"mensagem": "..."}` | Envia `mensagem` (opcional) e fecha sem motivo e sem a mensagem de finalização do canal |

A `mensagem` de `encaminhar` e `encerrar` existe porque, depois dessas chamadas, o robô não fala mais com o cliente: é
a última fala dele (por exemplo, "Encaminhei seu pedido ao setor Fiscal"). O SuperChat a envia e só então muda o
atendimento. Se o envio falhar, o atendimento muda do mesmo jeito, e a falha fica visível na mensagem.

Respostas de erro, sempre no formato `{"erro": "<código>"}`:

| Status | Quando | Código |
| --- | --- | --- |
| 401 | Chave errada | `ERR_EXTERNAL_BOT_UNAUTHORIZED` |
| 404 | Atendimento de outro canal ou de outra empresa | `ERR_EXTERNAL_BOT_TICKET_NOT_FOUND` |
| 409 | O atendimento não está mais com o robô (assumido, encaminhado ou encerrado) | `ERR_EXTERNAL_BOT_NOT_WITH_ROBOT` |
| 422 | Texto vazio ou longo demais, opções acima de 10, títulos longos demais, setor fora do canal ou resumo vazio | `ERR_EXTERNAL_BOT_INVALID_TEXT`, `ERR_EXTERNAL_BOT_TOO_MANY_OPTIONS`, `ERR_EXTERNAL_BOT_INVALID_OPTION`, `ERR_EXTERNAL_BOT_INVALID_QUEUE`, `ERR_EXTERNAL_BOT_INVALID_SUMMARY` |
| 423 | Fora da janela de 24 horas no canal oficial | `ERR_EXTERNAL_BOT_WINDOW_CLOSED` |
| 503 | O canal está desconectado **(decidido pelo agente)** | `ERR_EXTERNAL_BOT_CHANNEL_OFFLINE` |

Com sucesso, `mensagens` responde 201 com `{"id": "<id da mensagem>"}`; `encaminhar` e `encerrar` respondem 200 com
`{"ok": true}`.

Limites: texto até 4096 caracteres, até 10 opções, `id` da opção até 200, título até 24, descrição até 72,
`rotuloLista` até 20 e resumo até 4000.

## Como o robô externo ficou na implementação

O que segue saiu da implementação da parte B (03/12/2026). Os itens marcados **(decidido pelo agente)** não vieram do
pedido; o responsável aceitou todos no mesmo dia.

- **Cadastro:** a seção "Robô externo" fica na janela da conexão e só aparece depois de a conexão ser salva. A chave
  tem o formato `scr_` seguido de 43 caracteres. O SuperChat guarda o hash SHA-256, que serve para achar o canal de uma
  chamada, e a chave cifrada com `CREDENTIALS_MASTER_KEY`, presa ao id do canal, que serve para assinar os eventos.
  Remover o robô, ou apagar o endereço, devolve ao fluxo de hoje os atendimentos que estavam com ele.
- **Endereço em produção (decidido pelo agente):** além de exigir `https`, o SuperChat recusa endereço da rede interna
  do servidor (localhost, IPs privados, nomes sem domínio), também depois de resolver o DNS no envio. Assim a chave
  de um administrador não vira porta para a rede interna. Um robô na mesma máquina precisa ser chamado pelo endereço
  público dele.
- **Saída para o robô (KOM-624):** com `SUPERCHAT_WHATSAPP_PROXY_URL` definida, o backend não tem rota para a internet
  e não resolve nomes. O evento sai pelo proxy de saída, e a conferência do endereço passa para o proxy: ele só aceita
  o nome que estiver em `SUPERCHAT_WA_PROXY_ROBOT_HOSTS` e conecta no IPv4 público que ele mesmo resolveu. Robô fora
  da lista falha nas três tentativas e o atendimento segue pelo fluxo de quando o robô não responde. Sem a variável do
  proxy, o envio continua direto, com a conferência no backend. A liberação no servidor está em
  `deploy/arm04/README.md`.
- **Quem já está no menu fica no menu (decidido pelo agente):** o robô não assume atendimento que já recebeu o menu
  de setores ou está na triagem geral. Isso vale para os atendimentos que já esperavam quando o robô foi ligado e,
  principalmente, para o caso de falha: o cliente que recebeu o menu responde ao menu, não ao robô de novo.
- **"#" (voltar ao menu):** com o robô, o "#" vai ao robô como texto **(decidido pelo agente)**.
- **Contato com bot desativado** e mensagem de grupo não vão ao robô, como já acontece com o menu.
- **Horário (decidido pelo responsável em 03/12/2026):** o robô não atende fora do horário da empresa.
  - Com o expediente da empresa, a regra de horário roda antes do robô. O cliente recebe a mensagem de fora do
    horário, como hoje, e nada vai ao robô. A conversa que já estava com o robô continua com ele, sem entrar na triagem
    geral, e a primeira mensagem dentro do horário vai de novo ao robô.
  - Quem escreve pela primeira vez fora do horário segue o caminho de hoje. Com a triagem geral ligada, o atendimento
    entra nela e fica com a equipe; sem triagem, a primeira mensagem dentro do horário vai ao robô.
  - A resposta do robô a uma mensagem recebida dentro do horário ainda sai, mesmo que chegue logo depois do fim do
    expediente.
  - Com o expediente por setor não existe horário da empresa, e o robô atende a qualquer hora, como o menu de setores
    nesse modo. Se ele encaminhar para um setor fora do horário, o cliente recebe na hora a mensagem de fora do horário
    desse setor (ou o texto padrão), e o atendimento fica no setor com o status que a empresa escolheu para fora do
    horário, como quando o cliente escolhe o setor no menu.
- **Opções:** as últimas opções que o robô mandou continuam valendo por 24 horas, até ele mandar outras. A resposta
  pelo número aceita "2", "[ 2 ]", "2." e "2️⃣"; pelo título, ignora maiúsculas, acentos e pontuação.
- **Encaminhar (decidido pelo agente):** o setor não manda a saudação nem o submenu dele, porque o robô já se
  despediu. A nota interna aparece como "Nota de transferência", com "Robô" como autor.
- **Última mensagem que falha:** se a última mensagem de `encaminhar` ou `encerrar` não sair, o atendimento muda do
  mesmo jeito e a falha fica só no log, sem mensagem com erro na conversa. No canal oficial, uma mensagem que a Meta
  aceitou e depois não entregou aparece com o erro (veja "Como o canal oficial ficou na implementação").
- **Ordem dos eventos:** o SuperChat entrega até 10 eventos ao mesmo tempo, e uma nova tentativa pode chegar depois de
  um evento mais novo. O robô deve ignorar `id` repetido e, quando a ordem importar, usar `enviadoEm`.
- **SLA:** enquanto o robô atende, o painel de SLA, o filtro "SLA estourado" e os alertas não contam o atendimento; o
  relógio começa no encaminhamento. A triagem geral também não move atendimento que está com o robô.
- **Log:** a falha de entrega registra o atendimento, o canal, o evento, a tentativa e o código HTTP, sem o conteúdo da
  mensagem, a chave ou o endereço.

## Como o canal oficial ficou na implementação

O que segue saiu da implementação da parte A (03/12/2026). Os itens marcados **(decidido pelo agente)** não vieram do
pedido e esperam o aceite do responsável.

- **Tipo de canal (decidido pelo agente):** o canal oficial continua com `channel = "whatsapp"` e ganha a marca
  `official`. Assim, tudo o que hoje vale para "canal WhatsApp" (setores, horário, menu, triagem, robô, SLA, filtros)
  vale para ele sem mudança. O tipo é escolhido ao criar a conexão e não muda depois.
- **Conta da Meta:** fica numa tabela própria (`WhatsappOfficialAccounts`), com o token cifrado pelo `CredentialCipher`
  e preso ao id do canal. A seção "Conta da Meta" aparece na janela da conexão depois de salva, como a do robô. Ao
  salvar, o servidor consulta o número na Graph API com o token e inscreve o app na conta do WhatsApp Business
  (`POST /<WABA ID>/subscribed_apps`); sem a inscrição, a Meta não manda as mensagens dessa conta ao webhook. Se a Meta
  recusar uma das duas chamadas, nada é gravado e a tela mostra o motivo. Salvar de novo repete a inscrição sem
  efeito colateral. Sem token novo, o salvo continua valendo. O mesmo número não entra em duas conexões. A seção mostra
  também o endereço do webhook para copiar.
- **Como o resto do sistema enxerga o canal (decidido pelo agente):** o canal oficial vira uma "sessão" com os mesmos
  métodos que o restante do código já usa no Baileys (enviar, marcar como lida, baixar mídia). Por isso o menu, a
  triagem geral, o robô, as mensagens automáticas e o envio do atendente passam pelo mesmo caminho de hoje, e as
  mudanças em arquivos do Ticketz ficam pequenas. A sessão sobe na partida do servidor e, se faltar, na primeira
  mensagem que a Meta mandar. Sem conta da Meta, ou com um token que não abre (outra `CREDENTIALS_MASTER_KEY`), o canal
  aparece desconectado; "Tentar de novo" lê a conta outra vez.
- **Webhook:** a fila `WhatsappOfficialEvents` tenta 3 vezes, com espera crescente a partir de 5 segundos. A
  deduplicação olha se o `wamid` já virou mensagem e segura o `wamid` por 10 minutos no Redis; se o processamento
  falhar, a trava sai, para a nova tentativa passar.
- **Entrada:** além do que a parte A lista, a resposta de botão ou de lista chega ao robô pelo id da opção tocada, mesmo
  que o texto não bata; um botão de uma mensagem antiga, cujo id não está entre as últimas opções, vale como texto. A
  mídia recebida respeita o limite de download da empresa pelo tamanho que a Meta informa, antes de baixar.
- **Saída:** formato que a Meta não aceita no tipo (GIF como imagem, vídeo QuickTime, por exemplo) sai como documento
  **(decidido pelo agente)**, para o arquivo chegar ao cliente. Responder citando uma mensagem só cita mensagens que
  vieram da Meta.
- **O que a API oficial não faz:** editar, apagar e encaminhar mensagem, grupos, privacidade, Wavoip e foto do contato.
  O servidor recusa com `ERR_WHATSAPP_OFFICIAL_UNSUPPORTED` (ou `ERR_WHATSAPP_OFFICIAL_INVALID_NUMBER` para grupo e id
  `@lid`), e a tela de Conexões não mostra QR code, desconectar, atualizar, privacidade nem Wavoip para esse canal.
- **Status de entrega:** `sent`, `delivered` e `read` viram os ticks 2, 3 e 4, que nunca voltam quando os avisos chegam
  fora de ordem. `failed` marca a mensagem com erro `META-<código>` e o motivo da Meta, que a conversa já mostra, e
  é definitivo: um `sent` ou `delivered` atrasado não apaga o erro.
- **Saída para a Meta:** com `SUPERCHAT_WHATSAPP_PROXY_URL` definida, toda chamada à Graph API e todo download de mídia
  passam pelo proxy. O proxy do deploy libera dois endereços exatos: `graph.facebook.com` e `lookaside.fbsbx.com`. Um
  "HTTP 403" sem motivo da Meta na tela costuma ser o proxy recusando o endereço.
- **Janela de 24 horas:** conta a partir da última mensagem do cliente em qualquer atendimento dele no mesmo canal. O
  servidor confere antes de cada envio, e a recusa da Meta pelo mesmo motivo (código 131047) vira o mesmo erro. Fora
  da janela, o campo de resposta fecha e mostra "Passaram 24 horas da última mensagem do cliente. Pela API oficial, só
  dá para responder quando ele escrever de novo." **(decidido pelo agente:** o texto previsto falava em modelo
  aprovado, que ainda não existe aqui). O campo fecha sozinho quando as 24 horas acabam com o atendimento aberto e
  reabre quando o cliente escreve.
- **Robô na janela:** fora dela, o robô recebe 423 `ERR_EXTERNAL_BOT_WINDOW_CLOSED`.
- **Opções do robô:** até 3 opções sem descrição e com título de até 20 caracteres saem como botões; até 10, com
  título de até 24 e descrição de até 72, saem como lista, com o `rotuloLista` do robô ou "Ver opções" no idioma do
  atendimento. Fora disso, saem como texto numerado. O histórico guarda sempre o texto numerado.
- **Agendamentos e envios em lote:** fora da janela, o agendamento falha uma vez e fica com o status "Erro", sem nova
  tentativa; a campanha registra a falha no log e segue para o próximo contato, como já acontece com qualquer falha
  de envio. O motivo não aparece nessas telas (pendência abaixo).

## Configuração do ambiente

**Servidor (backend):**
- `META_APP_SECRET`: em Configurações do app → Básico → Chave secreta do aplicativo.
- `META_WEBHOOK_VERIFY_TOKEN`: texto aleatório gerado na instalação. O mesmo valor vai no painel da Meta.
- `META_GRAPH_VERSION`: padrão `v26.0`, a mesma do bot.
- `CREDENTIALS_MASTER_KEY`: já existe (RF-020). Sem ela, o canal oficial e o robô externo não salvam credenciais.
- O servidor precisa alcançar `graph.facebook.com` e `lookaside.fbsbx.com` (mídia recebida). Onde o backend só sai pelo
  proxy, a versão do proxy que libera os dois precisa estar instalada antes do teste. O passo está em
  `deploy/arm04/README.md`: publicar a `dev` não troca o proxy.

**Meta, em homologação e com o número de teste:**
1. Criar um app do tipo Empresa com o produto WhatsApp; ele já traz um número de teste.
2. Em WhatsApp → Configuração, cadastrar o webhook com a URL
   `https://superchatdev.komunick.com/backend/webhooks/whatsapp-oficial` e o token de verificação, e assinar o campo
   `messages`.
3. Usar o token temporário (24 horas) só no teste. Para uso contínuo, gerar o token de um usuário do sistema (System
   User) com as permissões `whatsapp_business_messaging` e `whatsapp_business_management`.
4. Cadastrar os celulares de teste como destinatários. Nunca usar o número da JB Fraga.

**Custo (documentação da Meta lida em 15/12/2026):** desde 01/10/2026 a Meta cobra também as respostas dentro das 24
horas: 1.000 por mês grátis em cada número e, depois, US$ 0,0068 por mensagem no Brasil. Sem forma de pagamento
cadastrada, a Meta para de entregar quando a cota grátis acaba.

## Critérios observáveis

1. A Meta valida o webhook da homologação com o token certo; com token errado, a verificação é recusada.
2. Um `POST` sem assinatura, ou com assinatura errada, recebe 401 e não cria contato, atendimento nem mensagem.
3. Uma mensagem de texto do celular de teste abre um atendimento no canal oficial. A mesma mensagem reenviada pela Meta
   não aparece duas vezes.
4. O atendente responde com texto e com cada tipo de mídia. O cliente recebe, e o indicador vai até "lida".
5. Uma imagem, um áudio e um documento enviados pelo cliente abrem na conversa.
6. Depois de 24 horas sem mensagem do cliente, o envio de texto livre é recusado com o aviso da janela.
7. Com robô externo, a primeira mensagem do cliente chega ao robô com assinatura válida, e a resposta do robô chega ao
   cliente e aparece no histórico com a marca "Robô".
8. Opções do robô saem como botões ou lista no canal oficial. Ao tocar numa delas, o robô recebe o `opcaoId`.
9. "Encaminhar" envia a última mensagem do robô e põe o atendimento no setor, com o resumo como nota interna. A
   mensagem seguinte do cliente não vai mais ao robô.
10. Um atendente que aceita a conversa enquanto ela está com o robô tira o robô dela, e o robô recebe
    `atendimento_assumido`.
11. Com o robô fora do ar, o cliente recebe o menu de setores de hoje.
12. Os canais Baileys continuam funcionando como antes, inclusive o menu e a triagem geral (suítes atuais verdes).

## Divisão e verificação

As regras ficam em funções puras em `backend/src/helpers/` com teste: assinatura, leitura do webhook com os exemplos da
documentação da Meta, janela de 24 horas, quando o robô assume, opções em botões, lista ou texto numerado, resposta por
número ou título, e erros do contrato. Serviços e controladores só buscam dados e aplicam o resultado. Nenhum teste
chama a Meta nem um robô real: os testes usam respostas falsas, servidores locais e exemplos gravados. A conferência de
ponta a ponta é na homologação, com o número de teste da Meta e os celulares autorizados pelo responsável.

1. **Robô externo (primeiro, pedido de 03/12/2026):** backend, tela e contrato, valendo para os canais Baileys de
   hoje. Nos canais Baileys as opções saem como texto numerado.
2. **Canal oficial:** cadastro pela API, webhook (verificação, assinatura, fila, deduplicação), entrada e saída de
   texto, status de entrega e janela de 24 horas; com ele, as opções do robô passam a sair como botões ou lista.
3. **Mídia no canal oficial** nos dois sentidos e tela de Conexões do canal oficial.
4. **Bot (`chatbot-whatsapp`):** modo SuperChat, que recebe os eventos, responde e encaminha pela API acima. Ele é
   especificado em `docs/specs/integracao-superchat.md`, no repositório do bot.

## Pendências

- O app da Meta da Komunick já está pronto (responsável, 03/12/2026) e atende todos os clientes. Antes de clientes
  reais, a Meta exige a verificação do negócio e a análise do app; a situação disso não foi conferida aqui.
- Qual número real vai para a API oficial, e quando. Um número que entra na API oficial deixa de funcionar no Baileys.
  A convivência com o aplicativo WhatsApp Business (coexistência) não foi avaliada.
- Onde o robô vai rodar (por exemplo, na ARM06, ao lado do SuperChat) e a liberação de saída da homologação para a Meta.
- Privacidade: o robô externo recebe nome, número e mensagens do cliente, e o bot da Komunick manda as dúvidas para
  uma IA. O Gemini gratuito usa o conteúdo das conversas e serve só para teste; em produção, a IA precisa ser paga, e
  o aviso ao cliente (LGPD) precisa ser definido.
- Envio de modelos (templates) para falar com o cliente depois da janela de 24 horas.
- Motivo da falha visível no agendamento e na campanha. Hoje o agendamento só mostra "Erro" e a campanha registra a
  falha no log; mostrar o motivo pede um campo novo e mudança nessas telas.
- Aceite dos itens **(decidido pelo agente)** de "Como o canal oficial ficou na implementação".
- Cliente que esconde o número (nome de usuário do WhatsApp): a Meta manda só o `from_user_id`, e a mensagem hoje é
  descartada.
- Conferência de ponta a ponta na homologação (critérios 1 a 8 com o número de teste da Meta). Ela depende de instalar
  no servidor o proxy que libera a Meta e de preencher as variáveis `META_*`; nada disso foi feito nesta entrega.
