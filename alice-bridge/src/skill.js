'use strict';

const P = require('./parse');
const { runAgent } = require('./agent');

const MONTHS = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
const WD = ['в воскресенье', 'в понедельник', 'во вторник', 'в среду', 'в четверг', 'в пятницу', 'в субботу'];
const YES = new Set(['да', 'удали', 'удаляй', 'подтверждаю', 'давай', 'конечно', 'ага']);

const HELP = 'Я веду ваш список задач. Скажите, например: «добавь задачу купить молоко на завтра», '
  + '«напомни позвонить маме в пятницу в 18:00», «что у меня сегодня», «выполнил купить молоко», '
  + '«перенеси отчёт на понедельник», «удали задачу отчёт». Заметки: «добавь заметку к задаче купить чай: взять улун» '
  + 'и «прочитай заметки к задаче купить чай». '
  + 'Подзадачи: «задачу купить пельмени раздели на подзадачи сходить в магазин и купить сметану», «какие подзадачи у задачи купить пельмени».';
const NO = new Set(['нет', 'отмена', 'отмени', 'не', 'стоп', 'не надо']);

function escapeHtml(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// Описание задачи в Vikunja — HTML. Превращаем в строки обычного текста.
function notesFromHtml(html) {
  return String(html || '')
    .replace(/<\s*br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6]|blockquote|pre)>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')
    .split('\n').map((l) => l.trim()).filter(Boolean);
}

function validDate(s) {
  return s && new Date(s).getUTCFullYear() > 2000 ? s : undefined;
}

async function addSubtasks(api, ctx, parent, items) {
  const pid = parent.project_id || await api.defaultProject(ctx.projectId);
  const made = [];
  for (const item of items) {
    const title = P.capitalize(item);
    const child = await api.createTask(pid, {
      title,
      start_date: validDate(parent.start_date),
      end_date: validDate(parent.end_date),
    });
    await api.addSubtask(parent.id, child.id);
    made.push(`«${title}»`);
  }
  const word = made.length === 1 ? 'подзадачу' : 'подзадачи';
  return { text: `Добавила к «${parent.title}» ${word}: ${made.join(', ')}.`, changed: true };
}

async function addNote(api, task, note) {
  const full = api.getTask ? await api.getTask(task.id) : ((await api.openTasks()).find((t) => t.id === task.id) || task);
  const before = (full && full.description) || '';
  const text = note.trim();
  await api.updateTask(task.id, { description: `${before}<p>${escapeHtml(text[0].toUpperCase() + text.slice(1))}</p>` });
  return { text: `Записала заметку к «${task.title}».`, changed: true };
}

function parseVikunjaDate(s, offset) {
  if (!s) return null;
  const d = new Date(s);
  if (Number.isNaN(d.getTime()) || d.getUTCFullYear() < 2000) return null;
  return new Date(d.getTime() + offset * 60000); // в сдвинутое местное время
}

function sameDay(a, b) {
  return a.getUTCFullYear() === b.getUTCFullYear() && a.getUTCMonth() === b.getUTCMonth() && a.getUTCDate() === b.getUTCDate();
}

