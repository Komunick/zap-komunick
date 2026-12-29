# Fluxo do robô montado pela empresa (KOM-631)

## Pedido

Em 28/12/2026 o responsável pediu: "dentro do próprio superchat, adicione uma aba de bot, parecido com o greenchat,
para que os usuários possam adicionar o fluxo do superbot, adicionar mensagens, menus e etc."

Base: `dev` em `de1c5dff`. Robô externo: RF-037 e `docs/specs/api-oficial-meta-e-robo-externo.md`, parte B. Dados da
empresa no robô: `docs/specs/robo-por-nicho.md`. O lado do robô fica no repositório Komunick/chatbot-whatsapp, em
`docs/specs/fluxo-modelo.md`, seção "Fluxo montado no SuperChat (KOM-631)".

Esta especificação é **proposta** até o responsável aceitar. O pedido não diz como a tela deve ser por dentro. As
decisões abaixo marcadas como do agente podem mudar.

## O que a empresa monta

A página **Robô** fica no menu de administração, depois de **Motivos de finalização**, e só o administrador da
empresa abre. Nela a empresa monta o conteúdo do atendimento do robô:

- **Menu principal:** até 8 assuntos. Cada assunto tem título, descrição, o setor que recebe os pedidos, o texto do
  menu do assunto e jeitos de perguntar que levam direto a ele.
- **Opções de cada assunto:** até 8, cada uma de um tipo.
  - **Resposta pronta:** o robô responde com o texto (até 3 parágrafos) e pergunta se resolveu. Pode sair em tom
    sóbrio, sem emoji.
  - **Casos:** o robô pergunta qual é o caso do cliente e responde com o texto do caso escolhido. Até 9 casos.
  - **Pedido para a equipe:** o robô anota o pedido, pede até 3 dados (cada um com pergunta, nome e formato) e
    encaminha para o setor do assunto. Dá para escrever como o pedido chega à equipe e um aviso para ela.
- **Antes de encaminhar:** se o robô pede um documento ou número ao cliente (nome e formato) e qual é o setor padrão
  de quem pede a equipe sem escolher assunto.

A saudação, a conferência dos dados, o encaminhamento, o aviso de horário e a despedida continuam fixos do robô. O
robô também acrescenta sozinho "Endereço e horário" e "Falar com a equipe" no menu principal, e "Outro assunto" e
"Voltar ao menu" em cada assunto.

**Decisão do agente:** a tela segue a ficha do fluxo modelo (KOM-550), com blocos fixos e conteúdo por empresa. Ela não
é um construtor livre de caixas e setas como o do GreenChat. O motivo é que os blocos fixos já têm teste no robô e os
limites vêm da lista do WhatsApp. Um construtor livre pediria um motor novo no robô.

**Decisão do agente:** o fluxo é um por empresa e vale para todos os canais dela que têm robô ligado.

## Regras

O servidor confere o fluxo ao salvar (`backend/src/helpers/RobotFlowRules.ts`). Os limites são os mesmos que o robô
confere de novo ao receber, para o SuperChat não aceitar o que o robô recusaria.

| Item | Regra |
|---|---|
| Assuntos | de 1 a 8 |
| Opções de um assunto | de 1 a 8 |
| Casos de uma opção | de 1 a 9 |
| Dados de um pedido | até 3 |
| Título (assunto, opção, caso) | de 2 a 24 caracteres |
| Descrição | até 72 caracteres |
| Texto de resposta, pergunta e caso | até 4096 caracteres; a resposta pronta, até 3 parágrafos |
| Pedido para a equipe | de 3 a 500 caracteres |
| Aviso para a equipe | de 3 a 300 caracteres |
| Nome de um dado e do documento | de 2 a 40 caracteres |
| Jeitos de perguntar | até 20 por item, de 3 a 120 caracteres cada; repetidos saem |
| Formato de um dado | texto, numero, telefone, cpf, cnpj, cpf_cnpj ou email |
| Setor do assunto e setor padrão | o nome de um setor da empresa, com até 24 caracteres |
| Títulos no mesmo menu | não se repetem, sem contar acento, maiúscula e pontuação |
| Texto com `PREENCHER` | recusado |

O tipo da opção define os campos dela. Ao salvar, o servidor descarta os campos dos outros tipos e qualquer chave que
não conhece. O nome interno de cada dado (`guarda`) sai do nome que a empresa escreveu, sem acento nem espaço, e não
repete um nome que o modelo já usa.

Os limites de 20 jeitos de perguntar e de 120 caracteres em cada um são **decisão do agente**. O robô não limita isso.

## Onde fica guardado

Coluna `Companies.robotFlow` (JSONB, vazia por padrão), na migração
`20261228170000-add-robot-flow-to-companies.ts`. As chaves são as do contrato do robô, em português.

## API

- `GET /robot-flow`: devolve `flow` (o fluxo salvo ou `null`), `sectors` (os setores da empresa), `limits`, `formats`
  e `kinds`.
