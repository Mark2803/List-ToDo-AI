#!/usr/bin/env bash
# Обновление после «git pull»: посредник Алисы, проект «Чайный мастер», напоминания в Telegram, оформление.
# Запуск под root:  cd /opt/list-todo-ai && git pull && bash deploy/upgrade.sh
# Повторный запуск безопасен.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ENV_FILE=/etc/list-todo-ai/alice.env
[ "$(id -u)" -eq 0 ] || { echo "Запустите от root"; exit 1; }

echo; echo "=== 1/5 Автотесты посредника ==="
T="$(cd "$HERE/../alice-bridge" && node --test test/*.test.js 2>&1 || true)"
echo "$T" | grep -E '^# (pass|fail)'
echo "$T" | grep -qE '^# fail 0$' || { echo "Тесты не прошли — ничего не меняю. Пришлите этот вывод."; exit 1; }

echo; echo "=== 2/5 Проект «Чайный мастер» ==="
OUT="$(set -a; . "$ENV_FILE"; set +a; cd "$HERE/../alice-bridge" && node src/setup-project.js)"
echo "$OUT" | grep -v '^PROJECT_ID='
PID="$(echo "$OUT" | grep '^PROJECT_ID=' | cut -d= -f2)"
if [ -n "$PID" ]; then
  if grep -q '^VIKUNJA_PROJECT_ID=' "$ENV_FILE"; then sed -i "s/^VIKUNJA_PROJECT_ID=.*/VIKUNJA_PROJECT_ID=$PID/" "$ENV_FILE"; else echo "VIKUNJA_PROJECT_ID=$PID" >> "$ENV_FILE"; fi
  echo "Алиса добавляет задачи в проект №$PID"
fi

echo; echo "=== 3/5 Напоминания в Telegram ==="
if grep -q '^TELEGRAM_CHAT_ID=.' "$ENV_FILE"; then echo "Уже настроены (сменить чат: TG_CHAT=номер bash deploy/setup-telegram.sh)"
else bash "$HERE/setup-telegram.sh" || echo "(напоминания в Telegram не настроены — остальное работает)"; fi

echo; echo "=== 4/5 Посредник Алисы ==="
bash "$HERE/install-alice.sh" | grep -v 'alice/' || true
sleep 2
journalctl -u alice-bridge -n 3 --no-pager -o cat | grep -i 'напомин' || true

echo; echo "=== 5/5 Оформление «Чайный Мастер» ==="
bash "$HERE/apply-branding.sh"

echo; echo "=== Проверка ==="
bash "$HERE/check.sh"
echo; echo "Всё готово."
