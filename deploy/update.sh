#!/usr/bin/env bash
# Забирает свежий код с GitHub и перезапускает посредника Алисы.
set -euo pipefail
cd "$(dirname "$0")/.."
git pull --ff-only
systemctl restart alice-bridge
echo "ГОТОВО: обновлено"
