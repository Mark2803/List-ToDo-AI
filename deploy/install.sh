#!/usr/bin/env bash
# Первая установка одним запуском: Vikunja как служба + поддомен в Hestia с SSL.
# Запускать под root:  bash /opt/list-todo-ai/deploy/install.sh
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
bash "$HERE/install-vikunja.sh"
bash "$HERE/setup-domain.sh"
echo
echo "Дальше: откройте https://${DOMAIN:-todo.tea-master-team.ru} и зарегистрируйтесь,"
echo "затем выполните: bash $HERE/close-registration.sh"
