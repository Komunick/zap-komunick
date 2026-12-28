# Saída para o WhatsApp na ARM04

O backend de produção pode usar um proxy HTTP CONNECT na rede interna. O proxy aceita o IPv4 do
backend e encaminha TCP 443 para os domínios do WhatsApp e para dois endereços exatos da API oficial
da Meta, `graph.facebook.com` e `lookaside.fbsbx.com`. Ele consulta o DNS e conecta somente ao
endereço público validado. O cliente mantém a validação do certificado TLS.

Antes de ativar, confira os endereços do projeto `superchat` e a situação dos canais. O backend
tenta iniciar os canais cadastrados ao subir. Faça backup do banco, dos arquivos e da configuração
Traefik. Instale `whatsapp-connect-proxy.cjs` em
`/opt/zap-komunick/superchat/whatsapp-egress/`, com leitura para o usuário do contêiner e escrita
restrita ao operador. Mescle `whatsapp-egress.yaml` no override de produção
`/opt/zap-komunick/superchat/current/traefik.yaml`. O script de promoção copia esse override
para a próxima release. Confira o Compose resultante antes de promover.

Valide que somente o proxy participa da rede de saída, que o backend, o banco e o Redis continuam
na rede interna e que o proxy não publica portas. Teste um destino permitido e um destino negado.
Na tela Conexões, confirme que o canal apresenta o QR para que o responsável faça o pareamento.

Publicar uma versão nova do SuperChat não atualiza o proxy. Nas VMs preparadas por `deploy/vm/instalar.sh`, cada
publicação copia o arquivo de `/opt/zap-komunick/bin/whatsapp-connect-proxy.cjs`. Troque essa cópia para que a próxima
publicação da homologação use a lista nova. A produção recebe o mesmo arquivo na promoção seguinte.

## Liberar o endereço do robô externo

O envio de eventos ao robô externo (RF-037) também sai por este proxy. O proxy só aceita o robô que estiver na lista
`SUPERCHAT_WA_PROXY_ROBOT_HOSTS`: nomes exatos, separados por vírgula, no máximo 8. Subdomínio, IP, porta diferente de
443 e nome sem domínio são recusados, e uma lista com um item errado impede o proxy de subir. O nome precisa resolver
para um IPv4 público. Com a lista vazia, nenhum robô é alcançado.

Nas VMs preparadas por `deploy/vm/instalar.sh`, a lista é por ambiente:

1. Atualize o operador com a versão que traz a lista: rode `deploy/vm/instalar.sh` de novo, ou copie
   `deploy/arm04/whatsapp-connect-proxy.cjs` e `deploy/vm/override.egress.yaml` para `/opt/zap-komunick/bin/`.
2. No `.env` do ambiente (`/opt/zap-komunick/superchatdev/current/.env` na homologação), acrescente
   `ZK_ROBOT_HOSTS=robo.exemplo.com`. A linha passa para as próximas publicações junto com o resto do `.env`.
3. Publique o ambiente ou recrie o `whatsapp-proxy` e o `backend` dele.
4. Teste um robô liberado e um endereço fora da lista. O log do backend registra a falha em
   "External robot did not acknowledge the event", com o código do erro.

Na produção, o mesmo passo só vale com autorização de quem responde por ela.

Para reverter, restaure o override anterior, recrie o backend de produção com o Compose original
e remova o contêiner do proxy e sua rede exclusiva. Preserve os volumes e o banco do ambiente.