- `PUT /robot-flow` com `{ flow }`: confere e salva. `flow: null` apaga o fluxo.

As duas exigem administrador e valem para a empresa de quem está logado. Fluxo recusado responde 400 com
`error: "ERR_ROBOT_FLOW_INVALID"`, `path` (onde está o problema, como `assuntos.0.opcoes.1.titulo`) e `reason`
(`required`, `too_short`, `too_long`, `too_many`, `invalid`, `repeated`, `unknown_sector` ou `placeholder`). A tela
mostra isso em palavras, como "Assunto 1, Opção 2, Título: falta preencher", e abre o assunto com problema.

## Como chega ao robô

O evento do robô externo passa a levar o fluxo em `empresa.robo.fluxo`, com `identificador`, `setorPadrao` e
`assuntos`. Empresa com fluxo e sem nicho escolhido manda `robo: { nicho: "geral", fluxo }`. Empresa sem fluxo manda
o evento igual ao de antes.

Antes de mandar, o servidor confere o fluxo guardado outra vez, sem olhar os setores. Se o valor guardado não passa
nas regras, o evento vai sem `fluxo` e o robô continua com o que tem.

No robô (KOM-631, critérios 43 a 47 de `docs/specs/fluxo-modelo.md`), o fluxo do SuperChat vale no lugar da ficha em
arquivo da empresa. Fluxo que o robô recusa não derruba o atendimento: ele segue com a ficha em arquivo ou com o
roteiro do nicho. Um robô em revisão anterior ignora o campo.

## Chave da OpenAI do robô (KOM-639)

Em 29/12/2026 o responsável pediu: "me de a opção de colocar uma chave de API da OpenAI para melhorar a inteligencia do
bot".

A página Robô tem um campo para a chave, no bloco "Inteligência do robô". Ele usa o mesmo cofre das outras credenciais
da empresa: só o administrador altera, a chave fica cifrada e o valor salvo não volta para a tela.

- A chave é `robotOpenAiKey`, separada de `openAiKey`, que transcreve áudio. **Decisão do agente:** separar evita que a
  chave da transcrição, que pode ser de outro fornecedor, passe a receber as conversas do robô.
- O robô lê a chave em `GET /api/robo/ia`, com a chave do robô no `Authorization`. A resposta é
  `{"empresaId": 7, "chave": "..."}` ou `"chave": null`, com `Cache-Control: no-store`. A empresa vem da chave do robô,
  nunca do pedido. Sem chave do robô válida, a resposta é 401.
- Quem tem a chave do robô de um canal consegue ler a chave da OpenAI da empresa. Se a chave do robô vazar, gere outra
  no canal e troque a chave na OpenAI.
- Com a chave salva, as mensagens que o cliente manda ao robô vão para a OpenAI. A tela avisa isso.
- O SuperChat não testa a chave ao salvar. Se a OpenAI recusar, o robô atende sem ela.

## Outras IAs e chaves de reserva (KOM-653)

Em 29/12/2026 o responsável pediu: "adicione a opção de chave API de outras IA's, mesmo que sejam gratuitas, o site
deverá reconhecer a chave de API". No mesmo dia, completou: "estarei usando a chave API da Nvidia NiM, adapte-se a ela e
faça um fluxo que troca de agent de IA caso a quantidade de tokens de um agente acabe".

O bloco "Inteligência do robô" passa a ter três campos: a chave principal e duas reservas. Cada um aceita a chave de
qualquer provedor da tabela, e o SuperChat reconhece o provedor pelo formato da chave.

| Provedor | Como a chave começa | Nome enviado ao robô |
| --- | --- | --- |
| Claude (Anthropic) | `sk-ant-` | `claude` |
| DeepSeek | `sk-` e 32 caracteres hexadecimais | `deepseek` |
| OpenAI | `sk-` (as demais, com 20 caracteres ou mais depois do prefixo) | `openai` |
| Groq | `gsk_` | `groq` |
| NVIDIA NIM | `nvapi-` | `nvidia` |
| Google Gemini | `AIza` | `gemini` |

- A regra é a mesma no servidor (`backend/src/helpers/AiKeyProvider.ts`) e na tela
  (`frontend/src/helpers/aiKeyProvider.js`). Enquanto o administrador digita, a tela mostra "Chave reconhecida: ..." ou
  avisa que não reconheceu, e nesse caso não deixa salvar. Quem decide é o servidor, que recusa com
  `ERR_ROBOT_AI_KEY_UNKNOWN` e não guarda nada.
- O reconhecimento olha só o formato. O SuperChat continua sem chamar o provedor ao salvar, então uma chave
  reconhecida ainda pode ser recusada por ele. Nesse caso o robô passa para a chave seguinte.
