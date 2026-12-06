#!/usr/bin/env bash
# Builds the CRM locally (Next standalone) and deploys it to the CloudPanel Node site over SSH.
# Runs from Git Bash on Windows and from Linux/macOS. Runbook: docs/deploy.md.
#
#   DEPLOY_HOST=<alias-ssh> DEPLOY_DIR=htdocs/<dominio> bash scripts/deploy.sh             build + deploy
#   DEPLOY_HOST=<alias-ssh> DEPLOY_DIR=htdocs/<dominio> bash scripts/deploy.sh --rollback  previous release
#   DEPLOY_HOST=<alias-ssh> DEPLOY_DIR=htdocs/<dominio> bash scripts/deploy.sh --check     server .env check only
#   bash scripts/deploy.sh --local                                                         build + release/ only, no SSH
#
# DEPLOY_HOST: an alias from your own ~/.ssh/config (host, site user and key stay out of the repo).
# DEPLOY_DIR:  the app folder on the server, relative to the site user's home (htdocs/<dominio>).
# Optional:    DEPLOY_RELEASES (server folder for release archives, default crm-releases),
#              DEPLOY_KEEP (archives kept, default 5), DEPLOY_SKIP_INSTALL=1 (no npm ci),
#              DEPLOY_SKIP_BUILD=1 (send the release/ already built, after its checks).
#
# Never sent and never overwritten: the server's .env (configuration, secrets) and DATA_DIR
# (database, uploads), which must live outside DEPLOY_DIR. Before replacing the app the database is
# snapshotted next to the release archive, so a rollback can also go back to the old data.
set -euo pipefail
cd "$(dirname "$0")/.."

APP=inkarma-crm
MODE=deploy
case "${1:-}" in
  "") ;;
  --local) MODE=local ;;
  --rollback) MODE=rollback ;;
  --check) MODE=check ;;
  -h|--help) sed -n '2,18p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
  *) echo "Opzione sconosciuta: $1 (usa --local, --rollback, --check o nessuna)" >&2; exit 2 ;;
esac

say() { printf '\033[1m==> %s\033[0m\n' "$*"; }
die() { printf 'ERRORE: %s\n' "$*" >&2; exit 1; }

# Placeholders, never a real host: the script refuses to run until both are set.
HOST=${DEPLOY_HOST:-<alias-ssh-del-server>}
DIR=${DEPLOY_DIR:-htdocs/<dominio>}
RELEASES=${DEPLOY_RELEASES:-crm-releases}
KEEP=${DEPLOY_KEEP:-5}

