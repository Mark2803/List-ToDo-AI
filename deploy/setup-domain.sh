#!/usr/bin/env bash
# Добавляет поддомен в HestiaCP, выпускает SSL и направляет его на Vikunja и посредника Алисы.
set -euo pipefail

HUSER="${HUSER:-ivanc1539}"
DOMAIN="${DOMAIN:-todo.tea-master-team.ru}"
HERE="$(cd "$(dirname "$0")" && pwd)"
TPL_DIR=/usr/local/hestia/data/templates/web/nginx
export PATH="$PATH:/usr/local/hestia/bin"

[ "$(id -u)" -eq 0 ] || { echo "Запустите от root"; exit 1; }

echo "==> Шаблон nginx"
install -m 644 "$HERE/nginx/vikunja.tpl"  "$TPL_DIR/vikunja.tpl"
install -m 644 "$HERE/nginx/vikunja.stpl" "$TPL_DIR/vikunja.stpl"

if ! v-list-web-domain "$HUSER" "$DOMAIN" >/dev/null 2>&1; then
  echo "==> Добавляю домен $DOMAIN пользователю $HUSER"
  v-add-web-domain "$HUSER" "$DOMAIN"
fi
# у поддомена нет записи www.todo..., убираем алиас, иначе SSL не выпустится
v-delete-web-domain-alias "$HUSER" "$DOMAIN" "www.$DOMAIN" no 2>/dev/null || true

if ! v-list-web-domain "$HUSER" "$DOMAIN" json | grep -q '"SSL": *"yes"'; then
  echo "==> Выпускаю SSL Let's Encrypt"
  v-add-letsencrypt-domain "$HUSER" "$DOMAIN" || {
    echo "SSL не выпустился. Проверьте, что запись todo уже видна: nslookup $DOMAIN"; exit 1; }
fi

echo "==> Включаю шаблон vikunja и HTTPS-редирект"
v-change-web-domain-proxy-tpl "$HUSER" "$DOMAIN" vikunja
v-add-web-domain-ssl-force "$HUSER" "$DOMAIN" 2>/dev/null || true

sleep 1
code="$(curl -s -o /dev/null -w '%{http_code}' "https://$DOMAIN/api/v1/info" || true)"
echo "Ответ https://$DOMAIN/api/v1/info: $code"
[ "$code" = "200" ] && echo "ГОТОВО: откройте https://$DOMAIN в браузере"
