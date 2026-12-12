'use strict';

// Разбор фраз Алисы в команды для списка задач.
// Даты считаются в «сдвинутом» времени: Date, чьи UTC-поля равны местному времени.

const WEEKDAYS = {
  'понедельник': 1, 'вторник': 2, 'среда': 3, 'среду': 3, 'четверг': 4,
  'пятница': 5, 'пятницу': 5, 'суббота': 6, 'субботу': 6, 'воскресенье': 0,
  // «с понедельника на 3 дня», «до пятницы»
  'понедельника': 1, 'вторника': 2, 'среды': 3, 'четверга': 4, 'пятницы': 5, 'субботы': 6, 'воскресенья': 0,
};
const DATE_PREPOSITIONS = new Set(['на', 'в', 'во', 'к', 'до', 'с']);
const NUMBER_WORDS = { 'один': 1, 'одну': 1, 'два': 2, 'две': 2, 'три': 3, 'четыре': 4, 'пять': 5, 'шесть': 6, 'семь': 7, 'восемь': 8, 'девять': 9, 'десять': 10 };
const DAY_WORDS = new Set(['день', 'дня', 'дней', 'сутки']);
const WEEK_WORDS = new Set(['неделю', 'недели', 'недель']);

const INTENTS = [
  { name: 'help', re: /^(помощь|справка|что ты умеешь|что умеешь|как пользоваться)/ },
  // Заметки к задаче (хранятся в описании задачи в Vikunja). Должны стоять раньше «добавь» и «что у меня».
  { name: 'noteAdd', prefix: [['добавь', 'заметку'], ['добавь', 'заметка'], ['добавь', 'примечание'], ['запиши', 'заметку'], ['запиши', 'в', 'заметку'], ['сделай', 'заметку'], ['новая', 'заметка'], ['заметка'], ['допиши']] },
  { name: 'noteRead', prefix: [['прочитай', 'заметки'], ['прочитай', 'заметку'], ['прочти', 'заметки'], ['прочти', 'заметку'], ['покажи', 'заметки'], ['покажи', 'заметку'], ['какие', 'заметки'], ['что', 'в', 'заметках'], ['заметки']] },
  { name: 'add', prefix: [['напомни', 'мне'], ['напомни'], ['добавь', 'задачу'], ['добавь'], ['создай', 'задачу'], ['создай'], ['запиши', 'задачу'], ['запиши'], ['новая', 'задача'], ['новую', 'задачу']] },
  { name: 'done', prefix: [['отметь', 'задачу'], ['отметь'], ['выполнил', 'задачу'], ['выполнила', 'задачу'], ['выполнил'], ['выполнила'], ['сделал'], ['сделала'], ['закрой', 'задачу'], ['закрой'], ['заверши', 'задачу'], ['заверши'], ['готово']] },
  { name: 'delete', prefix: [['удали', 'задачу'], ['удали']] },
  { name: 'move', prefix: [['перенеси', 'задачу'], ['перенеси'], ['передвинь', 'задачу'], ['передвинь']] },
  { name: 'list', re: /(что у меня|какие (у меня )?(задачи|дела|планы)|мои (задачи|дела)|список (задач|дел)|покажи (задачи|дела|список)|что (нужно|надо) сделать|что запланировано)/ },
];
const NOTE_LINK = new Set(['к', 'ко', 'для', 'в', 'по', 'задаче', 'задачу', 'задачи']);
const DONE_TRAILING = new Set(['выполненной', 'выполненным', 'сделанной', 'как', 'готовой']);

function tokenize(text) {
  return String(text || '').toLowerCase().replace(/ё/g, 'е').split(/[^a-zа-я0-9]+/i).filter(Boolean);
}

function startsWith(tokens, prefix) {
  return prefix.every((w, i) => tokens[i] === w);
}