if [ "$MODE" != local ]; then
  case "$HOST$DIR" in
    *"<"*|*">"*) die "imposta DEPLOY_HOST (alias SSH) e DEPLOY_DIR (es. htdocs/crm.example.it): vedi docs/deploy.md" ;;
  esac
  case "$DIR" in
    /*|*..*|.|./|"~"*) die "DEPLOY_DIR deve essere un percorso relativo alla home dell'utente del sito, senza '..' (es. htdocs/crm.example.it)" ;;
  esac
  case "$KEEP" in ''|*[!0-9]*|0) die "DEPLOY_KEEP deve essere un numero >= 1" ;; esac
  command -v ssh >/dev/null || die "ssh non trovato"
fi

q() { printf '%q' "$1"; }
# Non-interactive SSH sessions do not load nvm: Node and pm2 of the CloudPanel site user live there.
# shellcheck disable=SC2016  # $HOME expands on the server, not here
REMOTE_NODE='if [ -s "$HOME/.nvm/nvm.sh" ]; then . "$HOME/.nvm/nvm.sh" >/dev/null; fi'

# esbuild bundles of the TypeScript helpers, plain JS for the server (no src/, no tsx there).
bundle() { # bundle <entry.ts> <out.mjs> [banner]
  [ -x node_modules/.bin/esbuild ] || die "dipendenze mancanti: esegui npm ci"
  local args=(--bundle --platform=node --format=esm --target=node22 --log-level=warning "--outfile=$2")
  # CommonJS dependencies (better-auth's) need a require() inside the ES module
  [ "${3:-}" = cjs ] && args+=("--banner:js=import { createRequire as __crmCreateRequire } from 'node:module'; const require = __crmCreateRequire(import.meta.url);")
  npx --no-install esbuild "$1" "${args[@]}"
}

# Server .env check (names and problems only, never values): the bundled check runs in DEPLOY_DIR.
remote_check() {
  local tmp
  tmp=$(mktemp -d)
  bundle scripts/check-env.ts "$tmp/check-env.mjs"
  say "Controllo di $DIR/.env su $HOST"
  # shellcheck disable=SC2029  # DIR is expanded locally on purpose (quoted with %q)
  ssh "$HOST" "$REMOTE_NODE; cd $(q "$DIR") 2>/dev/null || { echo 'ERRORE: cartella $(q "$DIR") assente sul server (crea il sito su CloudPanel)'; exit 1; }; node --input-type=module -" \
    < "$tmp/check-env.mjs" || { rm -rf "$tmp"; die "configurazione del server da correggere (vedi sopra)"; }
  rm -rf "$tmp"
}

install_deps() {
  if [ "${DEPLOY_SKIP_INSTALL:-}" != 1 ] && [ "${DEPLOY_SKIP_BUILD:-}" != 1 ]; then
    say "npm ci"
    npm ci --no-audit --no-fund
  fi
}

build_release() {
  if [ "${DEPLOY_SKIP_BUILD:-}" = 1 ]; then
    [ -f release/server.js ] || die "DEPLOY_SKIP_BUILD=1 ma release/ non esiste: lancia senza"
    say "release/ esistente ($(sed -n 1p release/RELEASE 2>/dev/null))"
    check_release
    return
  fi
  local major
  major=$(node -p 'process.versions.node.split(".")[0]')
  [ "$major" = 22 ] || echo "Attenzione: build con Node $(node -v), il server usa Node 22: per una release identica usa Node 22 in locale."
  say "next build"
  # A local .env / .env.production would be copied into the standalone output by next build:
  # it is removed from the release below, never shipped.
  NEXT_TELEMETRY_DISABLED=1 npm run build

  say "Assemblaggio di release/"
  rm -rf release
  mkdir -p release
  # -L: Turbopack links some externals (.next/node_modules/<pkg>-<hash>) with symlinks, absolute
  # junctions on Windows: copy their contents so the release is self-contained on Linux.
  cp -RL .next/standalone/. release/
  rm -f release/.env release/.env.* release/package-lock.json
  mkdir -p release/.next release/assets release/scripts
  cp -R .next/static release/.next/static
  cp -R public release/public
  rm -rf release/drizzle release/assets/fonts
  cp -R drizzle release/drizzle            # migrations run at start-up from cwd/drizzle
  cp -R assets/fonts release/assets/fonts  # PDF fonts (also traced, copied whole to be sure)
  cp ecosystem.config.cjs release/
  cp scripts/backup.mjs release/scripts/backup.mjs
  bundle scripts/create-user.ts release/scripts/create-user.mjs cjs
  bundle scripts/check-env.ts release/scripts/check-env.mjs
  {
    echo "commit=$(git rev-parse --short HEAD 2>/dev/null || echo sconosciuto)$(git diff --quiet HEAD 2>/dev/null || echo ' (modifiche locali non committate)')"
    echo "built=$(date -u +%Y-%m-%dT%H:%M:%SZ)"
    echo "build_os=$(uname -s)"
  } > release/RELEASE
  check_release
}

check_release() {
  say "Verifiche della release"
  [ -f release/server.js ] || die "release/server.js mancante (output: standalone?)"
  [ -d release/.next/static ] || die "release/.next/static mancante"
  local bad
  bad=$(find release -name '*.node' -print)
  [ -z "$bad" ] || die "binari nativi nella release (non girano su Linux):
$bad"
  bad=$(find release -type l -print)
  [ -z "$bad" ] || die "link simbolici nella release:
$bad"
  bad=$(find release -maxdepth 1 -name '.env*' -print)
  [ -z "$bad" ] || die "file .env nella release: $bad"
  [ ! -e release/src ] || die "sorgenti nella release: un percorso di file dinamico ha allargato il tracciamento (/*turbopackIgnore: true*/)"
  echo "release/ pronta: $(du -sh release | cut -f1), $(find release -type f | wc -l | tr -d ' ') file, nessun file .node"
}

