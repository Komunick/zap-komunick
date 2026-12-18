# Robô de atendimento configurável por empresa (nicho)

## Pedido

Em 18/12/2026 o responsável pediu: "o chatbot deve ser personalizável dentro do próprio sistema do SuperChat para se
adaptar a diferentes propostas de empresas diferentes. Na aba Empresa, crie opções para poder definir qual o nicho que
o bot irá atender, ou crie diversas opções de nichos de empresas para especificar diretamente no sistema e eu possa
escolher como o bot irá se comportar. Analise essas duas opções, verifique qual a mais viável e implemente."

A escolha entre as duas opções foi delegada ao agente. A análise e a decisão estão abaixo. Esta especificação é
**proposta** até o responsável aceitar.

Base: `dev` em `2265be68`. Robô externo: RF-037 e `docs/specs/api-oficial-meta-e-robo-externo.md`, parte B. O lado do
bot fica no repositório Komunick/chatbot-whatsapp, em `docs/specs/robo-por-nicho.md`, e segue o contrato daqui.

## As duas opções

**Opção 1: o administrador define o nicho em texto livre.** A empresa escreve do que o robô trata, o que fica fora,
as regras e as perguntas frequentes.

- A favor: serve para qualquer negócio, sem trabalho de desenvolvimento.
- Contra: a regra mais importante do robô, responder só do tema e recusar o resto com a mensagem padrão, passa a
  depender do texto que cada empresa escreve. Não dá para testar cada configuração. O motor sem IA precisa de
  palavras-chave do tema, que ninguém escreveria. São muitos campos novos na tela.

**Opção 2: um catálogo de nichos prontos.** A empresa escolhe o nicho numa lista. Cada nicho é um perfil revisado no
bot, com tema, exemplos fora do tema, regras, mensagens e palavras-chave.

- A favor: um campo de escolha; comportamento testado e igual para todas as empresas do mesmo nicho; encaixa no
  desenho atual do bot, que já tem um perfil por nicho (advocacia e contabilidade).
- Contra: um nicho novo pede um perfil novo no bot.

**Decisão: opção 2, com os dados da empresa.** O nicho vem do catálogo. O que muda de uma empresa para outra vem do
cadastro da empresa: nome exibido, nome do assistente, horário, endereço, site, telefone e um campo livre de
informações. O campo livre traz o melhor da opção 1 sem tocar no tema: ele entra nas informações da empresa que a IA
pode usar, e o tema continua o do nicho. Os setores para onde o robô encaminha são as filas do próprio canal no
SuperChat, que o evento já manda.

## Catálogo

| id | Nome na tela |
| --- | --- |
| `advocacia` | Advocacia |
| `contabilidade` | Contabilidade |
| `saude` | Clínicas e saúde |
| `alimentacao` | Restaurantes e alimentação |
| `transporte` | Transporte e logística |
| `geral` | Atendimento geral |

Advocacia e contabilidade são os perfis que o bot já tem. Os outros quatro são novos e são **proposta** de conteúdo,
para revisão do responsável. "Atendimento geral" só trata de informações da própria empresa e encaminha o resto ao
setor.

O SuperChat guarda a lista de ids para validar e mostrar na tela. Um nicho novo entra nos dois repositórios.

## Comportamento no SuperChat

Em **Configurações → Empresas**, o formulário da empresa ganha a seção **Robô de atendimento**:

| Campo | Regra |
| --- | --- |
| Nicho | Um id do catálogo, ou "Não usar" (vazio) |
| Nome exibido | Opcional, até 80 caracteres. Vazio: o nome da empresa |
| Nome do assistente | Opcional, até 40 caracteres |
| Horário de atendimento | Opcional, até 200 caracteres, texto livre ("segunda a sexta, das 8h às 18h") |
| Endereço | Opcional, até 200 caracteres |
| Site | Opcional, até 200 caracteres |
| Telefone | Opcional, até 40 caracteres |
| Informações para o robô | Opcional, até 1.500 caracteres, várias linhas |

- A tela de Empresas é do super administrador, como hoje. O administrador de cada empresa não vê nem muda a seção.
- Com "Não usar", o robô segue o perfil configurado no próprio bot, como hoje.
- Nicho fora do catálogo ou texto acima do limite: a gravação é recusada com `ERR_ROBOT_PROFILE_INVALID` e nada muda.
- Espaços nas pontas são removidos; campo vazio é gravado como ausente.

