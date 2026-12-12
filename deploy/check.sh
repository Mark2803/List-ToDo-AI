#!/usr/bin/env bash
# Проверка: службы, оформление, задачи проекта с датами (видны ли на Ганте), Telegram, адрес навыка.
# Ничего не меняет. Запуск под root: bash /opt/list-todo-ai/deploy/check.sh
set -uo pipefail
ENV_FILE=/etc/list-todo-ai/alice.env
DOMAIN="${DOMAIN:-todo.tea-master-team.ru}"
echo "Службы: vikunja=$(systemctl is-active vikunja), alice-bridge=$(systemctl is-active alice-bridge)"
page=$(curl -fsS "https://$DOMAIN/" || true)
grep -q 'branding/brand.js' <<<"$page" && echo "Оформление: подключено" || echo "Оформление: НЕ подключено"
grep -q '^TELEGRAM_CHAT_ID=.' "$ENV_FILE" && echo "Напоминания в Telegram: настроены" || echo "Напоминания в Telegram: не настроены"
( set -a; . "$ENV_FILE"; set +a
  node -e '
    const h = { Authorization: "Bearer " + process.env.VIKUNJA_TOKEN };
    const base = (process.env.VIKUNJA_URL || "http://127.0.0.1:3456") + "/api/v1";
    const loc = (s) => !s || s.startsWith("0001") ? "—" : new Date(Date.parse(s) + 3 * 3600e3).toISOString().slice(0, 16).replace("T", " ");
    (async () => {
      const projects = await (await fetch(base + "/projects", { headers: h })).json();
      const name = Object.fromEntries(projects.map((p) => [p.id, p.title]));
      const tasks = await (await fetch(base + "/tasks?per_page=250&filter=" + encodeURIComponent("done = false"), { headers: h })).json();
      console.log("Открытые задачи (" + tasks.length + "), проект Алисы №" + (process.env.VIKUNJA_PROJECT_ID || "—") + ":");
      for (const t of tasks) console.log("  • " + t.title + "  [" + (name[t.project_id] || t.project_id) + "]  начало " + loc(t.start_date) + ", конец " + loc(t.end_date) + (t.start_date && !t.start_date.startsWith("0001") ? "" : "  ← без дат, на Ганте не видна"));
    })().catch((e) => console.log("Не удалось прочитать задачи: " + e.message));
  '
  echo "Адрес навыка для проверки с компьютера: https://$DOMAIN/alice/$ALICE_SECRET"
)
