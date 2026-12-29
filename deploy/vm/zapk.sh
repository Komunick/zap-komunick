#!/usr/bin/env bash
# Deploy do SuperChat em qualquer VM ARM64 preparada por instalar.sh.
#   zapk.sh poll             -> se a branch monitorada tem commit novo, faz deploy-dev
#   zapk.sh deploy-dev [REV] -> constroi e sobe a homologacao
#   zapk.sh promote [REV]    -> APROVACAO: sobe a producao com a revisao da homologacao
#   zapk.sh rollback production|development [REV]
#                            -> volta para a versao anterior sem construir e sem mexer no banco
#   zapk.sh versoes          -> mostra o que esta no ar e para onde da para voltar (so le)
# A producao nunca muda pelo poller: so por "promote" e "rollback", rodados por uma pessoa.
set -uo pipefail
ACTION="${1:-}"; ARG_REV="${2:-}"
# shellcheck source=common.sh
source "$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)/common.sh"
uso() { echo "uso: $0 <poll|deploy-dev [REV]|promote [REV]|rollback production|development [REV]|versoes>" >&2; exit 2; }
carregar_host
mkdir -p "$STATE"
case "$ACTION" in
  versoes) ;;
  rollback)
    case "${2:-}" in
      production|producao|prod) AMB=production; travar_producao ;;
      development|homologacao|dev) AMB=development; travar 10 ;;
      *) uso ;;
    esac || fail "ha uma publicacao em andamento; tente de novo quando ela terminar" ;;
  poll) travar || exit 0 ;;
  *)
    # A cada minuto o poll segura a trava por instantes, so para consultar a branch. Quem roda a mao espera
    # a consulta passar. O deploy-dev que o poll chama herda o fd 9 ja travado e nao espera.
    travar 10 || fail "ja existe um deploy em andamento"
    [ "$ACTION" != promote ] || travar_producao || fail "a producao esta sendo trocada por outro comando" ;;
esac
[ -f "$LOG" ] && [ "$(stat -c%s "$LOG")" -gt 2097152 ] && tail -c 524288 "$LOG" > "$LOG.tmp" && mv "$LOG.tmp" "$LOG"
BRANCH=$(cat "$ROOT/branch" 2>/dev/null || echo dev)

apontar() { # PROJETO PASTA: troca de uma vez a release em uso
  ln -sfn "$2" "$ROOT/$1/current.new" && mv -T "$ROOT/$1/current.new" "$ROOT/$1/current"
}

make_release() { # AMBIENTE REV: configuracao e segredos vem da release em uso, nunca regenerados
  local proj tag host dir base f
  perfil "$1"; base=$ROOT/$proj; dir=$base/releases/$2
  [ -e "$base/current/.env" ] || fail "$proj nao tem release corrente"
  [ -f "$base/current/ENSAIO" ] && fail "$proj e um ensaio"
  mkdir -p "$dir"; chmod 700 "$dir"
  if [ "$(readlink -f "$base/current")" != "$(readlink -f "$dir")" ]; then
    for f in .env .env-backend; do
      # Release que ja existia: a configuracao antiga dela fica ao lado, em .antes.
      [ ! -f "$dir/$f" ] || mv -f "$dir/$f" "$dir/$f.antes" || fail "guardar $f"
      ( umask 077; cp "$base/current/$f" "$dir/" ) || fail "copiar segredos"
    done
  fi
  preparar_release "$dir" "$2" "$1"
  apontar "$proj" "$dir" || fail "trocar a release em uso"
}

# Troca os containers e confere pelo dominio publico que a revisao esta servindo.
subir() { # AMBIENTE REV
  local proj tag host rev=$2 got="" _
  perfil "$1"
  log "subindo backend + frontend em ${rev:0:8}"
  compose "$proj" up -d --wait --pull never backend frontend >>"$LOG" 2>&1 || { log "backend/frontend nao subiram"; return 1; }
  for _ in 1 2 3 4 5 6; do
    got=$(curl -fsS --max-time 10 "https://$host/deployment.json" 2>/dev/null | python3 -c 'import json,sys;print(json.load(sys.stdin)["revision"])' 2>/dev/null)
    [ "$got" = "$rev" ] && return 0; sleep 5
  done
  log "https://$host serve '${got:-nada}', esperado $rev"
  return 1
}

roll_out() { # AMBIENTE REV: migra e sobe
  local proj tag host
  perfil "$1"
  compose "$proj" up -d --wait --pull never postgres redis >>"$LOG" 2>&1 || fail "postgres/redis"
  log "migracoes"
  compose "$proj" --profile ops run --rm --no-deps migrate >>"$LOG" 2>&1 || fail "migracoes (banco preservado; versao anterior segue em execucao)"
  subir "$1" "$2" || fail "a versao nova nao ficou no ar. Para voltar a anterior: sudo $0 rollback $1"
}

registrar() { # TAG REV: a que estava no ar passa a ser a anterior
  local antes; antes=$(cat "$STATE/$1.rev" 2>/dev/null)
  [ -z "$antes" ] || [ "$antes" = "$2" ] || echo "$antes" > "$STATE/$1.prev"
  echo "$2" > "$STATE/$1.rev"
}

