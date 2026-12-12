'use strict';

// Секретарь на нейросети: каждая фраза (с колонки или с сайта) уходит модели вместе со списком задач.
// Модель отвечает JSON-ом: что сделать (создать, изменить, отметить, удалить, заметка, подзадачи) и что сказать.
// Действия выполняет этот файл через API Vikunja — модель ничего не трогает напрямую.
// Удаление — только после «да» (как и раньше). Если модель недоступна, работает обычный разбор фраз (skill.js).

const P = require('./parse');
const { extractJson } = require('./llm');

const WD = ['воскресенье', 'понедельник', 'вторник', 'среда', 'четверг', 'пятница', 'суббота'];

// Цвет полосы на Ганте по важности (Vikunja: 1 низкая … 5 «сделать сейчас»)
const PRIORITY_COLORS = { 1: '9aa5b1', 2: 'f2c94c', 3: 'f2994a', 4: 'eb5757', 5: 'b00020' };
const OUR_COLORS = new Set(Object.values(PRIORITY_COLORS));
const PRIORITY_WORDS = { 1: 'низкая', 2: 'средняя', 3: 'высокая', 4: 'срочно', 5: 'сделать сейчас' };
const LABEL_COLORS = ['2f80ed', '27ae60', '9b51e0', 'f2994a', '56ccf2', 'eb5757', '6fcf97', 'bb6bd9'];

function pad(n) { return String(n).padStart(2, '0'); }

function validDate(s, offset) {
  if (!s) return null;
  const d = new Date(s);
  if (Number.isNaN(d.getTime()) || d.getUTCFullYear() < 2000) return null;
  return new Date(d.getTime() + offset * 60000); // местное «сдвинутое» время
}

function fmtLocal(d, withTime) {
  const day = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  return withTime ? `${day} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}` : day;
}

// «2026-12-15» + «18:30» (местное) → сдвинутая Date
function parseLocal(date, time) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(date || '').trim());
  if (!m) return null;
  const t = /^(\d{1,2}):(\d{2})$/.exec(String(time || '').trim());
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], t ? +t[1] : 0, t ? +t[2] : 0));
  return Number.isNaN(d.getTime()) ? null : { date: d, hasTime: Boolean(t) };
}

function stripHtml(html) {
  return String(html || '').replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
}

function describeTask(t, offset) {
  const parts = [`id=${t.id}`, `«${t.title}»`];
  const s = validDate(t.start_date, offset);
  const e = validDate(t.end_date, offset);
  const due = validDate(t.due_date, offset);
  if (s && e) parts.push(`с ${fmtLocal(s, s.getUTCHours() || s.getUTCMinutes())} по ${fmtLocal(e, false)}`);
  else if (due) parts.push(`срок ${fmtLocal(due, true)}`);
  if (t.priority) parts.push(`важность ${t.priority}`);
  if (Array.isArray(t.labels) && t.labels.length) parts.push(`метки: ${t.labels.map((l) => l.title).join(', ')}`);
  if (Array.isArray(t.reminders) && t.reminders.length) parts.push('есть напоминание');
  const subs = t.related_tasks && t.related_tasks.subtask;
  if (Array.isArray(subs) && subs.length) parts.push(`подзадачи: ${subs.map((x) => `id=${x.id} «${x.title}»${x.done ? ' (готово)' : ''}`).join('; ')}`);
  const parent = t.related_tasks && t.related_tasks.parenttask;
  if (Array.isArray(parent) && parent.length) parts.push(`подзадача задачи id=${parent[0].id}`);
  const note = stripHtml(t.description);
  if (note) parts.push(`заметки: ${note.slice(0, 200)}`);
  return `- ${parts.join(', ')}`;
}

