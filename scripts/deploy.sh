#!/usr/bin/env bash
# deploy.sh — pull, build and restart the app on the production server.
#
# Run as administrator@192.168.1.91, from anywhere (also over a one-off SSH):
#   ssh administrator@192.168.1.91 /var/www/html/wordpress/app-frontend/scripts/deploy.sh [all|state|app]
#
#   all   (default) home-control-services and the Next.js app
#   state home-control-services only (hca-state)
#   app   Next.js app only (hca-next)
#
# Stops at the first failure, so a service is only restarted after its build
# succeeds. A one-off SSH command gets no login shell, so this loads nvm itself
# to find npm and pm2.
#
# The body is a function called on the last line: bash reads all of it before
# running, so the `git pull` below can safely update this very file.

main() {
  set -euo pipefail

  local target="${1:-all}"
  case "$target" in
    all|state|app) ;;
    *) echo "usage: $0 [all|state|app]" >&2; exit 2 ;;
  esac

  local app_dir="/var/www/html/wordpress/app-frontend"

  export NVM_DIR="${NVM_DIR:-$HOME/.nvm}"
  if [[ -s "$NVM_DIR/nvm.sh" ]]; then
    # shellcheck source=/dev/null
    . "$NVM_DIR/nvm.sh"
  fi
  command -v npm >/dev/null || { echo "npm not found (is nvm installed at $NVM_DIR?)" >&2; exit 1; }
  command -v pm2 >/dev/null || { echo "pm2 not found" >&2; exit 1; }

  cd "$app_dir"
  echo "==> git pull"
  git pull --ff-only
  echo "    now at $(git log --oneline -1)"

  if [[ "$target" == all || "$target" == state ]]; then
    echo "==> home-control-services: build"
    (cd home-control-services && npm run build)
    echo "==> restart hca-state"
    pm2 restart hca-state --update-env >/dev/null
  fi

  if [[ "$target" == all || "$target" == app ]]; then
    echo "==> next-app: build"
    (cd next-app && npm run build)
    echo "==> restart hca-next"
    pm2 restart hca-next --update-env >/dev/null
  fi

  echo "==> status"
  pm2 jlist | node -e '
    const want = new Set(["hca-state", "hca-next"]);
    for (const p of JSON.parse(require("fs").readFileSync(0, "utf8")))
      if (want.has(p.name)) console.log(`    ${p.name}: ${p.pm2_env.status}, restarts ${p.pm2_env.restart_time}`);
  '
  echo "==> deployed ($target)"
}

main "$@"; exit