function sayDay(d, now) {
  const today = P.startOfDay(now);
  const diff = Math.round((P.startOfDay(d) - today) / 86400000);
  if (diff === 0) return 'сегодня';
  if (diff === 1) return 'завтра';
  if (diff === 2) return 'послезавтра';
  const base = `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
  return diff > 0 && diff < 7 ? `${WD[d.getUTCDay()]}, ${base}` : base;
}

// «на завтра», «в пятницу, 18 декабря в 18:00», «на 25 декабря»
function onWhen(when, now) {
  const w = sayWhen(when, now);
  return /^во? /.test(w) ? w : `на ${w}`;
}

function sayWhen(when, now) {
  const day = sayDay(when.date, now);
  if (!when.hasTime) return day;
  const hh = String(when.date.getUTCHours()).padStart(2, '0');
  const mm = String(when.date.getUTCMinutes()).padStart(2, '0');
  return `${day} в ${hh}:${mm}`;
}

// Поля дат задачи: срок, начало и конец (для диаграммы Ганта) и напоминание
function dateFields(when, offset, withReminder, durationDays) {
  if (!when) return {};
  const d = when.date;
  let start; let end; let due;
  if (durationDays && durationDays > 1) {
    // Многодневная задача: полоса на Ганте с этого дня на N дней
    start = P.startOfDay(d);
    end = new Date(start.getTime() + durationDays * 86400000 - 60000);
    due = end;
  } else if (when.hasTime) {
    start = d;
    end = new Date(d.getTime() + 3600000);
    due = d;
  } else {
    start = P.startOfDay(d);
    end = new Date(start.getTime() + 86400000 - 60000); // 23:59
    due = end;
  }
  const fields = {
    due_date: P.toUtcIso(due, offset),
    start_date: P.toUtcIso(start, offset),
    end_date: P.toUtcIso(end, offset),
  };
  if (withReminder) {
    let r = d;
    if (!when.hasTime) { r = new Date(P.startOfDay(d).getTime() + 9 * 3600000); } // 9:00 утра
    fields.reminders = [{ reminder: P.toUtcIso(r, offset) }];
  }
  return fields;
}

function daysWord(n) {
  const m10 = n % 10;
  const m100 = n % 100;
  const w = m10 === 1 && m100 !== 11 ? 'день' : m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14) ? 'дня' : 'дней';
  return `${n} ${w}`;
}

function listText(tasks, header, now, offset) {
  const shown = tasks.slice(0, 7).map((t, i) => {
    const due = parseVikunjaDate(t.due_date, offset);
    const late = due && due < P.startOfDay(now) ? ' (просрочено)' : '';
    return `${i + 1}. ${t.title}${late}`;
  });
  const more = tasks.length > 7 ? ` И ещё ${tasks.length - 7}.` : '';
  return `${header}\n${shown.join('\n')}${more}`;
}

async function handleSimple(body, ctx) {
  const { api, offset, projectId } = ctx;
  const req = body.request || {};
  const state = (body.state && body.state.session) || {};
  const utter = (req.original_utterance || '').trim().toLowerCase();

  if (utter === 'ping') return { text: 'pong' };
  if (body.session && body.session.new && !utter) {
    return { text: 'Привет! Это ваш список задач. Что добавить или показать? Скажите «помощь», если нужны примеры.' };
  }

  const cmd = P.parseRequest(req, offset);
  const now = cmd.now;

  // Подтверждение удаления
  if (state.pending && state.pending.action === 'delete') {
    if (YES.has(cmd.raw.split(' ')[0])) {
      for (const id of state.pending.ids || [state.pending.id]) await api.deleteTask(id);
      return { text: /^«/.test(state.pending.title) ? `Удалила: ${state.pending.title}.` : `Удалила задачу «${state.pending.title}».`, changed: true };
    }
    if (cmd.intent === 'unknown' || NO.has(cmd.raw)) return { text: 'Хорошо, не удаляю.' };
  }

  // Ответ на «какие подзадачи добавить?»
  if (state.pending && state.pending.action === 'subtasks') {
    if (NO.has(cmd.raw)) return { text: 'Хорошо, подзадачи не добавляю.' };
    const items = P.splitItems(req.original_utterance || cmd.raw);
    if (items.length && cmd.intent === 'unknown') {
      const parent = (await api.openTasks()).find((t) => t.id === state.pending.id) || { id: state.pending.id, title: state.pending.title };
      return addSubtasks(api, ctx, parent, items);
    }
  }

  // Ответ на «что записать в заметку?»
  if (state.pending && state.pending.action === 'note') {
    const said = (req.original_utterance || cmd.raw).trim();
    if (NO.has(cmd.raw)) return { text: 'Хорошо, заметку не добавляю.' };
    if (said && cmd.intent === 'unknown') return addNote(api, { id: state.pending.id, title: state.pending.title }, said);
  }

  switch (cmd.intent) {
    case 'subtasks':
    case 'subtasksRead': {
      const tasks = await api.openTasks();
      const readOnly = cmd.intent === 'subtasksRead';
      const r = P.parseSubtasks(req.original_utterance || req.command || cmd.raw, tasks, { readOnly });
      if (!r.parent) {
        return { text: r.query
          ? `Не нашла задачу «${r.query}». Скажите «что у меня», чтобы услышать список.`
          : 'К какой задаче? Скажите, например: «задачу купить пельмени раздели на подзадачи сходить в магазин и купить сметану».' };
      }
      if (readOnly) {
        const full = api.getTask ? await api.getTask(r.parent.id) : r.parent;
        const subs = (full && full.related_tasks && full.related_tasks.subtask) || [];
        if (!subs.length) return { text: `У задачи «${r.parent.title}» подзадач нет.` };
        return { text: `Подзадачи «${r.parent.title}»:\n${subs.map((x, i) => `${i + 1}. ${x.title}${x.done ? ' (выполнена)' : ''}`).join('\n')}` };
      }
      if (!r.items.length) {
        return { text: `Какие подзадачи добавить к «${r.parent.title}»? Перечислите через «и» или запятую.`,
          state: { pending: { action: 'subtasks', id: r.parent.id, title: r.parent.title } } };
      }
      return addSubtasks(api, ctx, r.parent, r.items);
    }

    case 'noteAdd': {
      const tasks = await api.openTasks();
      const orig = req.original_utterance || '';
      const colon = orig.indexOf(':');
      let task = null;
      let note = '';
      if (colon > 0) {
        // Набрано на сайте с двоеточием: «заметка к задаче купить чай: взять улун»
        task = P.findTask(P.parseRequest({ original_utterance: orig.slice(0, colon) }, offset).title, tasks);
        note = orig.slice(colon + 1).trim();
      } else {
        const hit = P.splitTaskAndNote(cmd.words, tasks);
        if (hit) { task = hit.task; note = hit.note; }
      }
      if (!cmd.title) return { text: 'К какой задаче добавить заметку? Скажите, например: «добавь заметку к задаче купить чай: взять улун».' };
      if (!task) return { text: `Не нашла задачу в «${cmd.title}». Скажите «что у меня», чтобы услышать список, и назовите задачу точнее.` };
      if (!note) {
        return { text: `Что записать в заметку к «${task.title}»?`, state: { pending: { action: 'note', id: task.id, title: task.title } } };
      }
      return addNote(api, task, note);
    }

    case 'noteRead': {
      if (!cmd.title) return { text: 'К какой задаче прочитать заметки? Например: «прочитай заметки к задаче купить чай».' };
      const task = P.findTask(cmd.title, await api.openTasks());
      if (!task) return { text: `Не нашла задачу «${cmd.title}». Скажите «что у меня», чтобы услышать список.` };
      const full = api.getTask ? await api.getTask(task.id) : task;
      const lines = notesFromHtml(full && full.description);
      if (!lines.length) return { text: `У задачи «${task.title}» заметок нет. Добавить: «добавь заметку к задаче ${task.title.toLowerCase()}: …».` };
      let text = `Заметки к «${task.title}»:`;
      let shown = 0;
      for (const l of lines) {
        const line = `\n${lines.length > 1 ? `${shown + 1}. ` : ''}${l}`;
        if (text.length + line.length > 900) break;
        text += line;
        shown++;
      }
      if (shown < lines.length) text += '\nОстальное — на странице задачи.';
      return { text };
    }

    case 'help':
      return { text: HELP };

    case 'add': {
      if (!cmd.title) return { text: 'Что добавить? Например: «добавь задачу купить молоко на завтра».' };
      const isReminder = cmd.raw.startsWith('напомни');
      const title = P.capitalize(cmd.title);
      const pid = await api.defaultProject(projectId);
      // «на 3 дня» без даты — начиная с сегодня
      if (!cmd.when && cmd.durationDays) cmd.when = { date: P.startOfDay(now), hasTime: false };
      await api.createTask(pid, { title, ...dateFields(cmd.when, offset, isReminder, cmd.durationDays) });
      if (!cmd.when) {
        return { text: isReminder
          ? `Добавила «${title}», но не поняла, когда напомнить. Скажите, например: «перенеси ${cmd.title} на завтра в 10».`
          : `Добавила задачу «${title}».`, changed: true };
      }
      const r = isReminder ? (cmd.when.hasTime ? ', напомню' : ', напомню в 9 утра') : '';
      const len = cmd.durationDays > 1 ? `, ${daysWord(cmd.durationDays)}` : '';
      return { text: `Добавила «${title}» ${onWhen(cmd.when, now)}${len}${r}.`, changed: true };
    }

    case 'list': {
      const tasks = await api.openTasks();
      const day = cmd.when ? cmd.when.date : now;
      const isToday = sameDay(day, now);
      const due = (t) => parseVikunjaDate(t.due_date, offset);
      const dayStart = P.startOfDay(day);
      const forDay = tasks.filter((t) => {
        const d = due(t);
        const s0 = parseVikunjaDate(t.start_date, offset);
        const e0 = parseVikunjaDate(t.end_date, offset);
        const spans = s0 && e0 && P.startOfDay(s0) <= dayStart && e0 >= dayStart; // многодневная задача идёт в этот день
        return (d && (sameDay(d, day) || (isToday && d < P.startOfDay(now)))) || spans;
      });
      if (forDay.length) return { text: listText(forDay, `На ${sayDay(day, now)}:`, now, offset) };
      if (!tasks.length) return { text: 'Открытых задач нет. Можно отдыхать!' };
      const upcoming = tasks.filter((t) => due(t)).sort((a, b) => due(a) - due(b));
      const rest = upcoming.length ? upcoming : tasks;
      return { text: listText(rest, `На ${sayDay(day, now)} задач нет. Всего открытых: ${tasks.length}. Ближайшие:`, now, offset) };
    }

    case 'done':
    case 'delete':
    case 'move': {
      if (!cmd.title) return { text: 'Какую задачу? Назовите её.' };
      const task = P.findTask(cmd.title, await api.openTasks());
      if (!task) return { text: `Не нашла задачу «${cmd.title}». Скажите «что у меня», чтобы услышать список.` };
      if (cmd.intent === 'done') {
        await api.updateTask(task.id, { done: true });
        return { text: `Отлично, «${task.title}» выполнена.`, changed: true };
      }
      if (cmd.intent === 'delete') {
        return {
          text: `Удалить задачу «${task.title}»? Скажите «да» или «нет».`,
          state: { pending: { action: 'delete', id: task.id, title: task.title } },
        };
      }
      if (!cmd.when) return { text: `На когда перенести «${task.title}»? Скажите, например: «перенеси ${cmd.title} на завтра».` };
      const hadReminder = Array.isArray(task.reminders) && task.reminders.length > 0;
      // Многодневная задача переносится целиком, длительность сохраняется (если не названа новая)
      let days = cmd.durationDays;
      const s0 = parseVikunjaDate(task.start_date, offset);
      const e0 = parseVikunjaDate(task.end_date, offset);
      if (!days && s0 && e0) days = Math.round((P.startOfDay(e0) - P.startOfDay(s0)) / 86400000) + 1;
      await api.updateTask(task.id, dateFields(cmd.when, offset, hadReminder || cmd.when.hasTime, days));
      return { text: `Перенесла «${task.title}» ${onWhen(cmd.when, now)}.`, changed: true };
    }

    default:
      return { text: 'Не поняла. ' + HELP, unknown: true };
  }
}

// Главный вход. Если подключена нейросеть — каждая фраза идёт секретарю (agent.js).
// Обычный разбор фраз — если нейросеть не подключена, не ответила вовремя, и для ответов «да/нет» на вопросы.
async function handle(body, ctx) {
  const req = body.request || {};
  const state = (body.state && body.state.session) || {};
  const said = (req.original_utterance || req.command || '').trim();
  const isNewEmpty = body.session && body.session.new && !said;
  const history = Array.isArray(state.history) ? state.history : [];
  // Ответ «да/нет» на вопрос об удалении — обрабатываем сами; другая фраза — вопрос снят, говорим с нейросетью
  const first = P.tokenize(said)[0] || '';
  const answersPending = state.pending && (YES.has(first) || NO.has(first) || state.pending.action !== 'delete');
  let out = null;
  if (ctx.llm && said && said.toLowerCase() !== 'ping' && !isNewEmpty && !answersPending) {
    try {
      out = await runAgent(said, { ...ctx, history }, { dateFields });
    } catch (e) {
      (ctx.log || console).error(`[agent] ${e.message}`);
    }
  }
  if (!out) {
    const b = answersPending ? body : { ...body, state: { session: {} } };
    out = await handleSimple(b, ctx);
  }
  // Память разговора (последние 4 реплики) — чтобы «да», «её», «эту» были понятны
  if (said && said.toLowerCase() !== 'ping') {
    const h = history.concat([{ u: said.slice(0, 200), a: String(out.text || '').slice(0, 300) }]).slice(-4);
    out.state = { ...(out.state || {}), history: h };
  }
  return out;
}

module.exports = { handle, dateFields, sayWhen, daysWord, notesFromHtml };