function systemPrompt({ now, tasks, labels, offset }) {
  const today = `${fmtLocal(now, true)}, ${WD[now.getUTCDay()]}`;
  const list = tasks.length ? tasks.slice(0, 80).map((t) => describeTask(t, offset)).join('\n') : '(открытых задач нет)';
  const lab = labels.length ? labels.map((l) => l.title).join(', ') : '(пока нет)';
  return `Ты — секретарь Марка, владельца чайного магазина «Чайный Мастер». Ты ведёшь его список задач (с диаграммой Ганта).
Марк говорит голосом или пишет как удобно. Пойми, чего он хочет, и ответь ТОЛЬКО JSON-объектом:
{"actions": [ ...действия... ], "reply": "что сказать Марку"}

Сейчас (Москва): ${today}.

Действия:
{"type":"create", "title":"...", "date":"ГГГГ-ММ-ДД", "time":"ЧЧ:ММ", "end_date":"ГГГГ-ММ-ДД", "remind":"ГГГГ-ММ-ДД ЧЧ:ММ", "priority":1-5, "labels":["..."], "note":"...", "subtasks":["...","..."], "parent_id":id}
{"type":"update", "id":id, "title":"...", "date":"...", "time":"...", "end_date":"...", "remind":"...", "priority":1-5, "labels":["..."]}
{"type":"done", "id":id}
{"type":"delete", "id":id}
{"type":"note", "id":id, "text":"..."}
{"type":"subtasks", "id":id, "items":["...","..."]}
Поля, о которых Марк не говорил, НЕ пиши. Дата — день задачи (начало), end_date — для задач на несколько дней.

Правила:
- Важность: 1 низкая, 2 средняя, 3 высокая/важно, 4 срочно, 5 сделать немедленно.
- Метки — тип задачи (например: закупка, склад, маркетплейсы, сайт, финансы, личное). Используй существующие, если подходят.
- «Напомни …» — create с remind (если время не названо — в 09:00 того дня). Напоминание придёт в Telegram.
- «Разбей / декомпозируй задачу» — subtasks: разумные шаги (3–7), если Марк сам их не перечислил.
- Ссылайся на существующие задачи только по id из списка ниже. Если непонятно, о какой задаче речь, — ничего не делай и переспроси в reply.
- Вопросы («что у меня завтра», «что срочного», «что в заметках») — без действий, ответ в reply по списку ниже: сначала самое важное и просроченное.
- Удалить / убрать / очистить — ВСЕГДА пиши действие delete для каждой такой задачи (для «очисти весь список» — для всех задач из списка). Подтверждение у Марка спросит система сама, ты в reply не спрашивай.
- Учитывай предыдущие реплики разговора: «да», «эту», «её», «ещё одну» относятся к сказанному раньше.
- reply — коротко, по-русски, без смайликов и разметки: ответ прозвучит голосом.
- Не придумывай задачи, которых Марк не просил.

Существующие метки: ${lab}

Открытые задачи:
${list}`;
}

// Поля дат/напоминания задачи из ответа модели (нужен skill.dateFields)
function dateChanges(a, offset, dateFields, current) {
  const ch = {};
  const start = parseLocal(a.date, a.time);
  if (start) {
    let days = null;
    const end = parseLocal(a.end_date);
    if (end) days = Math.round((end.date - P.startOfDay(start.date)) / 86400000) + 1;
    else if (current) {
      // перенос многодневной задачи — длительность сохраняется
      const s0 = validDate(current.start_date, offset);
      const e0 = validDate(current.end_date, offset);
      if (s0 && e0) days = Math.round((P.startOfDay(e0) - P.startOfDay(s0)) / 86400000) + 1;
    }
    const hadReminder = current && Array.isArray(current.reminders) && current.reminders.length > 0;
    Object.assign(ch, dateFields(start, offset, hadReminder && !a.remind, days && days > 1 ? days : null));
  }
  const r = String(a.remind || '').trim().split(/[ T]/);
  const rem = parseLocal(r[0], r[1] || '09:00');
  if (rem) ch.reminders = [{ reminder: P.toUtcIso(rem.date, offset) }];
  return ch;
}

function priorityFields(p, current) {
  const n = Math.round(Number(p));
  if (!(n >= 0 && n <= 5)) return {};
  const ch = { priority: n };
  const color = String((current && current.hex_color) || '').replace('#', '').toLowerCase();
  if (!color || OUR_COLORS.has(color)) ch.hex_color = PRIORITY_COLORS[n] || '';
  return ch;
}

async function ensureLabels(api, names, cache) {
  const ids = [];
  for (const raw of names || []) {
    const name = String(raw).trim().toLowerCase();
    if (!name) continue;
    let l = cache.find((x) => x.title.toLowerCase() === name);
    if (!l) {
      l = await api.createLabel(P.capitalize(name), LABEL_COLORS[cache.length % LABEL_COLORS.length]);
      cache.push(l);
    }
    ids.push(l.id);
  }
  return ids;
}

function noteHtml(before, text) {
  const t = String(text).trim();
  const esc = t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return `${before || ''}<p>${esc ? esc[0].toUpperCase() + esc.slice(1) : ''}</p>`;
}

