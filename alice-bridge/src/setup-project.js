'use strict';

// Разовая настройка Vikunja под «Чайный Мастер» (повторный запуск безопасен):
// 1) проект «Чайный мастер» (создаётся, если его нет);
// 2) в нём диаграмма Ганта — первая вкладка (открывается сразу);
// 3) открытые задачи из «Входящих» переносятся в него.
// Печатает номер проекта последней строкой: PROJECT_ID=…
// Запуск: node src/setup-project.js  (переменные VIKUNJA_URL и VIKUNJA_TOKEN — из /etc/list-todo-ai/alice.env)
const { Vikunja } = require('./vikunja');

const TITLE = process.env.PROJECT_TITLE || 'Чайный мастер';
const INBOX = new Set(['inbox', 'входящие']);
const NO_RIGHTS = 'У ключа tk_… не хватает прав: в Vikunja → Настройки → API-токены создайте новый ключ со всеми правами и запустите bash deploy/set-token.sh.';

async function setupProject(api, log = console) {
  const projects = (await api.call('GET', '/projects')) || [];
  let project = projects.find((p) => p.id > 0 && String(p.title).trim().toLowerCase() === TITLE.toLowerCase());
  if (project) log.log(`Проект «${project.title}» уже есть (№${project.id})`);
  else {
    project = await api.call('PUT', '/projects', { title: TITLE });
    log.log(`Создан проект «${project.title}» (№${project.id})`);
  }

  try {
    const views = (await api.call('GET', `/projects/${project.id}/views`)) || [];
    const gantt = views.find((v) => v.view_kind === 'gantt');
    const minPos = Math.min(...views.map((v) => Number(v.position) || 0));
    if (gantt && views.some((v) => v.id !== gantt.id && (Number(v.position) || 0) <= (Number(gantt.position) || 0))) {
      await api.call('POST', `/projects/${project.id}/views/${gantt.id}`, { ...gantt, position: minPos - 100 });
      log.log('Диаграмма Ганта теперь первая вкладка проекта');
    } else if (gantt) log.log('Диаграмма Ганта уже первая вкладка');
    else log.log('Вкладки Ганта в проекте нет — добавьте её в настройках проекта («Виды»)');
  } catch (err) {
    log.log(`Не удалось поменять порядок вкладок (${err.status || err.message}). Это не мешает работе; Гант можно открыть вкладкой «Гант».`);
  }

  const inboxIds = projects.filter((p) => p.id > 0 && INBOX.has(String(p.title).trim().toLowerCase())).map((p) => p.id);
  let moved = 0;
  if (inboxIds.length) {
    for (const t of await api.openTasks()) {
      if (inboxIds.includes(t.project_id)) {
        await api.updateTask(t.id, { project_id: project.id });
        moved++;
      }
    }
  }
  log.log(`Перенесено задач из «Входящих»: ${moved}`);

  // 4) Готовые фильтры в меню слева: сортировка по важности, потом по сроку
  const FILTERS = [
    ['Срочные', 'done = false && priority >= 4'],
    ['Важные', 'done = false && priority >= 3'],
    ['Просроченные', 'done = false && due_date < now'],
    ['На неделю', 'done = false && due_date < now+7d'],
  ];
  for (const [title, filter] of FILTERS) {
    if (projects.some((p) => p.id < 0 && String(p.title).trim() === title)) { log.log(`Фильтр «${title}» уже есть`); continue; }
    try {
      await api.createFilter(title, filter);
      log.log(`Создан фильтр «${title}»`);
    } catch (err) {
      log.log(`Фильтр «${title}» создать не удалось (${err.status || err.message}). ${err.status === 401 || err.status === 403 ? NO_RIGHTS : ''}`);
    }
  }

  // 5) Проверка, что у ключа посредника есть права на метки и подзадачи (нужны секретарю)
  try {
    await api.labels();
    log.log('Метки: доступ есть');
  } catch (err) {
    log.log(`Метки недоступны (${err.status || err.message}). ${NO_RIGHTS}`);
  }
  return project.id;
}

if (require.main === module) {
  const api = new Vikunja({ baseUrl: process.env.VIKUNJA_URL || 'http://127.0.0.1:3456', token: process.env.VIKUNJA_TOKEN || '', timeoutMs: 10000 });
  setupProject(api)
    .then((id) => console.log(`PROJECT_ID=${id}`))
    .catch((err) => { console.error(`Ошибка: ${err.message}`); process.exit(1); });
}

module.exports = { setupProject };
