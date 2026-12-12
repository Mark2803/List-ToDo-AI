#!/usr/bin/env bash
# Напоминания Vikunja → Telegram через бота админки магазина.
# Берёт из настроек сайта: токен бота и адрес посредника (backend/.env), чат — тот же, куда приходят заказы
# (таблица admin_order_alert_settings). Ничего секретного на экран не выводит. Повторный запуск безопасен.
# Свой чат вместо чата заказов:  TG_CHAT=123456789 bash deploy/setup-telegram.sh
set -euo pipefail
SITE_ENV=/home/ivanc1539/tea-market-v2/backend/.env
ENV_FILE=/etc/list-todo-ai/alice.env
[ "$(id -u)" -eq 0 ] || { echo "Запустите от root"; exit 1; }
[ -f "$SITE_ENV" ] || { echo "Не найден $SITE_ENV"; exit 1; }

val() { grep -E "^$1=" "$SITE_ENV" | head -1 | cut -d= -f2- | sed -e 's/^"//' -e 's/"$//' -e "s/^'//" -e "s/'$//"; }
TOKEN="$(val TELEGRAM_BOT_TOKEN)"
BASE="$(val TELEGRAM_API_BASE_URL)"; BASE="${BASE:-https://api.telegram.org}"
[ -n "$TOKEN" ] || { echo "В настройках сайта нет TELEGRAM_BOT_TOKEN"; exit 1; }

CHAT="${TG_CHAT:-}"
if [ -z "$CHAT" ]; then
  DB="$(val DATABASE_URL)"
  CHAT="$(psql "${DB%%\?*}" -X -q -t -A -c "SELECT telegram_chat_id FROM admin_order_alert_settings WHERE id = 1" 2>/dev/null | tr -d '[:space:]' || true)"
fi
[ -n "$CHAT" ] || { echo "Чат не найден: в админке магазина не задан чат Telegram. Запустите так: TG_CHAT=номер_чата bash $0"; exit 1; }

setvar() { # setvar ИМЯ значение — заменить строку или дописать
  if grep -q "^$1=" "$ENV_FILE"; then
    V="$2" awk -v k="$1" 'BEGIN{FS=OFS="="} $1==k {print k "=" ENVIRON["V"]; next} {print}' "$ENV_FILE" > "$ENV_FILE.new" && cat "$ENV_FILE.new" > "$ENV_FILE" && rm -f "$ENV_FILE.new"
  else
    printf '%s=%s\n' "$1" "$2" >> "$ENV_FILE"
  fi
}
setvar TELEGRAM_BOT_TOKEN "$TOKEN"
setvar TELEGRAM_API_BASE_URL "$BASE"
setvar TELEGRAM_CHAT_ID "$CHAT"

CODE="$(curl -s -o /dev/null -w '%{http_code}' -X POST "$BASE/bot$TOKEN/sendMessage" \
  -H 'Content-Type: application/json' \
  --data "{\"chat_id\":\"$CHAT\",\"text\":\"✅ Напоминания из списка задач (todo.tea-master-team.ru) будут приходить сюда.\"}")"
if [ "$CODE" = 200 ]; then echo "ГОТОВО: проверочное сообщение отправлено в Telegram"; else echo "Telegram ответил $CODE — сообщение не дошло (настройки всё равно сохранены)"; fi