# Runs on the server (bash -s): activates a release archive in DIR, reloads pm2, checks healthz.
# Arguments: DIR RELEASES ARCHIVE KEEP APP MODE
remote_activate() {
  cat <<'REMOTE'
set -euo pipefail
DIR=$1; RELEASES=$2; ARCHIVE=$3; KEEP=$4; APP=$5; MODE=$6
if [ -s "$HOME/.nvm/nvm.sh" ]; then . "$HOME/.nvm/nvm.sh" >/dev/null; fi
DIR=$(cd "$DIR" && pwd) || { echo "ERRORE: cartella dell'app assente"; exit 1; }
RELEASES=$(cd "$RELEASES" && pwd) || { echo "ERRORE: cartella delle release assente"; exit 1; }
command -v pm2 >/dev/null || { echo "ERRORE: pm2 non trovato (npm i -g pm2 con il Node del sito)"; exit 1; }
[ -f "$RELEASES/$ARCHIVE" ] || { echo "ERRORE: archivio $RELEASES/$ARCHIVE assente"; exit 1; }
[ -f "$DIR/.env" ] || { echo "ERRORE: $DIR/.env assente"; exit 1; }
STAGE="$DIR.staging"
rm -rf "$STAGE"; mkdir -p "$STAGE"
tar xzf "$RELEASES/$ARCHIVE" -C "$STAGE"
[ -f "$STAGE/server.js" ] || { echo "ERRORE: archivio senza server.js"; rm -rf "$STAGE"; exit 1; }
[ ! -e "$STAGE/.env" ] || { echo "ERRORE: l'archivio contiene un .env: annullato"; rm -rf "$STAGE"; exit 1; }

# Database snapshot while the old code still runs, before the new code migrates (data rollback)
SNAP="$RELEASES/pre-$MODE-$(date +%Y%m%d-%H%M%S).sqlite"
(cd "$DIR" && node --env-file=.env --disable-warning=ExperimentalWarning "$STAGE/scripts/backup.mjs" --snapshot "$SNAP" --if-exists) \
  || { echo "ERRORE: snapshot del database non riuscito: deploy annullato"; rm -rf "$STAGE"; exit 1; }

# Swap: replace only the entries the release brings (.env and anything else in DIR stay)
for entry in "$STAGE"/* "$STAGE"/.[!.]*; do
  [ -e "$entry" ] || continue
  name=${entry##*/}
  rm -rf "${DIR:?}/$name"
  mv "$entry" "$DIR/$name"
done
rmdir "$STAGE"
chmod 600 "$DIR/.env"

cd "$DIR"
if pm2 describe "$APP" >/dev/null 2>&1; then pm2 reload ecosystem.config.cjs --update-env >/dev/null; else pm2 start ecosystem.config.cjs >/dev/null; fi
pm2 save >/dev/null
PORT=$(node -p 'require("util").parseEnv(require("fs").readFileSync(".env","utf8")).PORT||"3000"')
ok=""
for _ in $(seq 1 30); do
  if out=$(curl -fsS "http://127.0.0.1:$PORT/api/healthz" 2>/dev/null); then ok=1; break; fi
  sleep 1
done

# Bookkeeping for --rollback, then keep the newest KEEP archives and KEEP snapshots
if [ "$MODE" = deploy ]; then
  [ -f "$RELEASES/CURRENT" ] && cp "$RELEASES/CURRENT" "$RELEASES/PREVIOUS"
  echo "$ARCHIVE" > "$RELEASES/CURRENT"
else
  cp "$RELEASES/CURRENT" "$RELEASES/PREVIOUS.tmp"; echo "$ARCHIVE" > "$RELEASES/CURRENT"; mv "$RELEASES/PREVIOUS.tmp" "$RELEASES/PREVIOUS"
fi
for pattern in 'crm-*.tar.gz' 'pre-*.sqlite'; do
  # shellcheck disable=SC2012  # names are ours: crm-<date>.tar.gz, pre-<mode>-<date>.sqlite
  { ls -1t "$RELEASES"/$pattern 2>/dev/null || true; } | tail -n +"$((KEEP + 1))" | while read -r old; do rm -f "$old"; done
done

if [ -z "$ok" ]; then
  echo "ERRORE: /api/healthz non risponde sulla porta $PORT dopo 30 s. Log: pm2 logs $APP --lines 50"
  exit 1
fi
echo "$out"
REMOTE
}

activate() { # activate <archive> <mode>
  # shellcheck disable=SC2029
  ssh "$HOST" "bash -s -- $(q "$DIR") $(q "$RELEASES") $(q "$1") $(q "$KEEP") $(q "$APP") $(q "$2")" < <(remote_activate)
}

case "$MODE" in
  local)
    install_deps
    build_release
    say "Fatto (--local: nessun collegamento SSH). Prova locale della release: docs/deploy.md, «Verifica locale»"
    ;;
  check)
    remote_check
    ;;
  rollback)
    # shellcheck disable=SC2029
    prev=$(ssh "$HOST" "cat $(q "$RELEASES")/PREVIOUS 2>/dev/null") || true
    [ -n "$prev" ] || die "nessuna release precedente registrata in ~/$RELEASES/PREVIOUS"
    say "Rollback a $prev"
    activate "$prev" rollback
    say "Rollback completato. Se la release annullata aveva migrato il database, vedi docs/deploy.md (Rollback)."
    ;;
  deploy)
    install_deps
    remote_check
    build_release
    archive="crm-$(date +%Y%m%d-%H%M%S).tar.gz"
    say "Invio di $archive a $HOST:~/$RELEASES"
    # shellcheck disable=SC2029
    tar czf - -C release . | ssh "$HOST" "mkdir -p $(q "$RELEASES") && cat > $(q "$RELEASES/$archive.part") && mv $(q "$RELEASES/$archive.part") $(q "$RELEASES/$archive")"
    say "Attivazione in $DIR e pm2 reload"
    activate "$archive" deploy
    say "Deploy completato ($archive)"
    ;;
esac
