'use strict';

const P = require('./parse');

const MONTHS = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
const WD = ['в воскресенье', 'в понедельник', 'во вторник', 'в среду', 'в четверг', 'в пятницу', 'в субботу'];
const YES = new Set(['да', 'удали', 'удаляй', 'подтверждаю', 'давай', 'конечно', 'ага']);

const HELP = 'Я веду ваш список задач. Скажите, например: «добавь задачу купить молоко на завтра», '
  + '«напомни позвонить маме в пятницу в 18:00», «что у меня сегодня», «выполнил купить молоко», '
  + '«перенеси отчёт на понедельник» или «удали задачу отчёт».';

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

async function handle(body, ctx) {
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
      await api.deleteTask(state.pending.id);
      return { text: `Удалила задачу «${state.pending.title}».` };
    }
    if (cmd.intent === 'unknown') return { text: 'Хорошо, не удаляю.' };
  }

  switch (cmd.intent) {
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
          : `Добавила задачу «${title}».` };
      }
      const r = isReminder ? (cmd.when.hasTime ? ', напомню' : ', напомню в 9 утра') : '';
      const len = cmd.durationDays > 1 ? `, ${daysWord(cmd.durationDays)}` : '';
      return { text: `Добавила «${title}» ${onWhen(cmd.when, now)}${len}${r}.` };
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
        return { text: `Отлично, «${task.title}» выполнена.` };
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
      return { text: `Перенесла «${task.title}» ${onWhen(cmd.when, now)}.` };
    }

    default:
      return { text: 'Не поняла. ' + HELP };
  }
}

module.exports = { handle, dateFields, sayWhen, daysWord };