// Возвращает { intent, tokens (без командных слов), consumed (сколько слов съела команда) }
function detectIntent(tokens) {
  const text = tokens.join(' ');
  if (tokens.some((t) => t.startsWith('подзадач'))) {
    return { intent: /^(какие|прочитай|прочти|покажи|назови|что|перечисли)(\s|$)/.test(text) ? 'subtasksRead' : 'subtasks', consumed: 0 };
  }
  for (const it of INTENTS) {
    if (it.re && it.re.test(text)) return { intent: it.name, consumed: 0 };
    if (it.prefix) {
      for (const p of it.prefix) if (startsWith(tokens, p)) return { intent: it.name, consumed: p.length };
    }
  }
  return { intent: 'unknown', consumed: 0 };
}

function shiftedNow(offsetMinutes, nowMs = Date.now()) {
  return new Date(nowMs + offsetMinutes * 60000);
}

// value — значение сущности YANDEX.DATETIME
function resolveYandexDatetime(v, now) {
  const d = new Date(now.getTime());
  let hasDate = false;
  let hasTime = false;
  let absoluteDay = false;
  if (v.year !== undefined) { hasDate = true; v.year_is_relative ? d.setUTCFullYear(d.getUTCFullYear() + v.year) : d.setUTCFullYear(v.year); }
  if (v.month !== undefined) {
    hasDate = true;
    if (v.month_is_relative) d.setUTCMonth(d.getUTCMonth() + v.month);
    else { d.setUTCDate(1); d.setUTCMonth(v.month - 1); }
  }
  if (v.day !== undefined) {
    hasDate = true;
    if (v.day_is_relative) d.setUTCDate(d.getUTCDate() + v.day);
    else { d.setUTCDate(v.day); absoluteDay = true; }
  }
  if (v.hour !== undefined) {
    hasTime = true;
    if (v.hour_is_relative) d.setUTCHours(d.getUTCHours() + v.hour);
    else d.setUTCHours(v.hour, v.minute !== undefined && !v.minute_is_relative ? v.minute : 0, 0, 0);
  }
  if (v.minute !== undefined && (v.minute_is_relative || v.hour === undefined)) {
    hasTime = true;
    if (v.minute_is_relative) d.setUTCMinutes(d.getUTCMinutes() + v.minute);
    else d.setUTCMinutes(v.minute, 0, 0);
  }
  if (!hasTime) d.setUTCHours(0, 0, 0, 0);
  // «15 числа» без месяца, уже прошло -> следующий месяц; «в 9 утра» без даты, уже прошло -> завтра
  if (absoluteDay && v.month === undefined && d < startOfDay(now)) d.setUTCMonth(d.getUTCMonth() + 1);
  if (!hasDate && hasTime && v.hour !== undefined && !v.hour_is_relative && d <= now) d.setUTCDate(d.getUTCDate() + 1);
  if (v.month !== undefined && !v.month_is_relative && v.year === undefined && d < startOfDay(now)) d.setUTCFullYear(d.getUTCFullYear() + 1);
  return { date: d, hasTime };
}

function startOfDay(d) {
  const x = new Date(d.getTime());
  x.setUTCHours(0, 0, 0, 0);
  return x;
}

function nextWeekday(now, wd) {
  const d = startOfDay(now);
  let diff = (wd - d.getUTCDay() + 7) % 7;
  if (diff === 0) diff = 7;
  d.setUTCDate(d.getUTCDate() + diff);
  return d;
}

// Ищет дату во фразе. Возвращает { when: {date, hasTime} | null, rest: tokens без даты }
const RELATIVE_DAYS = { 'сегодня': 0, 'завтра': 1, 'послезавтра': 2 };
const MONTHS = {
  'января': 0, 'февраля': 1, 'марта': 2, 'апреля': 3, 'мая': 4, 'июня': 5,
  'июля': 6, 'августа': 7, 'сентября': 8, 'октября': 9, 'ноября': 10, 'декабря': 11,
};
const HOUR_WORDS = new Set(['час', 'часа', 'часов', 'утра', 'ночи']);
const PM_WORDS = new Set(['дня', 'вечера']);
const num = (t) => (/^\d+$/.test(t || '') ? Number(t) : NUMBER_WORDS[t]);

