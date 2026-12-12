#!/usr/bin/env bash
# Закрывает регистрацию новых пользователей в Vikunja (после того как вы создали свой аккаунт).
set -euo pipefail
sed -i 's/^\(\s*enableregistration:\).*/\1 false/' /etc/vikunja/config.yml
systemctl restart vikunja
grep enableregistration /etc/vikunja/config.yml
echo "ГОТОВО: регистрация закрыта"
