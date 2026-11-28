#!/usr/bin/env bash
# Deployment & Operations CLI for Secure Notes Backend (Docker + MongoDB 7 + Nginx on VPS)
#
# Usage:
#   bash ops/deploy.sh <action> [--force]
#
# Actions:
#   check           Inspect VPS resources, port 5050 availability, containers, and Nginx site
#   deploy          Verify Git main guard, sync backend code, build & start Docker stack
#   seed            Run demo seed script inside the running API container (pass --fresh to reset)
#   verify-indexes  Run explain-plan index audit against the live VPS MongoDB container
#   deploy-nginx    Install/reload dedicated Nginx virtual host for API_DOMAIN (non-destructive)
#   setup-ssl       Request Let's Encrypt SSL certificate for API_DOMAIN and enable HTTPS
#   status          Show container health, RAM usage, deployed Git commit, and health check
#   logs [svc] [n]  Follow Docker logs (default: api, 100 lines)
set -euo pipefail

ACTION=${1:-}
case $ACTION in
  check|deploy|seed|verify-indexes|deploy-nginx|setup-ssl|status|logs) ;;
  *)
    sed -n '2,15p' "$0" | sed 's/^# \{0,1\}//'
    exit 2
    ;;
esac
ARG2=${2:-}
ARG3=${3:-}

HERE=$(cd "$(dirname "$0")" && pwd)
REPO=$(cd "$HERE/.." && pwd)
cd "$REPO"

[ -f "$HERE/deploy.conf" ] || { echo "ops/deploy.conf is missing. Copy ops/deploy.conf.example to ops/deploy.conf."; exit 2; }
set -a; . "$HERE/deploy.conf"; set +a