// Свой разбор (если Алиса не разметила): день — сегодня/завтра/послезавтра, день недели, «15 декабря»,
// «через 3 дня / через неделю»; время — «в 18», «в 18:30», «в 7 вечера». Найденные слова попадают в drop.
function ownDates(tokens, drop, now, { wantDay = true, wantTime = true } = {}) {
  let day = null;
  let time = null;
  const prep = (i) => { if (i > 0 && DATE_PREPOSITIONS.has(tokens[i - 1]) && !drop.has(i - 1)) drop.add(i - 1); };
  for (let i = 0; i < tokens.length; i++) {
    if (drop.has(i)) continue;
    const t = tokens[i];
    if (wantDay && !day) {
      if (t in RELATIVE_DAYS) { day = startOfDay(now); day.setUTCDate(day.getUTCDate() + RELATIVE_DAYS[t]); drop.add(i); prep(i); continue; }
      if (WEEKDAYS[t] !== undefined) { day = nextWeekday(now, WEEKDAYS[t]); drop.add(i); prep(i); continue; }
      if (/^\d{1,2}$/.test(t) && tokens[i + 1] in MONTHS) {
        day = startOfDay(now); day.setUTCDate(1); day.setUTCMonth(MONTHS[tokens[i + 1]]); day.setUTCDate(Number(t));
        if (day < startOfDay(now)) day.setUTCFullYear(day.getUTCFullYear() + 1);
        drop.add(i); drop.add(i + 1); prep(i); continue;
      }
      if (t === 'через') {
        const n = num(tokens[i + 1]);
        const u = n !== undefined ? i + 2 : i + 1;
        if (DAY_WORDS.has(tokens[u]) || WEEK_WORDS.has(tokens[u])) {
          day = startOfDay(now); day.setUTCDate(day.getUTCDate() + (n !== undefined ? n : 1) * (WEEK_WORDS.has(tokens[u]) ? 7 : 1));
          for (let k = i; k <= u; k++) drop.add(k);
          continue;
        }
      }
    }
    if (wantTime && !time && (t === 'в' || t === 'к') && /^\d{1,2}$/.test(tokens[i + 1] || '') && !(tokens[i + 2] in MONTHS)) {
      let h = Number(tokens[i + 1]);
      if (h > 23) continue;
      let m = 0;
      let j = i + 2;
      if (/^\d{2}$/.test(tokens[j] || '') && Number(tokens[j]) < 60) { m = Number(tokens[j]); j++; }
      if (PM_WORDS.has(tokens[j]) && h < 12) { h += 12; j++; } else if (HOUR_WORDS.has(tokens[j])) j++;
      time = { h, m };
      for (let k = i; k < j; k++) drop.add(k);
    }
  }
  return { day, time };
}

function extractDate(tokens, entities, now) {
  const drop = new Set();
  let when = null;
  let entityHasDay = false;
  for (const e of entities || []) {
    if (e.type !== 'YANDEX.DATETIME' || !e.tokens) continue;
    const v = e.value || {};
    when = resolveYandexDatetime(v, now);
    entityHasDay = ['day', 'month', 'year'].some((k) => v[k] !== undefined);
    for (let i = e.tokens.start; i < e.tokens.end; i++) drop.add(i);
    const before = e.tokens.start - 1;
    if (before >= 0 && DATE_PREPOSITIONS.has(tokens[before])) drop.add(before);
    break;
  }
  if (!when) {
    const { day, time } = ownDates(tokens, drop, now);
    if (day || time) {
      const d = day ? new Date(day.getTime()) : startOfDay(now);
      if (time) {
        d.setUTCHours(time.h, time.m, 0, 0);
        if (!day && d <= now) d.setUTCDate(d.getUTCDate() + 1); // «в 9» уже прошло — завтра
      }
      when = { date: d, hasTime: Boolean(time) };
    }
  } else if (!entityHasDay && when.hasTime) {
    // Алиса разметила только время, а день — нет: «в пятницу в 18»
    const { day } = ownDates(tokens, drop, now, { wantTime: false });
    if (day) {
      day.setUTCHours(when.date.getUTCHours(), when.date.getUTCMinutes(), 0, 0);
      when = { date: day, hasTime: true };
    }
  }
  return { when, dropped: drop };
}

