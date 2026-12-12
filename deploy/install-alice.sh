#!/usr/bin/env bash
# Запускает посредника для Алисы как службу systemd (порт 127.0.0.1:3500).
# Секреты хранятся на сервере в /etc/list-todo-ai/alice.env, в GitHub они не попадают.
set -euo pipefail

APP_DIR="$(cd "$(dirname "$0")/.." && pwd)/alice-bridge"
ENV_FILE=/etc/list-todo-ai/alice.env
DOMAIN="${DOMAIN:-todo.tea-master-team.ru}"

[ "$(id -u)" -eq 0 ] || { echo "Запустите от root"; exit 1; }
NODE="$(command -v node || true)"
[ -n "$NODE" ] || { echo "Не найден node"; exit 1; }
case "$NODE" in /root/*) echo "node лежит в /root ($NODE), служба не сможет его запустить. Пришлите этот вывод."; exit 1;; esac

id alicebot >/dev/null 2>&1 || useradd --system --no-create-home --shell /usr/sbin/nologin alicebot
install -d -m 750 -o root -g alicebot /etc/list-todo-ai

if [ ! -f "$ENV_FILE" ]; then
  read -rsp "Вставьте API-токен Vikunja (начинается с tk_) и нажмите Enter: " TOKEN; echo
  [ -n "$TOKEN" ] || { echo "Токен пустой"; exit 1; }
  SECRET="$(openssl rand -hex 16)"
  umask 027
  cat > "$ENV_FILE" <<CONF
VIKUNJA_URL=http://127.0.0.1:3456
VIKUNJA_TOKEN=${TOKEN}
ALICE_SECRET=${SECRET}
TZ_OFFSET_MINUTES=180
PORT=3500
CONF
  chown root:alicebot "$ENV_FILE"
fi

cat > /etc/systemd/system/alice-bridge.service <<UNIT
[Unit]
Description=Alice skill bridge for Vikunja
After=network.target vikunja.service

[Service]
Type=simple
User=alicebot
EnvironmentFile=${ENV_FILE}
WorkingDirectory=${APP_DIR}
ExecStart=${NODE} ${APP_DIR}/src/server.js
Restart=on-failure
RestartSec=5
MemoryMax=80M
NoNewPrivileges=true
ProtectSystem=strict
PrivateTmp=true
# Здесь посредник помнит, какие напоминания уже отправил в Telegram
StateDirectory=alice-bridge

[Install]
WantedBy=multi-user.target
UNIT

systemctl daemon-reload
systemctl enable alice-bridge >/dev/null 2>&1
systemctl restart alice-bridge
sleep 2
if curl -fsS http://127.0.0.1:3500/alice/health >/dev/null; then
  SECRET="$(grep '^ALICE_SECRET=' "$ENV_FILE" | cut -d= -f2)"
  echo "ГОТОВО. Адрес для Яндекс Диалогов (Webhook URL):"
  echo "  https://${DOMAIN}/alice/${SECRET}"
else
  echo "Посредник не запустился. Пришлите вывод: journalctl -u alice-bridge -n 30 --no-pager"
  exit 1
fi
