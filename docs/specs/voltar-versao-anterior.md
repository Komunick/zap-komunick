# Voltar para a versão anterior com um comando

## Objetivo e mudança aprovada

Se uma atualização quebrar o SuperChat, quem opera volta para a versão anterior na hora, sem esperar conserto nem
construção de imagem. Pedido de Jailson em 29/12/2026 (KOM-645), válido também para as próximas atualizações.

Antes, o servidor guardava as versões antigas, mas não havia comando para voltar. A limpeza deixava só as 3 imagens mais
novas, quase sempre da homologação, e podia apagar a versão anterior da produção. Na homologação, o poller publicaria de
novo a versão recusada.

## Comportamento

`zapk.sh rollback production|development [revisão]`, em `deploy/vm/`:

1. Sem revisão informada, o destino é a versão que estava no ar antes da última publicação. Se a última publicação não
   terminou, é a última que funcionou.
2. Usa a imagem guardada, sem construir. Só constrói se a imagem já tiver sido apagada.
3. Não roda migração e não restaura banco. O que entrou depois da atualização continua.
4. A configuração em uso acompanha a versão anterior. A que ela usava antes fica em `.env.antes` e `.env-backend.antes`.
5. Só termina com sucesso quando `/deployment.json` do domínio mostra a versão anterior. Se ela não subir, religa a que
   estava no ar.
6. Para, sem alterar nada, quando uma migração posterior remove ou muda tabela, coluna, restrição ou índice. A pessoa
   decide com `--mesmo-assim`.
7. Depois da volta não fica versão anterior registrada. Repetir o comando lista as versões guardadas e pede uma revisão.
8. Na homologação, o poller fica parado até chegar commit novo na `dev`.
9. A volta da produção tem trava própria e não espera uma construção da homologação. Duas mudanças na produção ao mesmo
   tempo não acontecem.
10. O poller consulta a `dev` a cada minuto e segura a trava por instantes. `deploy-dev`, `promote` e a volta da
    homologação esperam até 10 segundos. Se a trava continuar ocupada, há uma publicação em andamento, e o comando para
    sem alterar nada.

`zapk.sh versoes` lista o que está no ar e para onde dá para voltar. `deploy-dev` e `promote` registram a versão que
estava no ar, e a limpeza de imagens preserva a atual e a anterior de cada ambiente.

## Limites

- A volta reinicia o backend, então há uma parada curta. Manter duas versões ligadas ao mesmo tempo não é opção: elas
  disputariam a mesma sessão de WhatsApp.
- O aviso de migração procura operações que removem ou mudam a estrutura. Uma mudança só nos dados não é detectada.
- A volta não é automática. Em produção, reverter exige decisão de uma pessoa (`docs/DELIVERY-WORKFLOW.md`, seção 4).
- A ferramenta é instalada no servidor por quem o opera. Publicar o SuperChat não a atualiza.

## Critérios de aceite

Cada comportamento acima tem teste em `deploy/vm/zapk.test.cjs`, que roda o script real com Docker, rede e domínio
simulados. No servidor, a volta da homologação foi ensaiada em 29/12/2026: levou 20 segundos, foi conferida em
`/deployment.json`, e o poller não republicou a versão recusada. Falta conferir, depois de uma volta, uma mensagem
recebida e uma enviada.