// Длительность: «на 3 дня», «на два дня», «на неделю», «на 2 недели» → число дней (или null)
function extractDuration(tokens, dropped) {
  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i] !== 'на' || dropped.has(i)) continue;
    let n = 1;
    let j = i + 1;
    const num = /^\d+$/.test(tokens[j] || '') ? Number(tokens[j]) : NUMBER_WORDS[tokens[j]];
    if (num !== undefined) { n = num; j++; }
    const unit = tokens[j];
    if (!DAY_WORDS.has(unit) && !WEEK_WORDS.has(unit)) continue;
    if (num === undefined && DAY_WORDS.has(unit)) continue; // «на день» — не длительность
    const days = WEEK_WORDS.has(unit) ? n * 7 : n;
    if (days < 1 || days > 366) continue;
    for (let k = i; k <= j; k++) dropped.add(k);
    return days;
  }
  return null;
}

// Главная функция: из запроса Алисы делает команду.
function parseRequest(request, offsetMinutes, nowMs) {
  const now = shiftedNow(offsetMinutes, nowMs);
  const tokens = (request.nlu && request.nlu.tokens && request.nlu.tokens.length)
    ? request.nlu.tokens.map((t) => t.toLowerCase().replace(/ё/g, 'е'))
    : tokenize(request.command || request.original_utterance);
  const { intent, consumed } = detectIntent(tokens);
  if (intent === 'subtasks' || intent === 'subtasksRead') {
    return { intent, title: '', when: null, durationDays: null, now, raw: tokens.join(' ') };
  }
  if (intent === 'noteAdd' || intent === 'noteRead') {
    // В тексте заметки даты не разбираем: «позвонить завтра в 10» — это сам текст
    let words = tokens.slice(consumed);
    while (words.length && NOTE_LINK.has(words[0])) words = words.slice(1);
    return { intent, title: words.join(' '), words, when: null, durationDays: null, now, raw: tokens.join(' ') };
  }
  const { when, dropped } = extractDate(tokens, request.nlu && request.nlu.entities, now);
  const durationDays = extractDuration(tokens, dropped);

  let words = tokens.filter((_, i) => i >= consumed && !dropped.has(i));
  if (intent === 'done') {
    while (words.length && DONE_TRAILING.has(words[words.length - 1])) words.pop();
  }
  if (intent === 'add' && words[0] === 'что') words = words.slice(1); // «напомни что надо...»
  return { intent, title: words.join(' '), when, durationDays, now, raw: tokens.join(' ') };
}

// Перевод сдвинутого времени обратно в настоящий UTC
function toUtcIso(shifted, offsetMinutes) {
  return new Date(shifted.getTime() - offsetMinutes * 60000).toISOString().replace('.000Z', 'Z');
}

function capitalize(s) {
  return s ? s[0].toUpperCase() + s.slice(1) : s;
}

const STEM = (w) => w.slice(0, Math.max(3, Math.min(5, w.length - 1)));

// Похожесть названия задачи на сказанное: доля совпавших основ слов
function similarity(query, title) {
  const q = tokenize(query).filter((w) => w.length > 2).map(STEM);
  const t = new Set(tokenize(title).filter((w) => w.length > 2).map(STEM));
  if (!q.length || !t.size) return 0;
  return q.filter((w) => t.has(w)).length / q.length;
}

function findTask(query, tasks) {
  let best = null;
  let bestScore = 0;
  for (const task of tasks) {
    const s = similarity(query, task.title);
    if (s > bestScore) { best = task; bestScore = s; }
  }
  return bestScore >= 0.5 ? best : null;
}

// «добавь заметку к задаче купить чай позвонить поставщику» — где кончается название задачи?
// Перебираем места разреза и берём то, где начало лучше всего совпадает с названием открытой задачи.
function splitTaskAndNote(words, tasks) {
  let best = null;
  for (let k = 1; k <= words.length; k++) {
    const head = words.slice(0, k).join(' ');
    for (const task of tasks) {
      const there = similarity(head, task.title); // сказанное есть в названии
      if (there < 0.5) continue;
      const score = there * similarity(task.title, head); // и название покрыто сказанным
      if (!best || score > best.score + 1e-9) best = { task, score, k };
    }
  }
  if (!best) return null;
  return { task: best.task, note: words.slice(best.k).join(' ') };
}

