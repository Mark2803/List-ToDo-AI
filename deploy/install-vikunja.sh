#!/usr/bin/env bash
# Устанавливает Vikunja (один бинарник + SQLite) как службу systemd.
# Повторный запуск безопасен: обновляет бинарник, конфиг и данные не трогает.
set -euo pipefail

VERSION="${VIKUNJA_VERSION:-2.8.0}"
DOMAIN="${DOMAIN:-todo.tea-master-team.ru}"

[ "$(id -u)" -eq 0 ] || { echo "Запустите от root"; exit 1; }

echo "==> Скачиваю Vikunja ${VERSION}"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
# С версии 2.x папка называется v2.8.0, раньше — 2.8.0; пробуем обе
OK=""
for URL in "https://dl.vikunja.io/vikunja/v${VERSION}/vikunja-v${VERSION}-linux-amd64-full.zip" \
           "https://dl.vikunja.io/vikunja/${VERSION}/vikunja-v${VERSION}-linux-amd64-full.zip"; do
  if curl -fsSL "$URL" -o "$TMP/vikunja.zip"; then OK=1; break; fi
done
if [ -z "$OK" ]; then
  echo "Не удалось скачать Vikunja ${VERSION}"
  echo "Посмотрите номер последней версии на https://dl.vikunja.io/vikunja/ и запустите:"
  echo "  VIKUNJA_VERSION=X.Y.Z bash deploy/install-vikunja.sh"
  exit 1
fi
python3 -m zipfile -e "$TMP/vikunja.zip" "$TMP/x"
BIN="$(find "$TMP/x" -maxdepth 2 -type f -name 'vikunja-*-linux-amd64' | head -n1)"
[ -n "$BIN" ] || { echo "В архиве не найден бинарник"; exit 1; }
# Проверка контрольной суммы из архива: файл скачался целиком и не подменён
if [ -f "$BIN.sha256" ]; then
  WANT="$(grep -oE '[0-9a-f]{64}' "$BIN.sha256" | head -n1)"
  HAVE="$(sha256sum "$BIN" | cut -d' ' -f1)"
  [ "$WANT" = "$HAVE" ] || { echo "Контрольная сумма не совпала"; exit 1; }
  echo "==> Контрольная сумма совпала"
fi

echo "==> Пользователь и папки"
id vikunja >/dev/null 2>&1 || useradd --system --home-dir /var/lib/vikunja --shell /usr/sbin/nologin vikunja
install -d -o vikunja -g vikunja -m 750 /var/lib/vikunja /var/lib/vikunja/files
install -d -m 755 /etc/vikunja

systemctl stop vikunja 2>/dev/null || true
install -m 755 "$BIN" /usr/local/bin/vikunja

if [ ! -f /etc/vikunja/config.yml ]; then
  echo "==> Создаю /etc/vikunja/config.yml"
  SECRET="$(openssl rand -hex 32)"
  cat > /etc/vikunja/config.yml <<CONF
service:
  publicurl: "https://${DOMAIN}/"
  interface: "127.0.0.1:3456"
  secret: "${SECRET}"
  enableregistration: true
  timezone: "Europe/Moscow"
database:
  type: "sqlite"
  path: "/var/lib/vikunja/vikunja.db"
files:
  basepath: "/var/lib/vikunja/files"
CONF
  chown root:vikunja /etc/vikunja/config.yml
  chmod 640 /etc/vikunja/config.yml
else
  echo "==> Конфиг уже есть, не трогаю"
fi

echo "==> Служба systemd"
cat > /etc/systemd/system/vikunja.service <<'UNIT'
[Unit]
Description=Vikunja to-do
After=network.target

[Service]
Type=simple
User=vikunja
Group=vikunja
WorkingDirectory=/var/lib/vikunja
ExecStart=/usr/local/bin/vikunja
Restart=on-failure
RestartSec=5
MemoryMax=250M
NoNewPrivileges=true
ProtectSystem=strict
ReadWritePaths=/var/lib/vikunja
PrivateTmp=true

[Install]
WantedBy=multi-user.target
UNIT

systemctl daemon-reload
systemctl enable --now vikunja
sleep 3
if curl -fsS http://127.0.0.1:3456/api/v1/info >/dev/null; then
  echo "ГОТОВО: Vikunja работает на 127.0.0.1:3456"
else
  echo "Vikunja не ответила. Пришлите вывод: journalctl -u vikunja -n 30 --no-pager"
  exit 1
fi
