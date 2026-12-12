# List-ToDo-AI — инструкция для работы с кодом

Список задач с диаграммой Ганта и голосовым управлением через Алису для Марка («Чайный Мастер»). Марк не программист: объяснять просто, по-русски.

- **Решение Марка (12.12.2026):** готовая Vikunja со своим видом и своим входом на отдельном поддомене https://todo.tea-master-team.ru/. В админке сайта («Менеджмент») — только карточка-ссылка (`MANAGEMENT_TOOLS` в TeaMarketV2, ветка `рефакторинг`); PIN-токен туда не передаётся.
- **Vikunja:** бинарник `/usr/local/bin/vikunja`, служба `vikunja`, `127.0.0.1:3456`, SQLite `/var/lib/vikunja/vikunja.db`, настройки `/etc/vikunja/config.yml` (регистрация закрыта после создания аккаунта Марка).
- **alice-bridge/** — посредник навыка Алисы: Node 22 без библиотек, служба `alice-bridge`, `127.0.0.1:3500`, снаружи `https://todo.tea-master-team.ru/alice/<ALICE_SECRET>`. Секреты — `/etc/list-todo-ai/alice.env` (токен Vikunja `tk_…`, секрет вебхука). Яндекс ждёт ответ не дольше 4,5 с. Навык приватный.
- **nginx:** веб-домен в HestiaCP (пользователь `ivanc1539`) с шаблоном прокси `vikunja` (`deploy/nginx/vikunja.tpl/.stpl` → `/usr/local/hestia/data/templates/web/nginx/`): `/alice/` → 3500, остальное → 3456. SSL — Let's Encrypt через Hestia.
- **Проект «Чайный мастер»** (решение Марка 12.12.2026) — единственный рабочий проект; Алиса добавляет задачи туда (`VIKUNJA_PROJECT_ID` в alice.env, ставит `deploy/upgrade.sh` через `alice-bridge/src/setup-project.js`), Гант — первая вкладка.
- **Напоминания → Telegram** (решение Марка): посредник раз в минуту читает открытые задачи и шлёт пришедшие напоминания через бота админки магазина (`TELEGRAM_BOT_TOKEN`, `TELEGRAM_API_BASE_URL` — посредник Cloudflare, сервер не видит api.telegram.org) в чат заказов (`admin_order_alert_settings.telegram_chat_id`). Отправленные — `/var/lib/alice-bridge/sent.json`.
- **Оформление** — `branding/` (логотип, значок, стили), подключается nginx (`sub_filter`) и `service.customlogourl`; Vikunja не форкаем (решение: пересборка на сервере с 1 ГБ памяти и перенос обновлений — дорого).
- **Сервер:** 1 ГБ памяти (свободно ~300 МБ), 4 ГБ диска — не добавлять тяжёлого (Docker, отдельные базы).
- **Репозиторий публичный** — токены, пароли, адрес сервера не класть.
- Тесты: `cd alice-bridge && node --test test/*.test.js` — перед каждым коммитом.