SSH_KEY=${SSH_KEY/#\~/$HOME}
[ -f "$SSH_KEY" ] || { echo "SSH key not found: $SSH_KEY"; exit 2; }

CM="/tmp/secure-notes-cm-$(id -u)-%C"
SSHO=(-o BatchMode=yes -o ConnectTimeout=25 -o StrictHostKeyChecking=accept-new -i "$SSH_KEY"
      -o ControlMaster=auto -o ControlPath="$CM" -o ControlPersist=120)
remote() { ssh "${SSHO[@]}" "$SSH_HOST" "$@"; }

# ----------------------------------------------------------------------------------------------
# Git Main Guard & Deployed Commit Audit
# ----------------------------------------------------------------------------------------------
check_git_main_guard() {
  local scope="${1:-backend}"
  if [ "$ARG2" = "--force" ] || [ "${FORCE_DEPLOY:-0}" = "1" ]; then
    echo ">> [Guard] --force flag detected. Skipping origin/main synchronization check."
    return 0
  fi

  echo "== Verifying Git Main Guard ($scope) =="

  if ! git rev-parse --is-inside-work-tree >/dev/null 2>&1; then
    echo "ERROR: Not inside a Git repository. Pass --force to deploy anyway."
    exit 1
  fi

  if [ -n "$(git status --porcelain)" ]; then
    echo "ERROR: Working tree has uncommitted modifications."
    echo "Commit and push changes to main first, or override with: bash ops/deploy.sh $ACTION --force"
    exit 1
  fi

  echo "--> Fetching origin/main..."
  if ! git fetch origin main --quiet; then
    echo "ERROR: Failed to fetch origin/main. Check remote 'origin' or network."
    exit 1
  fi

  local local_sha remote_main_sha
  local_sha=$(git rev-parse HEAD)
  remote_main_sha=$(git rev-parse origin/main)

  if ! git merge-base --is-ancestor "$local_sha" "$remote_main_sha"; then
    local current_branch
    current_branch=$(git branch --show-current 2>/dev/null || echo "detached")
    echo "DEPLOYMENT BLOCKED: HEAD ($local_sha on '$current_branch') is not merged into origin/main ($remote_main_sha)."
    echo "Push/merge to main first, or override with: bash ops/deploy.sh $ACTION --force"
    exit 1
  fi

  local server_sha
  server_sha=$(remote "cat $DEST/.deployed_commit 2>/dev/null || true" | tr -d '\r\n ')
  if [ -n "$server_sha" ] && [ "$server_sha" = "$remote_main_sha" ]; then
    echo "DEPLOYMENT BLOCKED: Server is already running origin/main ($remote_main_sha)."
    echo "To redeploy the same commit, pass --force: bash ops/deploy.sh $ACTION --force"
    exit 1
  fi

  echo ">> [Guard PASSED] Verified origin/main ($remote_main_sha)."
}

record_deployed_commit() {
  if ! git rev-parse --is-inside-work-tree >/dev/null 2>&1; then
    return 0
  fi
  local deployed_sha deploy_time deploy_user
  deployed_sha=$(git rev-parse origin/main 2>/dev/null || git rev-parse HEAD)
  deploy_time=$(date -u +"%Y-%m-%dT%H:%M:%SZ")
  deploy_user=$(git config user.name 2>/dev/null || whoami)
  remote "mkdir -p $DEST && echo '$deployed_sha' > $DEST/.deployed_commit && echo '$deploy_time $deployed_sha ($deploy_user)' >> $DEST/.deploy_history"
  echo ">> Recorded deployed commit $deployed_sha in $DEST/.deployed_commit"
}

check() {
  echo "== Inspecting VPS ($SSH_HOST) for $PROJECT-$ENV =="
  remote "PROJECT=$PROJECT ENV=$ENV API_PORT=$API_PORT DEST=$DEST NGINX_SITE=$NGINX_SITE API_DOMAIN=$API_DOMAIN bash -s" <<'EOS'
set +e
echo "-- Memory & Disk"
free -h | awk '/Mem:/{print "   RAM : " $2 " total, " $7 " available"}'
free -h | awk '/Swap:/{print "   Swap: " $2 " total, " $3 " used"}'
df -h / | awk 'NR==2{print "   Disk: " $2 " total, " $4 " available (" $5 " used)"}'

echo "-- Port $API_PORT"
if ss -ltnH 2>/dev/null | awk '{print $4}' | grep -qE "[:.]$API_PORT$"; then
  echo "   Port $API_PORT: IN USE"
else
  echo "   Port $API_PORT: FREE"
fi

echo "-- Containers ($PROJECT-$ENV)"
docker ps -a --filter "name=${PROJECT}-${ENV}" --format '   {{.Names}} ({{.Status}}) {{.Ports}}'

echo "-- Deployment Folder ($DEST)"
if [ -d "$DEST" ]; then
  for f in .env.mongo .env.api .deployed_commit; do
    [ -f "$DEST/$f" ] && echo "   $f: PRESENT" || echo "   $f: ABSENT"
  done
else
  echo "   $DEST does not exist yet"
fi

echo "-- Nginx & SSL ($API_DOMAIN)"
[ -f "/etc/nginx/sites-enabled/$NGINX_SITE" ] && echo "   Nginx site: ENABLED" || echo "   Nginx site: NOT ENABLED"
[ -d "/etc/letsencrypt/live/$API_DOMAIN" ] && echo "   SSL cert  : INSTALLED" || echo "   SSL cert  : NOT INSTALLED"
EOS
}

deploy() {
  check_git_main_guard "backend"
  echo "== Deploying $PROJECT-$ENV Backend to $SSH_HOST:$DEST =="
  remote "sudo mkdir -p $DEST/ops/docker $DEST/ops/mongo && sudo chown -R \$(whoami):\$(whoami) $DEST"

  echo "--> Syncing backend source and ops files..."
  rsync -avz --delete -e "ssh ${SSHO[*]}" \
    --exclude='node_modules' \
    --exclude='dist' \
    --exclude='.git' \
    --exclude='.env' \
    --exclude='.env.*' \
    --exclude='.deployed_commit' \
    --exclude='.deploy_history' \
    --exclude='coverage' \
    "$REPO/" "$SSH_HOST:$DEST/"

  remote "chmod +x $DEST/ops/make-env.sh $DEST/ops/deploy.sh $DEST/ops/mongo/init-app-user.sh"

  echo "--> Ensuring server .env.mongo and .env.api exist..."
  remote "cd $DEST && MONGO_DB=$MONGO_DB CORS_ORIGIN='$CORS_ORIGIN' bash ops/make-env.sh $DEST"

  echo "--> Building Docker image and starting MongoDB 7 + API containers..."
  remote "cd $DEST && docker compose --env-file ops/deploy.conf -f ops/docker-compose.yml build api"
  remote "cd $DEST && docker compose --env-file ops/deploy.conf -f ops/docker-compose.yml up -d"

  echo "--> Waiting for API health check on 127.0.0.1:$API_PORT/api/health..."
  sleep 4
  remote "curl -fsS -m 5 http://127.0.0.1:$API_PORT/api/health" || {
    echo "WARNING: Health check did not pass immediately. Inspect with: bash ops/deploy.sh logs"
  }
  echo ""
  record_deployed_commit
  echo "Backend deployment finished."
}

seed() {
  local extra=""
  if [ "$ARG2" = "--fresh" ]; then
    extra="--fresh"
  fi
  echo "== Seeding demo data on VPS =="
  remote "docker exec ${PROJECT}-${ENV}-api-1 node dist/scripts/seed.js $extra"
}

verify_indexes() {
  echo "== Running live index & explain-plan audit on VPS =="
  remote "docker exec ${PROJECT}-${ENV}-api-1 node dist/scripts/verifyIndexes.js"
}

deploy_nginx() {
  if [ -z "${API_DOMAIN:-}" ]; then
    echo "ERROR: Set API_DOMAIN in ops/deploy.conf before configuring Nginx."
    exit 1
  fi

  echo "== Configuring dedicated Nginx virtual host for $API_DOMAIN =="
  HAS_SSL=0
  if remote "sudo test -f /etc/letsencrypt/live/$API_DOMAIN/fullchain.pem" 2>/dev/null; then
    HAS_SSL=1
    echo "--> Existing SSL certificate found for $API_DOMAIN."
  fi

  TMP_CONF="/tmp/${NGINX_SITE}-$$.conf"
  SSL_REDIRECT_SNIPPET=""
  if [ "$HAS_SSL" = "1" ]; then
    SSL_REDIRECT_SNIPPET="    return 301 https://\$host\$request_uri;"
  fi

  sed \
    -e "s|@API_DOMAIN@|$API_DOMAIN|g" \
    -e "s|@API_PORT@|$API_PORT|g" \
    -e "s|@NGINX_SITE@|$NGINX_SITE|g" \
    -e "s|@SSL_REDIRECT@|$SSL_REDIRECT_SNIPPET|g" \
    "$HERE/nginx/api.conf.template" > "$TMP_CONF"

  if [ "$HAS_SSL" = "1" ]; then
    echo "" >> "$TMP_CONF"
    sed \
      -e "s|@API_DOMAIN@|$API_DOMAIN|g" \
      -e "s|@API_PORT@|$API_PORT|g" \
      -e "s|@NGINX_SITE@|$NGINX_SITE|g" \
      "$HERE/nginx/ssl.conf.template" >> "$TMP_CONF"
  fi

  scp "${SSHO[@]}" "$TMP_CONF" "$SSH_HOST:/tmp/${NGINX_SITE}.conf"
  rm -f "$TMP_CONF"

  # Non-destructive: never removes existing sites such as abltravel-staging.
  remote "bash -s" <<EOS
set -euo pipefail
sudo mv /tmp/${NGINX_SITE}.conf /etc/nginx/sites-available/${NGINX_SITE}
sudo ln -sf /etc/nginx/sites-available/${NGINX_SITE} /etc/nginx/sites-enabled/${NGINX_SITE}
sudo nginx -t
sudo systemctl reload nginx
echo "Nginx reloaded cleanly for $API_DOMAIN."
EOS
}

setup_ssl() {
  if [ -z "${API_DOMAIN:-}" ]; then
    echo "ERROR: Set API_DOMAIN in ops/deploy.conf before running setup-ssl."
    exit 1
  fi
  deploy_nginx
  remote "API_DOMAIN=$API_DOMAIN SSL_EMAIL=$SSL_EMAIL bash -s" <<'EOS'
set -euo pipefail
sudo certbot certonly --webroot -w /var/www/html -d "$API_DOMAIN" --non-interactive --agree-tos -m "$SSL_EMAIL" || \
  sudo certbot certonly --nginx -d "$API_DOMAIN" --non-interactive --agree-tos -m "$SSL_EMAIL"
EOS
  deploy_nginx
  echo "HTTPS enabled at https://$API_DOMAIN/api/health"
}

status() {
  remote "PROJECT=$PROJECT ENV=$ENV API_PORT=$API_PORT DEST=$DEST bash -s" <<'EOS'
docker ps -a --filter "name=${PROJECT}-${ENV}" --format 'table {{.Names}}\t{{.Status}}\t{{.Ports}}'
echo ""
docker stats --no-stream --format 'table {{.Name}}\t{{.MemUsage}}\t{{.MemPerc}}\t{{.CPUPerc}}' \
  "${PROJECT}-${ENV}-mongo-1" "${PROJECT}-${ENV}-api-1" 2>/dev/null || true
echo ""
echo "Deployed Git Commit:"
if [ -f "$DEST/.deployed_commit" ]; then
  echo "   Current: $(cat "$DEST/.deployed_commit")"
  tail -n 3 "$DEST/.deploy_history" 2>/dev/null | sed 's/^/   History: /'
else
  echo "   No deployed commit recorded yet."
fi
echo ""
curl -sS -m 5 "http://127.0.0.1:${API_PORT}/api/health" && echo "" || echo "Health check failed"
EOS
}

logs() {
  local svc=${ARG2:-api}
  local lines=${ARG3:-100}
  remote "docker logs --tail $lines -f ${PROJECT}-${ENV}-${svc}-1"
}

case $ACTION in
  check) check ;;
  deploy) deploy ;;
  seed) seed ;;
  verify-indexes) verify_indexes ;;
  deploy-nginx) deploy_nginx ;;
  setup-ssl) setup_ssl ;;
  status) status ;;
  logs) logs ;;
esac