// Главная функция. Возвращает ответ как handle() или null, если модель недоступна (тогда — обычный разбор).
async function runAgent(said, ctx, { dateFields }) {
  const { api, offset, llm } = ctx;
  const now = P.shiftedNow(offset);
  const [tasks, labels] = await Promise.all([
    api.openTasks(),
    api.labels ? api.labels().catch(() => []) : [],
  ]);
  const labelCache = Array.isArray(labels) ? labels.slice() : [];
  const past = Array.isArray(ctx.history) ? ctx.history.slice(-4) : [];
  const content = await llm.ask([
    { role: 'system', content: systemPrompt({ now, tasks, labels: labelCache, offset }) },
    ...past.flatMap((h) => [{ role: 'user', content: String(h.u || '') }, { role: 'assistant', content: JSON.stringify({ actions: [], reply: String(h.a || '') }) }]),
    { role: 'user', content: String(said).slice(0, 800) },
  ], { timeoutMs: ctx.llmTimeoutMs || 3000 });
  const j = extractJson(content);
  if (!j || (!Array.isArray(j.actions) && typeof j.reply !== 'string')) return null;

  const byId = new Map(tasks.map((t) => [Number(t.id), t]));
  const actions = (Array.isArray(j.actions) ? j.actions : []).slice(0, 100);
  const problems = [];
  let changed = false;
  let pendingDelete = null;
  const pid = await api.defaultProject(ctx.projectId);

  for (const a of actions) {
    try {
      const type = a && a.type;
      const task = byId.get(Number(a.id));
      if (['update', 'done', 'delete', 'note', 'subtasks'].includes(type) && !task) {
        problems.push('не нашла одну из задач');
        continue;
      }
      if (type === 'create') {
        const title = P.capitalize(String(a.title || '').trim()).slice(0, 250);
        if (!title) continue;
        const body = { title, ...dateChanges(a, offset, dateFields, null), ...priorityFields(a.priority, null) };
        if (a.note) body.description = noteHtml('', a.note);
        const parent = a.parent_id ? byId.get(Number(a.parent_id)) : null;
        if (parent && !body.start_date) {
          if (validDate(parent.start_date, offset)) body.start_date = parent.start_date;
          if (validDate(parent.end_date, offset)) body.end_date = parent.end_date;
        }
        const created = await api.createTask((parent && parent.project_id) || pid, body);
        const labelIds = await ensureLabels(api, a.labels, labelCache);
        for (const id of labelIds) await api.addLabel(created.id, id);
        if (parent) await api.addSubtask(parent.id, created.id);
        for (const item of (a.subtasks || []).slice(0, 10)) {
          const sub = await api.createTask((parent && parent.project_id) || pid, {
            title: P.capitalize(String(item).trim()).slice(0, 250),
            start_date: body.start_date, end_date: body.end_date,
          });
          await api.addSubtask(created.id, sub.id);
        }
        byId.set(Number(created.id), { ...created, ...body });
        changed = true;
      } else if (type === 'update') {
        const ch = { ...dateChanges(a, offset, dateFields, task), ...('priority' in a ? priorityFields(a.priority, task) : {}) };
        if (a.title) ch.title = P.capitalize(String(a.title).trim()).slice(0, 250);
        if (Object.keys(ch).length) await api.updateTask(task.id, ch);
        for (const id of await ensureLabels(api, a.labels, labelCache)) {
          if (!(task.labels || []).some((l) => l.id === id)) await api.addLabel(task.id, id);
        }
        changed = true;
      } else if (type === 'done') {
        await api.updateTask(task.id, { done: true });
        changed = true;
      } else if (type === 'delete') {
        pendingDelete = pendingDelete || [];
        pendingDelete.push({ id: task.id, title: task.title });
      } else if (type === 'note') {
        const full = api.getTask ? await api.getTask(task.id) : task;
        await api.updateTask(task.id, { description: noteHtml(full && full.description, a.text || '') });
        changed = true;
      } else if (type === 'subtasks') {
        for (const item of (a.items || []).slice(0, 10)) {
          const sub = await api.createTask(task.project_id || pid, {
            title: P.capitalize(String(item).trim()).slice(0, 250),
            start_date: validDate(task.start_date, offset) ? task.start_date : undefined,
            end_date: validDate(task.end_date, offset) ? task.end_date : undefined,
          });
          await api.addSubtask(task.id, sub.id);
        }
        changed = true;
      }
    } catch (e) {
      problems.push(`ошибка: ${e.message}`);
    }
  }

  let text = String(j.reply || '').trim() || (changed ? 'Готово.' : 'Не поняла, повторите, пожалуйста.');
  const out = { changed };
  if (pendingDelete) {
    const shown = pendingDelete.slice(0, 5).map((x) => `«${x.title}»`).join(', ');
    const names = pendingDelete.length > 5 ? `${shown} и ещё ${pendingDelete.length - 5}` : shown;
    const head = changed && text ? `${text} ` : '';
    text = `${head}Удалить ${pendingDelete.length > 1 ? `задачи (${pendingDelete.length}): ` : ''}${names}? Скажите «да» или «нет».`;
    out.state = { pending: { action: 'delete', id: pendingDelete[0].id, title: names, ids: pendingDelete.map((x) => x.id) } };
  }
  if (problems.length) text += ` (Не всё получилось: ${[...new Set(problems)].join('; ')}.)`;
  out.text = text;
  return out;
}

// Раз в минуту (вместе с напоминаниями): задачам, которым важность поставили на сайте, — цвет по важности
async function syncPriorityColors(api, tasks) {
  let n = 0;
  for (const t of tasks || []) {
    const want = PRIORITY_COLORS[t.priority] || '';
    const color = String(t.hex_color || '').replace('#', '').toLowerCase();
    if (color === want) continue;
    if (color && !OUR_COLORS.has(color)) continue; // цвет выбран вручную — не трогаем
    if (!want && !color) continue;
    await api.updateTask(t.id, { hex_color: want });
    n++;
  }
  return n;
}

module.exports = { runAgent, systemPrompt, syncPriorityColors, PRIORITY_COLORS, PRIORITY_WORDS, parseLocal, dateChanges };
