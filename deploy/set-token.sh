#!/usr/bin/env bash
# Заменяет токен Vikunja у посредника Алисы (если токен истёк или вставился с ошибкой).
# Лишние символы отбрасываются, токен сначала проверяется в Vikunja и сохраняется, только если подошёл.
set -euo pipefail
read -rp "Вставьте токен Vikunja (tk_...): " RAW
T="$(printf %s "$RAW" | grep -oE 'tk_[A-Za-z0-9_-]+' | head -1 || true)"
C="$(curl -s -o /dev/null -w '%{http_code}' -H "Authorization: Bearer $T" http://127.0.0.1:3456/api/v1/projects)"
if [ "$C" = 200 ]; then
  sed -i "s|^VIKUNJA_TOKEN=.*|VIKUNJA_TOKEN=$T|" /etc/list-todo-ai/alice.env
  systemctl restart alice-bridge
  echo "ГОТОВО: токен принят"
else
  echo "Токен не подошёл (код $C), скопируйте его ещё раз"; exit 1
fi