# Versao para onde o rollback vai quando ninguem diz qual. Se a ultima publicacao nao terminou,
# current ja aponta para ela e a versao boa e a ultima registrada.
anterior() { # PROJETO TAG
  local atual boa
  atual=$(valor "$ROOT/$1/current/.env" ZK_REVISION); boa=$(cat "$STATE/$2.rev" 2>/dev/null)
  if [ "$atual" = "$boa" ]; then cat "$STATE/$2.prev" 2>/dev/null; else echo "$boa"; fi
}

# Migracoes que vieram depois da revisao antiga e tiram ou mudam algo que ela pode usar.
# As que so acrescentam ficam de fora: o codigo antigo ignora o que nao conhece.
migracoes_sem_volta() { # REV_ANTIGA REV_ATUAL
  local novas f
  novas=$(GIT diff --no-renames --name-only --diff-filter=A "$1" "$2" -- backend/src/database/migrations) || return 1
  for f in $novas; do
    [ -z "$(GIT show "$2:$f" |
      awk 'BEGIN{v=1} /(^|[^A-Za-z])down *[:(]/{v=0} /(^|[^A-Za-z])up *[:(]/{v=1} v && !/^ *\/\//' |
      grep -iE '(remove|rename|change)(Column|Constraint|Index|Table)|dropTable|(^|[^a-z])(drop|rename|alter column) ')" ] || basename "$f"
  done
}