// ---------- Подзадачи ----------
// «задачу купить пельмени нужно разделить на две подзадачи сходить в магазин и купить сметану»
// «добавь подзадачи к задаче купить пельмени: сходить в магазин, купить сметану»
// «добавь подзадачу купить сметану к задаче купить пельмени»
const SUB_FILLER = new Set(['добавь', 'добавить', 'создай', 'создать', 'сделай', 'разбей', 'разбить', 'раздели', 'разделить',
  'подели', 'поделить', 'нужно', 'надо', 'хочу', 'давай', 'задачу', 'задача', 'задаче', 'задачи', 'на', 'в', 'к', 'ко', 'для', 'у',
  'две', 'два', 'три', 'четыре', 'пять', 'несколько', 'следующие', 'такие', 'мне', 'пожалуйста', 'это', 'по', 'еще', 'и',
  'какие', 'прочитай', 'прочти', 'покажи', 'назови', 'что', 'перечисли', 'есть']);
const LINK_RE = /(?:^|\s)(?:к|ко|для|в|у)\s+задач[а-я]*\s+/;

function meaningful(text) {
  return tokenize(text).filter((w) => !SUB_FILLER.has(w) && !/^\d+$/.test(w));
}

// Слова строки с их концом в тексте — чтобы отрезать от исходного текста ровно k слов (запятые сохраняются)
function cutWords(text, k) {
  const re = /[a-zа-я0-9]+/gi;
  let m; let n = 0;
  while ((m = re.exec(text))) { if (++n === k) return text.slice(m.index + m[0].length); }
  return '';
}

function splitItems(text) {
  return String(text || '')
    .replace(/^[\s:,.;—-]+/, '')
    .split(/\s*(?:[,;.]|\s—\s|\s-\s|\s+и\s+|\s+а также\s+|\s+потом\s+|\s+затем\s+)\s*/)
    .map((x) => x.trim().replace(/^(и|это|а)\s+/, ''))
    .filter((x) => tokenize(x).length)
    .slice(0, 10);
}

// Возвращает { parent, query, items } (parent — найденная открытая задача или null)
function parseSubtasks(text, tasks, { readOnly = false } = {}) {
  const t = String(text || '').toLowerCase().replace(/ё/g, 'е');
  const m = t.match(/подзадач[а-я]*/);
  if (!m) return { parent: null, query: '', items: [] };
  const before = t.slice(0, m.index);
  const after = t.slice(m.index + m[0].length);
  const head = meaningful(before);
  if (head.length) {
    // Задача названа до слова «подзадачи»
    const query = head.join(' ');
    return { parent: findTask(query, tasks), query, items: readOnly ? [] : splitItems(after) };
  }
  const link = after.match(LINK_RE);
  if (!link) {
    return { parent: null, query: '', items: readOnly ? [] : splitItems(after) };
  }
  const itemsFirst = meaningful(after.slice(0, link.index));
  const rest = after.slice(link.index + link[0].length);
  if (itemsFirst.length && !readOnly) {
    // «подзадачу купить сметану к задаче купить пельмени»
    const query = meaningful(rest).join(' ');
    return { parent: findTask(query, tasks), query, items: splitItems(after.slice(0, link.index)) };
  }
  const colon = rest.indexOf(':');
  if (colon >= 0) {
    const query = meaningful(rest.slice(0, colon)).join(' ');
    return { parent: findTask(query, tasks), query, items: readOnly ? [] : splitItems(rest.slice(colon + 1)) };
  }
  const words = tokenize(rest);
  if (readOnly) { const query = meaningful(rest).join(' '); return { parent: findTask(query, tasks), query, items: [] }; }
  const hit = splitTaskAndNote(words, tasks);
  if (!hit) return { parent: null, query: words.join(' '), items: [] };
  const k = words.length - tokenize(hit.note).length;
  return { parent: hit.task, query: words.slice(0, k).join(' '), items: splitItems(cutWords(rest, k)) };
}

module.exports = {
  splitTaskAndNote, parseSubtasks, splitItems,
  tokenize, detectIntent, resolveYandexDatetime, extractDate, parseRequest,
  toUtcIso, shiftedNow, startOfDay, capitalize, similarity, findTask,
};
