#!/usr/bin/env bash
# CI (Linux) end-to-end test of scripts/deploy.sh without a server: "ssh" is a shim that runs the
# remote command locally inside a fake site-user home, with the real pm2, curl and tar.
# Covers: .env check (chmod 600), first deploy, user creation, login + PDF, nightly backup,
# redeploy (pre-deploy snapshot, .env untouched, data kept), rollback, restore after a data loss.
# Needs: release/ already built (bash scripts/deploy.sh --local), pm2 on PATH, port 3300 free.
set -euo pipefail
cd "$(dirname "$0")/../.."
ROOT=$PWD

WORK=$(mktemp -d)
SRV=$WORK/home                      # the CloudPanel site user's home
APPDIR=htdocs/crm.example.test      # DEPLOY_DIR, relative to that home
APP=$SRV/$APPDIR
mkdir -p "$WORK/bin" "$APP" "$SRV/crm-data"
export PM2_HOME=$WORK/pm2
trap 'pm2 kill >/dev/null 2>&1 || true; rm -rf "$WORK"' EXIT

cat > "$WORK/bin/ssh" <<EOF
#!/usr/bin/env bash
# fake ssh <host> <command...>: like OpenSSH, joins the words and runs them with a shell in \$HOME
shift
cd "$SRV" && HOME="$SRV" exec bash -c "\$*"
EOF
chmod +x "$WORK/bin/ssh"
export PATH="$WORK/bin:$PATH"
export DEPLOY_HOST=fake-server DEPLOY_DIR=$APPDIR DEPLOY_SKIP_BUILD=1

step() { printf '\n\033[1m### %s\033[0m\n' "$*"; }
fail() { echo "FAIL: $*" >&2; exit 1; }
smoke() { SMOKE_URL=http://127.0.0.1:3300 SMOKE_ORIGIN=https://crm.example.test SMOKE_EMAIL=admin@example.test SMOKE_PASSWORD=prova-password-123 node "$ROOT/scripts/release-smoke.mjs"; }

cat > "$APP/.env" <<EOF
DATA_DIR=$SRV/crm-data
PORT=3300
BETTER_AUTH_SECRET=$(openssl rand -base64 32)
BETTER_AUTH_URL=https://crm.example.test
PUBLIC_BASE_URL=https://crm.example.test
SECRETS_KEY=$(openssl rand -base64 32)
API_KEY_PEPPER=$(openssl rand -base64 32)
EOF

step "--check refuses a .env readable by others"
chmod 644 "$APP/.env"
if bash scripts/deploy.sh --check; then fail "--check accepted a 644 .env"; fi
chmod 600 "$APP/.env"
bash scripts/deploy.sh --check
ENV_SUM=$(sha256sum "$APP/.env")

step "first deploy"
bash scripts/deploy.sh | tee "$WORK/deploy1.log"
tail -n 3 "$WORK/deploy1.log" | grep -q '{"ok":true}' || fail "first deploy did not print {\"ok\":true}"
[ -f "$APP/server.js" ] && [ -d "$APP/.next/static" ] && [ -f "$APP/scripts/backup.mjs" ] || fail "release not in place"
[ -z "$(find "$APP" -name '*.node')" ] || fail "native binary on the server"

step "admin user from the release (JS, no TypeScript on the server), login, PDF"
(cd "$APP" && node --env-file=.env --disable-warning=ExperimentalWarning scripts/create-user.mjs \
  --email admin@example.test --name "Admin Prova" --password prova-password-123 --role admin)
smoke

step "nightly backup, as in the crontab"
mkdir -p "$SRV/crm-data/uploads/job-prova" && printf 'foto' > "$SRV/crm-data/uploads/job-prova/foto.webp"
(cd "$APP" && HOME="$SRV" node --env-file=.env --disable-warning=ExperimentalWarning scripts/backup.mjs) | tee "$WORK/backup.log"
grep -q '^\[backup\] .* ok db=crm-' "$WORK/backup.log" || fail "backup line"
ls "$SRV/backups/"crm-*.sqlite "$SRV/backups/"uploads-*.tar.gz

step "second deploy: snapshot first, .env and data untouched"
sleep 1 # archive names have a one-second resolution
bash scripts/deploy.sh | tee "$WORK/deploy2.log"
tail -n 3 "$WORK/deploy2.log" | grep -q '{"ok":true}' || fail "second deploy"
ls "$SRV/crm-releases/"pre-deploy-*.sqlite >/dev/null || fail "no pre-deploy snapshot"
[ "$(sha256sum "$APP/.env")" = "$ENV_SUM" ] || fail ".env changed by the deploy"
[ "$(stat -c %a "$APP/.env")" = 600 ] || fail ".env mode"
[ "$(wc -l < "$SRV/crm-releases/CURRENT")" = 1 ] && [ -f "$SRV/crm-releases/PREVIOUS" ] || fail "release bookkeeping"
smoke

step "rollback to the first release"
FIRST=$(cat "$SRV/crm-releases/PREVIOUS")
bash scripts/deploy.sh --rollback | tee "$WORK/rollback.log"
tail -n 3 "$WORK/rollback.log" | grep -q '{"ok":true}' || fail "rollback healthz"
[ "$(cat "$SRV/crm-releases/CURRENT")" = "$FIRST" ] || fail "CURRENT after rollback"
smoke

step "restore after losing the data folder"
(cd "$APP" && HOME="$SRV" node --env-file=.env scripts/backup.mjs --restore latest) && fail "restore ran while the CRM was up"
pm2 stop inkarma-crm >/dev/null
rm -rf "${SRV:?}/crm-data/"*
(cd "$APP" && HOME="$SRV" node --env-file=.env --disable-warning=ExperimentalWarning scripts/backup.mjs --restore latest)
[ "$(cat "$SRV/crm-data/uploads/job-prova/foto.webp")" = foto ] || fail "uploads not restored"
pm2 start inkarma-crm >/dev/null
for _ in $(seq 1 30); do curl -fsS http://127.0.0.1:3300/api/healthz >/dev/null 2>&1 && break; sleep 1; done
smoke # the admin user (database) is back

step "deploy simulation ok"