Os dados ficam numa coluna nova `Companies.robotProfile` (JSONB, pode ser nula).

## Contrato: o que muda no evento

Todo evento mandado ao robô (`mensagem`, `atendimento_assumido`, `atendimento_encerrado`) ganha o bloco `empresa`:

```json
"empresa": {
  "id": 1,
  "nome": "Escritório Exemplo",
  "robo": {
    "nicho": "advocacia",
    "nomeExibido": "Exemplo Advogados",
    "assistente": "Ana",
    "horario": "segunda a sexta, das 8h às 18h",
    "endereco": "Rua Exemplo, 100, Salvador",
    "site": "https://exemplo.com.br",
    "telefone": "(71) 3000-0000",
    "informacoes": "Atendemos online em todo o Brasil. A primeira consulta é gratuita."
  }
}
```

- `robo` é `null` quando a empresa não escolheu nicho. Os campos opcionais vazios não vão no corpo.
- O bloco é só acrescentado: um robô que não o conhece continua funcionando.
- `setores` continua igual: as filas do canal, que são os destinos do encaminhamento.

## Comportamento no bot (resumo)

Detalhes na especificação do bot. Com `empresa.robo`:

- o bot usa o perfil do nicho e troca nome, assistente, horário, endereço, site e telefone pelos da empresa;
- as informações para o robô entram nas informações da empresa usadas pela IA;
- os setores do menu e do encaminhamento são as filas do evento;
- nicho desconhecido: o bot usa `geral` e registra no log;
- nenhum texto com PREENCHER chega ao cliente;
- a conversa de cada empresa e nicho fica separada; trocar o nicho recomeça a conversa.

Sem `empresa.robo`, nada muda.

## Critérios observáveis

1. O super administrador vê a seção Robô de atendimento ao criar ou editar uma empresa, com os 6 nichos e "Não usar".
2. Os valores gravados voltam ao reabrir a empresa.
3. Nicho fora do catálogo, ou campo acima do limite, é recusado com `ERR_ROBOT_PROFILE_INVALID` e nada é gravado.
4. Os eventos ao robô dos canais da empresa levam `empresa.id`, `empresa.nome` e `empresa.robo` com os campos
   preenchidos; empresa sem nicho leva `empresa.robo: null`.
5. Quem não é super administrador não muda o `robotProfile`.
6. No bot: com `robo.nicho`, a saudação usa o nome exibido, o menu lista as filas do evento e o encaminhamento usa o id
   da fila.
7. No bot: fora do tema, a resposta é a recusa padrão do nicho escolhido.
8. No bot: evento sem `empresa.robo` tem o mesmo comportamento de hoje.

## Fora desta mudança

- O administrador da empresa editar a seção (hoje só o super administrador).
- Mais de um nicho por empresa, ou nicho por canal.
- Perguntas frequentes estruturadas por empresa (o campo de informações cobre o essencial).
- Escolher o provedor de IA pela tela.

## Pendências

- Aceite desta especificação.
- Revisão do conteúdo dos nichos novos (saúde, alimentação, transporte e geral).

## Situação

**18/12/2026, lado do SuperChat implementado na branch `claude/kom-537-robo-por-nicho` (proposta, aguarda aceite):**
coluna, regra, evento e tela, com testes. Critérios 1 a 5 cobertos por testes de unidade e do formulário; não foram
conferidos ponta a ponta numa instalação. Escolhas do agente, sem mudar o contrato acima:

- **Campo inválido recusa tudo:** nicho fora do catálogo ou texto acima do limite devolve `ERR_ROBOT_PROFILE_INVALID`
  (400) e nada é gravado. A tela já corta cada campo no limite, então isso só acontece por chamada direta à API.
- **Perfil antigo inválido vira `null`:** se um nicho sair do catálogo, as empresas que o usavam passam a mandar
  `robo: null` e o robô volta ao próprio perfil, em vez de receber um nicho que ele não conhece.
- **Cadastro público:** a rota de cadastro (`/companies/cadastro`) descarta o campo, porque não é do super administrador.
- **Sem nicho, os textos somem:** escolher "Não usar" grava `null` e apaga os textos preenchidos antes.
- **Quebras de linha** das informações vão como `\n`.