- No cofre, as chaves são `robotOpenAiKey` (a principal), `robotAiKey2` e `robotAiKey3`. O nome da primeira ficou da
  KOM-639, para a chave já salva continuar no lugar. Sem migração.
- `GET /api/robo/ia` passa a responder
  `{"empresaId": 7, "chave": "...", "provedor": "nvidia", "chaves": [{"chave": "...", "provedor": "nvidia"}, ...]}`.
  `chaves` vem na ordem da página, sem os campos vazios. `chave` e `provedor` repetem a primeira, para um robô em
  revisão anterior, que só lê `chave`.
- O robô usa a primeira chave. Quando o provedor dela fica sem cota ou recusa a chave, ele passa para a seguinte e
  tenta a anterior de novo depois de uma pausa. Essa troca é do robô e está descrita na especificação dele
  (`docs/specs/fluxo-modelo.md` do repositório do robô).
- O servidor guarda a chave do robô sem os espaços das pontas, que costumam vir junto ao colar.
- Quem tem a chave do robô de um canal consegue ler todas as chaves de IA da empresa.
- A tela avisa que, em plano gratuito, o provedor pode usar as mensagens para melhorar os modelos dele.

**Decisões do agente:**

- Entram só os provedores para os quais o robô já tem motor, mais a NVIDIA NIM, pedida pelo responsável. Chave de
  outro serviço (por exemplo, as que começam com `sk-or-`) é recusada, e não tratada como OpenAI.
- Três campos fixos, em vez de uma lista livre: cabem no cofre que já existe, sem tabela nova.
- O provedor não é guardado: é lido da chave a cada consulta do robô. Uma chave salva na KOM-639 que não case com
  nenhum formato continua valendo como OpenAI.

## Critérios observáveis

1. Só o administrador abre a página e chama a API.
2. Empresa sem fluxo vê um rascunho com um assunto e o aviso de que o robô usa o padrão dele até salvar.
3. Salvar guarda o fluxo dentro das regras da tabela acima; fora delas, nada é guardado e a resposta diz onde e por
   quê.
4. O assunto só aponta para um setor que existe na empresa.
5. "Voltar ao padrão do robô" pede confirmação e apaga o fluxo.
6. O evento do robô leva o fluxo salvo em `empresa.robo.fluxo`, com o nicho `geral` quando a empresa não escolheu
   nicho.
7. Empresa sem fluxo, ou com valor guardado fora das regras, manda o evento sem `fluxo`.
8. A página tem os mesmos textos em português, inglês e espanhol.
9. O administrador salva, troca e remove a chave da OpenAI do robô, e o valor salvo não aparece na tela.
10. O robô recebe a chave da própria empresa, e só com a chave do robô.
11. A página tem três campos de chave de IA: principal, reserva 1 e reserva 2.
12. Ao digitar, a tela diz de qual provedor é a chave; chave não reconhecida não pode ser salva.
13. O servidor recusa chave de provedor desconhecido nos três campos e não guarda nada.
14. O robô recebe as chaves salvas na ordem da página, cada uma com o provedor, sem os campos vazios.
15. Chave da NVIDIA NIM (`nvapi-`) é reconhecida como `nvidia`.

## Limites desta entrega

- A tela não simula a conversa. Para ver o resultado é preciso conversar com o robô.
- Setor renomeado ou apagado depois de salvar continua escrito no fluxo. A tela mostra o nome antigo e o servidor
  recusa o próximo salvamento até o setor ser trocado. Até lá o robô recebe o nome antigo.
- O tom sóbrio só é editável na resposta pronta. O de assunto e o de caso são mantidos quando já vêm no fluxo, mas a
  tela não tem o controle.
- Não há histórico de versões do fluxo.
- Mensagens fixas do robô (saudação, encaminhamento, despedida) não são editáveis aqui.
- A página não mostra de qual provedor é a chave já salva, nem qual chave o robô está usando no momento. A troca
  aparece só no log do robô.
- A página não escolhe o modelo de cada provedor. O modelo é configuração do robô.

## Verificação

- Regras: `backend/src/__tests__/helpers/RobotFlowRules.spec.ts`.
- Rascunho e lugar do erro na tela: `frontend/src/helpers/robotFlow.test.js`.
- Página: `frontend/src/pages/RobotFlow/index.test.js`.
- Textos: `frontend/src/translate/robotFlowTexts.test.js`.
- Chaves de IA: `backend/src/__tests__/services/ExternalBotAiKey.spec.ts`,
  `backend/src/__tests__/services/CredentialService.spec.ts` e
  `frontend/src/components/CompanyCredentialSettings/index.test.js`.
- Reconhecimento do provedor: `backend/src/__tests__/helpers/AiKeyProvider.spec.ts` e
  `frontend/src/helpers/aiKeyProvider.test.js`.

O serviço e o controlador (`RobotFlowService`, `RobotFlowController`) não têm teste com banco nesta entrega. A
página não foi aberta num navegador nem conversada com o robô em homologação.