versoes() { # [AMBIENTE]: do mais novo para o mais antigo
  local amb proj tag host base d rev atual volta nota
  for amb in ${1:-production development}; do
    perfil "$amb"; base=$ROOT/$proj
    [ -e "$base/current/.env" ] || continue
    atual=$(valor "$base/current/.env" ZK_REVISION); volta=$(anterior "$proj" "$tag")
    echo "$amb ($host)"
    ls -1dt "$base"/releases/*/ | head -6 | while read -r d; do
      rev=$(basename "$d")
      if [ "$rev" = "$atual" ]; then nota="no ar"
      elif docker image inspect "zapk-backend:$rev" "zapk-frontend-$tag:$rev" >/dev/null 2>&1; then nota="guardada, volta sem construir"
      else nota="imagem apagada, a volta constroi de novo e demora"; fi
      [ "$rev" != "$volta" ] || nota="$nota (anterior)"
      printf '  %s  %s  %s\n' "${rev:0:8}" "$(date -r "$d" '+%d/%m/%Y %H:%M')" "$nota"
    done
    [ -n "$volta" ] || echo "  sem versao anterior registrada; para voltar, informe uma da lista"
  done
}

prune_old() { # mantem as 3 revisoes mais recentes e a atual e a anterior de cada ambiente
  local repo manter
  manter=$(cat "$STATE"/{dev,prod}.{rev,prev} 2>/dev/null | tr '\n' ' ')
  for repo in zapk-backend zapk-frontend-dev zapk-frontend-prod; do
    docker images "$repo" --format '{{.CreatedAt}}\t{{.Repository}}:{{.Tag}}' | sort -r |
      awk -F'\t' -v manter=" $manter" '{split($2, p, ":")} NR>3 && !index(manter, " " p[2] " ") {print $2}' |
      xargs -r docker rmi >/dev/null 2>&1 || true
  done
}

ponta_da_branch() { timeout 60 git ls-remote "$ZAPK_REPO" "refs/heads/$BRANCH" 2>/dev/null | awk 'NR==1{print $1}'; }

case "$ACTION" in
  poll)
    remote=$(ponta_da_branch)
    [ -n "$remote" ] || { log "nao consegui ler o SHA de $BRANCH"; exit 0; }
    last=$(cat "$STATE/dev.rev" 2>/dev/null || true)
    [ "$remote" = "$last" ] && exit 0
    if [ -n "$last" ]; then
      GIT merge-base --is-ancestor "$remote" "$last" 2>/dev/null && exit 0
      # Um merge pode dar outro SHA ao mesmo conteudo que ja esta no ar.
      deployed_tree=$(GIT rev-parse --verify "$last^{tree}") || fail "tree da revisao em execucao"
      GIT cat-file -e "$remote^{commit}" 2>/dev/null || GIT fetch -q --no-tags origin "$remote" || fail "git fetch $remote"
      remote_tree=$(GIT rev-parse --verify "$remote^{tree}") || fail "tree de $remote"
      [ "$remote_tree" = "$deployed_tree" ] && exit 0
    fi
    [ "$remote" = "$(cat "$STATE/poll.failed" 2>/dev/null)" ] && exit 0   # nao reconstroi em loop
    log "commit novo em $BRANCH: $remote (anterior ${last:-nenhum}) -> deploy no dev"
    if "$0" deploy-dev "$remote" >/dev/null 2>&1; then rm -f "$STATE/poll.failed"; else echo "$remote" > "$STATE/poll.failed"; fi
    ;;

  deploy-dev)
    GIT fetch --prune -q origin "$BRANCH" || fail "git fetch $BRANCH"
    REV=${ARG_REV:-$(GIT rev-parse "origin/$BRANCH")}
    GIT cat-file -e "$REV^{commit}" || fail "revisao $REV desconhecida"
    log "dev: $REV"
    prepare_export "$REV"; build_frontend "$REV" development
    make_release development "$REV"
    roll_out development "$REV"
    registrar dev "$REV"
    prune_old
    log "OK - dev em ${REV:0:8}. Para aprovar em producao: sudo $0 promote"
    ;;

  promote)
    REV=${ARG_REV:-$(cat "$STATE/dev.rev" 2>/dev/null)}
    [ -n "$REV" ] || fail "sem revisao no dev para promover"
    [ "$REV" = "$(cat "$STATE/dev.rev" 2>/dev/null)" ] || fail "$REV nao e a revisao atualmente no dev; homologue-a no dev antes"
    [ "$REV" = "$(cat "$STATE/prod.rev" 2>/dev/null)" ] && { log "producao ja esta em ${REV:0:8}"; exit 0; }
    log "PROMOVENDO ${REV:0:8} para producao (aprovado)"
    [ -d "$ROOT/exports/$REV" ] || fail "export de $REV ausente"
    mkdir -p "$ROOT/superchat/backups"
    BK=$ROOT/superchat/backups/$(date +%Y%m%d-%H%M%S)-pre-${REV:0:8}
    log "backup de producao em $BK"
    ( cd "$ROOT/superchat/current" && bash ./backup.sh "$BK" ) >>"$LOG" 2>&1 || fail "backup de producao (nada foi alterado)"
    prepare_export "$REV"; build_frontend "$REV" production
    make_release production "$REV"
    roll_out production "$REV"
    registrar prod "$REV"
    prune_old
    log "OK - producao em ${REV:0:8}. Se algo quebrar: sudo $0 rollback production"
    ;;

  rollback)
    perfil "$AMB"; base=$ROOT/$proj; REV=''; mesmo_assim=''
    for arg in "${@:3}"; do
      case "$arg" in --mesmo-assim) mesmo_assim=1 ;; *) REV=$arg ;; esac
    done
    [ -e "$base/current/.env" ] || fail "$proj nao tem release corrente"
    atual=$(valor "$base/current/.env" ZK_REVISION)
    if [ -n "$REV" ]; then
      [[ "$REV" =~ ^[0-9a-f]{7,40}$ ]] || fail "revisao invalida: $REV"
      achadas=("$base/releases/$REV"*/)
      [ ${#achadas[@]} = 1 ] && [ -d "${achadas[0]}" ] || { versoes "$AMB" >&2; fail "$REV nao e uma versao de $proj guardada neste servidor"; }
      REV=$(basename "${achadas[0]}")
    else
      REV=$(anterior "$proj" "$tag")
      [ -n "$REV" ] || { versoes "$AMB" >&2; fail "sem versao anterior registrada. Escolha uma da lista: sudo $0 rollback $AMB REV"; }
    fi
    [ "$REV" != "$atual" ] || { log "$proj ja esta em ${REV:0:8}"; exit 0; }
    sem_volta=$(migracoes_sem_volta "$REV" "$atual") || sem_volta="nao foi possivel comparar as migracoes no Git"
    if [ -n "$sem_volta" ] && [ -z "$mesmo_assim" ]; then
      log "o banco mudou depois de ${REV:0:8}, e ela pode nao funcionar com ele: $(echo "$sem_volta" | tr '\n' ' ')"
      fail "nada foi alterado. Para voltar assim mesmo: sudo $0 rollback $AMB ${REV:0:8} --mesmo-assim"
    fi
    log "$proj: voltando de ${atual:0:8} para ${REV:0:8}. O banco nao muda"
    antes=$(readlink -f "$base/current")
    prepare_export "$REV"; build_frontend "$REV" "$AMB"   # so constroi se a imagem ja foi apagada
    make_release "$AMB" "$REV"
    if ! subir "$AMB" "$REV"; then
      log "${REV:0:8} nao ficou no ar; religando ${atual:0:8}"
      apontar "$proj" "$antes"
      subir "$AMB" "$atual" || fail "a volta nao deu certo e ${atual:0:8} tambem nao respondeu. Veja $LOG"
      fail "a volta nao deu certo; $proj continua em ${atual:0:8}. Veja $LOG"
    fi
    # Sem anterior registrada, repetir o comando sem querer nao leva a uma versao mais velha.
    echo "$REV" > "$STATE/$tag.rev"; rm -f "$STATE/$tag.prev"
    if [ "$AMB" = development ]; then
      # Sem isto o poller publicaria de novo, em um minuto, a versao que acabou de sair.
      ponta=$(ponta_da_branch); echo "${ponta:-$atual}" > "$STATE/poll.failed"
      log "a homologacao fica em ${REV:0:8} ate chegar commit novo em $BRANCH"
    fi
    log "OK - $proj voltou para ${REV:0:8}"
    ;;

  versoes) versoes ;;

  *) uso ;;
esac
