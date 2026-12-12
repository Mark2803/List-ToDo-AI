#!/usr/bin/env bash
# Оформление «Чайный Мастер» поверх Vikunja: свой логотип и значок, без лам и «При поддержке Vikunja».
# Сама Vikunja не меняется: логотип — настройкой customlogourl, остальное — стилями, которые вставляет nginx.
# Повторный запуск безопасен.
set -euo pipefail
HUSER="${HUSER:-ivanc1539}"
DOMAIN="${DOMAIN:-todo.tea-master-team.ru}"
HERE="$(cd "$(dirname "$0")" && pwd)"
CFG=/etc/vikunja/config.yml
export PATH="$PATH:/usr/local/hestia/bin"
[ "$(id -u)" -eq 0 ] || { echo "Запустите от root"; exit 1; }

echo "==> Логотип в настройках Vikunja"
set_key() { # set_key ключ значение — строка внутри блока service:
  if grep -qE "^\s+$1:" "$CFG"; then sed -i -E "s|^(\s+$1:).*|\1 $2|" "$CFG"
  else sed -i -E "s|^service:\s*$|service:\n  $1: $2|" "$CFG"; fi
}
set_key customlogourl '"/branding/logo-light.svg"'
set_key customlogourldark '"/branding/logo-dark.svg"'
set_key allowiconchanges 'false'
grep -E 'customlogourl|allowiconchanges' "$CFG"

echo "==> Шаблон nginx со стилями"
install -m 644 "$HERE/nginx/vikunja.tpl"  /usr/local/hestia/data/templates/web/nginx/vikunja.tpl
install -m 644 "$HERE/nginx/vikunja.stpl" /usr/local/hestia/data/templates/web/nginx/vikunja.stpl
chmod 755 /opt/list-todo-ai /opt/list-todo-ai/branding
v-change-web-domain-proxy-tpl "$HUSER" "$DOMAIN" vikunja
nginx -t

systemctl restart vikunja
sleep 3
curl -fsS "https://$DOMAIN/" | grep -q 'branding/brand.css' && echo "ГОТОВО: обновите страницу (Ctrl+F5)" || { echo "Стили не вставились, пришлите вывод этой команды"; exit 1; }
