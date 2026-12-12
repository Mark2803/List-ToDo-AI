'use strict';

const test = require('node:test');
const assert = require('node:assert');
const P = require('../src/parse');
const { handle } = require('../src/skill');

const OFFSET = 180; // Москва
// 12 декабря 2026, 10:00 по Москве (суббота)
const NOW = Date.UTC(2026, 11, 12, 7, 0, 0);

function req(text, entities = []) {
  const tokens = P.tokenize(text);
  return { command: tokens.join(' '), original_utterance: text, nlu: { tokens, entities } };
}

class FakeApi {
  constructor() { this.tasks = []; this.nextId = 1; }
  async defaultProject() { return 1; }
  async openTasks() { return this.tasks.filter((t) => !t.done); }
  async createTask(pid, t) { const x = { id: this.nextId++, project_id: pid, done: false, ...t }; this.tasks.push(x); return x; }
  async updateTask(id, ch) { const t = this.tasks.find((x) => x.id === id); Object.assign(t, ch); return t; }
  async deleteTask(id) { this.tasks = this.tasks.filter((x) => x.id !== id); }
  async addSubtask(parentId, childId) {
    const p = this.tasks.find((x) => x.id === parentId);
    const c = this.tasks.find((x) => x.id === childId);
    p.related_tasks = p.related_tasks || { subtask: [] };
    p.related_tasks.subtask.push({ id: c.id, title: c.title, done: c.done });
  }
}

async function say(api, text, entities, state) {
  const realNow = Date.now;
  Date.now = () => NOW;
  try {
    return await handle({ request: req(text, entities), state: { session: state || {} }, session: { new: false } }, { api, offset: OFFSET });
  } finally {
    Date.now = realNow;
  }
}

test('распознаёт команды', () => {
  assert.strictEqual(P.detectIntent(P.tokenize('добавь задачу купить молоко')).intent, 'add');
  assert.strictEqual(P.detectIntent(P.tokenize('что у меня сегодня')).intent, 'list');
  assert.strictEqual(P.detectIntent(P.tokenize('выполнил купить молоко')).intent, 'done');
  assert.strictEqual(P.detectIntent(P.tokenize('перенеси отчёт на понедельник')).intent, 'move');
  assert.strictEqual(P.detectIntent(P.tokenize('удали задачу отчёт')).intent, 'delete');
  assert.strictEqual(P.detectIntent(P.tokenize('помощь')).intent, 'help');
});

test('добавляет задачу на завтра (дата от Алисы)', async () => {
  const api = new FakeApi();
  // «на завтра» = токены 3..4 («на» убирается как предлог)
  const out = await say(api, 'добавь задачу купить молоко на завтра', [
    { type: 'YANDEX.DATETIME', tokens: { start: 5, end: 6 }, value: { day: 1, day_is_relative: true } },
  ]);
  assert.strictEqual(api.tasks.length, 1);
  assert.strictEqual(api.tasks[0].title, 'Купить молоко');
  assert.strictEqual(api.tasks[0].due_date, '2026-12-13T20:59:00Z'); // 23:59 МСК
  assert.strictEqual(api.tasks[0].start_date, '2026-12-12T21:00:00Z'); // 00:00 МСК 13-го
  assert.match(out.text, /завтра/);
});

test('напоминание с временем и днём недели', async () => {
  const api = new FakeApi();
  // «напомни позвонить маме в пятницу в 18 часов»: день недели парсим сами, время даёт Алиса
  const out = await say(api, 'напомни позвонить маме в пятницу', []);
  assert.strictEqual(api.tasks[0].title, 'Позвонить маме');
  assert.strictEqual(api.tasks[0].reminders[0].reminder, '2026-12-18T06:00:00Z'); // 9:00 МСК в пятницу 18-го
  assert.match(out.text, /в пятницу, 18 декабря/);

  await say(api, 'напомни полить цветы в 18', [
    { type: 'YANDEX.DATETIME', tokens: { start: 4, end: 5 }, value: { hour: 18 } },
  ]);
  assert.strictEqual(api.tasks[1].title, 'Полить цветы');
  assert.strictEqual(api.tasks[1].reminders[0].reminder, '2026-12-12T15:00:00Z');
});

test('список, выполнение, перенос, удаление', async () => {
  const api = new FakeApi();
  const today = [{ type: 'YANDEX.DATETIME', tokens: { start: 3, end: 4 }, value: { day: 0, day_is_relative: true } }];
  await say(api, 'добавь купить хлеб сегодня', [{ type: 'YANDEX.DATETIME', tokens: { start: 3, end: 4 }, value: { day: 0, day_is_relative: true } }]);
  await say(api, 'добавь написать отчет', []);

  let out = await say(api, 'что у меня сегодня', today);
  assert.match(out.text, /Купить хлеб/);
  assert.doesNotMatch(out.text, /отчет/);

  out = await say(api, 'выполнил купить хлеб', []);
  assert.match(out.text, /выполнена/);
  assert.strictEqual(api.tasks[0].done, true);

  out = await say(api, 'перенеси отчет на понедельник', []);
  assert.strictEqual(api.tasks[1].due_date, '2026-12-14T20:59:00Z');

  out = await say(api, 'удали задачу отчет', []);
  assert.ok(out.state.pending);
  out = await say(api, 'да', [], out.state);
  assert.match(out.text, /Удалила/);
  assert.strictEqual(api.tasks.length, 1);
});

test('не находит несуществующую задачу', async () => {
  const api = new FakeApi();
  const out = await say(api, 'выполнил полёт на марс', []);
  assert.match(out.text, /Не нашла/);
});

test('длительность: «с понедельника на 3 дня» и «на неделю»', async () => {
  const api = new FakeApi();
  let out = await say(api, 'добавь задачу обновить карточки в понедельник на 3 дня', []);
  assert.strictEqual(api.tasks[0].title, 'Обновить карточки');
  assert.strictEqual(api.tasks[0].start_date, '2026-12-13T21:00:00Z'); // пн 14.12 00:00 МСК
  assert.strictEqual(api.tasks[0].end_date, '2026-12-16T20:59:00Z'); // ср 16.12 23:59 МСК
  assert.match(out.text, /3 дня/);

  out = await say(api, 'добавь задачу ремонт склада на неделю', []);
  assert.strictEqual(api.tasks[1].title, 'Ремонт склада');
  assert.strictEqual(api.tasks[1].start_date, '2026-12-11T21:00:00Z'); // с сегодня
  assert.strictEqual(api.tasks[1].end_date, '2026-12-18T20:59:00Z');

  // многодневная задача видна в каждом своём дне
  out = await say(api, 'что у меня во вторник', []);
  assert.match(out.text, /Обновить карточки/);

  // перенос сохраняет длительность
  await say(api, 'перенеси обновить карточки на среду', []);
  assert.strictEqual(api.tasks[0].start_date, '2026-12-15T21:00:00Z');
  assert.strictEqual(api.tasks[0].end_date, '2026-12-18T20:59:00Z');
});

test('напоминания в Telegram: отправляет один раз и только пришедшие', async () => {
  const { checkReminders } = require('../src/reminders');
  const now = Date.UTC(2026, 11, 12, 10, 0, 0);
  const tasks = [
    { id: 1, title: 'Позвонить <поставщику>', due_date: '2026-12-12T15:00:00Z', reminders: [{ reminder: '2026-12-12T09:59:00Z' }] },
    { id: 2, title: 'Будущее', reminders: [{ reminder: '2026-12-12T11:00:00Z' }] },
    { id: 3, title: 'Старое', reminders: [{ reminder: '2026-12-10T09:00:00Z' }] },
  ];
  const api = { openTasks: async () => tasks };
  const sent = [];
  const state = { since: now - 10 * 60000, sent: {} };
  await checkReminders({ api, send: async (t) => sent.push(t), state, nowMs: now, publicUrl: 'https://todo.example' });
  assert.strictEqual(sent.length, 1);
  assert.match(sent[0], /Позвонить &lt;поставщику&gt;/);
  assert.match(sent[0], /Срок: 12\.12 18:00/);
  assert.match(sent[0], /todo\.example\/tasks\/1/);
  await checkReminders({ api, send: async (t) => sent.push(t), state, nowMs: now + 60000 });
  assert.strictEqual(sent.length, 1);
});

test('настройка проекта: создаёт «Чайный мастер», Гант первым, переносит из «Входящих»', async () => {
  const { setupProject } = require('../src/setup-project');
  const calls = [];
  const tasks = [{ id: 7, project_id: 1, title: 'Купить чай' }];
  const api = {
    async call(method, path, body) {
      calls.push([method, path, body]);
      if (method === 'GET' && (path === '/projects' || path === '/projects?is_archived=true')) return [{ id: 1, title: 'Inbox' }, { id: -1, title: 'Фильтр' }];
      if (method === 'PUT' && path === '/projects') return { id: 5, title: body.title };
      if (method === 'GET' && path === '/projects/5/views') return [{ id: 11, view_kind: 'list', position: 100 }, { id: 12, view_kind: 'gantt', position: 200 }];
      return {};
    },
    async openTasks() { return tasks; },
    async updateTask(id, ch) { Object.assign(tasks.find((t) => t.id === id), ch); },
  };
  const id = await setupProject(api, { log() {} });
  assert.strictEqual(id, 5);
  const viewUpdate = calls.find(([m, p]) => m === 'POST' && p === '/projects/5/views/12');
  assert.ok(viewUpdate && viewUpdate[2].position < 100);
  assert.strictEqual(tasks[0].project_id, 5);
  assert.ok(calls.some(([m, p]) => m === 'DELETE' && p === '/projects/1')); // «Входящие» удалены
});

test('день недели + время от Алисы; «завтра» без разметки', async () => {
  const api = new FakeApi();
  // «напомни позвонить поставщику в пятницу в 18»: Алиса размечает только «в 18» (токены 5..6)
  await say(api, 'напомни позвонить поставщику в пятницу в 18', [
    { type: 'YANDEX.DATETIME', tokens: { start: 6, end: 7 }, value: { hour: 18 } },
  ]);
  assert.strictEqual(api.tasks[0].title, 'Позвонить поставщику');
  assert.strictEqual(api.tasks[0].reminders[0].reminder, '2026-12-18T15:00:00Z');
  await say(api, 'добавь задачу купить чай на завтра', []);
  assert.strictEqual(api.tasks[1].title, 'Купить чай');
  assert.strictEqual(api.tasks[1].due_date, '2026-12-13T20:59:00Z');
});

test('свой разбор времени: «завтра в 10 30», «в 7 вечера», «15 декабря», «через неделю»', () => {
  const P = require('../src/parse');
  const r = (t) => P.parseRequest({ nlu: { tokens: P.tokenize(t), entities: [] } }, 180, NOW);
  let c = r('добавь задачу созвон завтра в 10 30');
  assert.strictEqual(c.title, 'созвон');
  assert.strictEqual(c.when.date.toISOString(), '2026-12-13T10:30:00.000Z'); // сдвинутое время = МСК
  c = r('напомни полить цветы в 7 вечера');
  assert.strictEqual(c.title, 'полить цветы');
  assert.strictEqual(c.when.date.getUTCHours(), 19);
  c = r('добавь задачу отчёт 15 января');
  assert.strictEqual(c.when.date.toISOString().slice(0, 10), '2027-01-15');
  c = r('добавь задачу инвентаризация через неделю');
  assert.strictEqual(c.title, 'инвентаризация');
  assert.strictEqual(c.when.date.toISOString().slice(0, 10), '2026-12-19');
});

test('окно помощника: без входа — 401, с входом — ответ и признак изменений', async () => {
  const { createServer } = require('../src/server');
  const api = new FakeApi();
  const srv = createServer({
    api, cfg: { secret: 'abcdefabcdefabcdef', offset: 180, projectId: null }, log: { error() {} },
    verifyUser: async (t) => (t === 'good.jwt.token-1234567890' ? { id: 1 } : null),
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${srv.address().port}/alice/chat`;
  const post = (auth, body) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(auth ? { Authorization: `Bearer ${auth}` } : {}) }, body: JSON.stringify(body) });
  try {
    assert.strictEqual((await post(null, { text: 'помощь' })).status, 401);
    assert.strictEqual((await post('bad.jwt.token-1234567890', { text: 'помощь' })).status, 401);
    let res = await post('good.jwt.token-1234567890', { text: 'Добавь задачу купить чай завтра в 18:30' });
    let j = await res.json();
    assert.strictEqual(res.status, 200);
    assert.match(j.text, /Купить чай.*завтра в 18:30/);
    assert.strictEqual(j.changed, true);
    res = await post('good.jwt.token-1234567890', { text: 'удали задачу купить чай' });
    j = await res.json();
    assert.ok(j.state.pending);
    j = await (await post('good.jwt.token-1234567890', { text: 'да', state: j.state })).json();
    assert.match(j.text, /Удалила/);
    // навык Яндекса по секретному адресу работает как раньше
    const y = await fetch(url.replace('/chat', '/abcdefabcdefabcdef'), { method: 'POST', body: JSON.stringify({ version: '1.0', request: { original_utterance: 'ping' } }) });
    assert.strictEqual((await y.json()).response.text, 'pong');
  } finally {
    srv.close();
  }
});

test('история: запросы с колонки и с сайта видны вошедшему', async () => {
  const { createServer } = require('../src/server');
  const { createHistory } = require('../src/history');
  const srv = createServer({
    api: new FakeApi(), cfg: { secret: 'abcdefabcdefabcdef', offset: 180 }, log: { error() {} }, history: createHistory(null),
    verifyUser: async (t) => (t === 'good.jwt.token-1234567890' ? { id: 1 } : null),
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}/alice`;
  const auth = { Authorization: 'Bearer good.jwt.token-1234567890', 'Content-Type': 'application/json' };
  try {
    await fetch(`${base}/abcdefabcdefabcdef`, { method: 'POST', body: JSON.stringify({ request: { original_utterance: 'помощь', nlu: { tokens: ['помощь'] } } }) });
    await fetch(`${base}/chat`, { method: 'POST', headers: auth, body: JSON.stringify({ text: 'что у меня' }) });
    assert.strictEqual((await fetch(`${base}/history`)).status, 401);
    const { items } = await (await fetch(`${base}/history`, { headers: auth })).json();
    assert.deepStrictEqual(items.map((i) => [i.source, i.said]), [['alice', 'помощь'], ['site', 'что у меня']]);
  } finally {
    srv.close();
  }
});

test('заметки к задаче: добавить голосом и с сайта, переспросить, прочитать', async () => {
  const api = new FakeApi();
  await api.createTask(1, { title: 'Купить чай', description: '' });
  await api.createTask(1, { title: 'Купить чайник', description: '<p>Старая &amp; важная</p>' });
  assert.strictEqual(P.detectIntent(P.tokenize('добавь заметку к задаче купить чай')).intent, 'noteAdd');
  assert.strictEqual(P.detectIntent(P.tokenize('прочитай заметки к задаче купить чай')).intent, 'noteRead');

  let out = await say(api, 'добавь заметку к задаче купить чай позвонить завтра в 10');
  assert.match(out.text, /Записала заметку к «Купить чай»/);
  assert.strictEqual(out.changed, true);
  assert.strictEqual(api.tasks[0].description, '<p>Позвонить завтра в 10</p>'); // дата осталась в тексте

  out = await say(api, 'заметка купить чай: взять <b>улун</b> 18:30');
  assert.strictEqual(api.tasks[0].description, '<p>Позвонить завтра в 10</p><p>Взять &lt;b&gt;улун&lt;/b&gt; 18:30</p>');

  out = await say(api, 'добавь заметку к задаче купить чайник');
  assert.match(out.text, /Что записать/);
  out = await say(api, 'стеклянный на литр', [], out.state);
  assert.match(out.text, /Записала/);
  assert.match(api.tasks[1].description, /<p>Стеклянный на литр<\/p>$/);

  out = await say(api, 'прочитай заметки к задаче купить чай');
  assert.strictEqual(out.text, 'Заметки к «Купить чай»:\n1. Позвонить завтра в 10\n2. Взять <b>улун</b> 18:30');
  out = await say(api, 'заметки купить чайник');
  assert.match(out.text, /1\. Старая & важная\n2\. Стеклянный на литр/);
  out = await say(api, 'добавь заметку к задаче полить кактус');
  assert.match(out.text, /Не нашла/);
  assert.strictEqual((await say(api, 'добавь задачу купить мёд')).changed, true); // обычное «добавь» не сломалось
});

test('подзадачи: разные формулировки, переспрос и чтение', async () => {
  const api = new FakeApi();
  await api.createTask(1, { title: 'Купить пельмени', start_date: '2026-12-12T21:00:00Z', end_date: '2026-12-13T20:59:00Z' });
  let out = await say(api, 'задачу купить пельмени нужно разделить на две подзадачи сходить в магазин и купить сметану');
  assert.strictEqual(out.text, 'Добавила к «Купить пельмени» подзадачи: «Сходить в магазин», «Купить сметану».');
  assert.strictEqual(out.changed, true);
  assert.deepStrictEqual(api.tasks[0].related_tasks.subtask.map((x) => x.title), ['Сходить в магазин', 'Купить сметану']);
  assert.strictEqual(api.tasks[1].start_date, '2026-12-12T21:00:00Z'); // подзадача видна на Ганте там же

  out = await say(api, 'добавь подзадачу взять соус к задаче купить пельмени');
  assert.match(out.text, /подзадачу: «Взять соус»/);

  out = await say(api, 'добавь подзадачи к задаче купить пельмени');
  assert.match(out.text, /Какие подзадачи/);
  out = await say(api, 'вскипятить воду, посолить', [], out.state);
  assert.match(out.text, /«Вскипятить воду», «Посолить»/);

  out = await say(api, 'какие подзадачи у задачи купить пельмени');
  assert.match(out.text, /^Подзадачи «Купить пельмени»:\n1\. Сходить в магазин/);
  assert.match((await say(api, 'раздели задачу полить кактус на подзадачи налить воду')).text, /Не нашла/);
});

test('секретарь на нейросети: действия из JSON, удаление после «да», вопросы, запасной путь', async () => {
  const api = new FakeApi();
  api.labelsList = [{ id: 7, title: 'Закупка', hex_color: '2f80ed' }];
  api.labels = async function () { return this.labelsList; };
  api.createLabel = async function (title, hex) { const l = { id: 100 + this.labelsList.length, title, hex_color: hex }; return l; };
  api.addLabel = async function (taskId, labelId) { const t = this.tasks.find((x) => x.id === taskId); (t.labels = t.labels || []).push({ id: labelId }); };
  await api.createTask(1, { title: 'Купить пельмени' });
  let prompt = '';
  let answer = {};
  const llm = { async ask(messages) { prompt = messages[0].content; return '```json\n' + JSON.stringify(answer) + '\n```'; } };
  const realNow = Date.now; Date.now = () => NOW;
  const body = (t, st) => ({ request: req(t), state: { session: st || {} }, session: { new: false } });
  const ctx = { api, offset: OFFSET, llm };
  try {
    answer = { actions: [
      { type: 'done', id: 1 },
      { type: 'create', title: 'заказать улун у поставщика', date: '2026-12-15', time: '11:00', priority: 4, labels: ['закупка', 'Склад'], subtasks: ['Написать поставщику', 'Оплатить счёт'] },
    ], reply: 'Пельмени отметила. Заказ улуна поставила на вторник в 11, срочно.' };
    let out = await handle(body('пельмени купил, а во вторник в 11 срочно закажи улун, надо написать поставщику и оплатить'), ctx);
    assert.strictEqual(out.text, 'Пельмени отметила. Заказ улуна поставила на вторник в 11, срочно.');
    assert.strictEqual(out.changed, true);
    assert.match(prompt, /id=1, «Купить пельмени»/);
    assert.match(prompt, /Существующие метки: Закупка/);
    assert.strictEqual(api.tasks[0].done, true);
    const t = api.tasks[1];
    assert.strictEqual(t.title, 'Заказать улун у поставщика');
    assert.strictEqual(t.start_date, '2026-12-15T08:00:00Z'); // 11:00 МСК
    assert.strictEqual(t.priority, 4);
    assert.strictEqual(t.hex_color, 'eb5757'); // срочно — красная полоса на Ганте
    assert.deepStrictEqual(t.labels.map((l) => l.id), [7, 101]);
    assert.deepStrictEqual(t.related_tasks.subtask.map((x) => x.title), ['Написать поставщику', 'Оплатить счёт']);

    answer = { actions: [{ type: 'delete', id: 2 }], reply: '' };
    out = await handle(body('удали заказ улуна'), ctx);
    assert.match(out.text, /^Удалить «Заказать улун у поставщика»\?/);
    assert.strictEqual(api.tasks.length, 4); // ещё не удалено
    out = await handle(body('да', out.state), ctx);
    assert.match(out.text, /^Удалила/);
    assert.strictEqual(api.tasks.some((x) => x.id === 2), false);

    answer = { actions: [], reply: 'На завтра задач нет.' };
    out = await handle(body('что у меня завтра'), ctx);
    assert.strictEqual(out.text, 'На завтра задач нет.');
    assert.strictEqual(out.changed, false);

    answer = { actions: [{ type: 'done', id: 999 }], reply: 'Готово.' };
    assert.match((await handle(body('сделал что-то'), ctx)).text, /Не всё получилось: не нашла одну из задач/);

    // Нейросеть недоступна — обычный разбор
    const down = { api, offset: OFFSET, llm: { async ask() { return null; } } };
    assert.match((await handle(body('добавь задачу полить цветы на завтра'), down)).text, /^Добавила «Полить цветы» на завтра/);
  } finally { Date.now = realNow; }
});

test('цвет по важности: ставится сам, ручной цвет не трогаем', async () => {
  const { syncPriorityColors } = require('../src/agent');
  const api = new FakeApi();
  await api.createTask(1, { title: 'a', priority: 3, hex_color: '' });
  await api.createTask(1, { title: 'b', priority: 4, hex_color: 'ff00ff' });
  await api.createTask(1, { title: 'c', priority: 0, hex_color: 'eb5757' });
  await api.createTask(1, { title: 'd', priority: 0, hex_color: '' });
  assert.strictEqual(await syncPriorityColors(api, await api.openTasks()), 2);
  assert.deepStrictEqual(api.tasks.map((t) => t.hex_color), ['f2994a', 'ff00ff', '', '']);
});

test('нейросеть: запрос к Yandex AI Studio', async () => {
  const { createLlm, extractJson } = require('../src/llm');
  assert.strictEqual(createLlm({}), null);
  assert.deepStrictEqual(extractJson('```json\n{"reply":"ок"}\n```'), { reply: 'ок' });
  assert.strictEqual(extractJson('не json'), null);
  let seen;
  const fetchImpl = async (url, opt) => { seen = { url, opt, body: JSON.parse(opt.body) };
    return { ok: true, json: async () => ({ choices: [{ message: { content: '{"reply":"ок"}' } }] }) }; };
  const llm = createLlm({ apiKey: 'KEY', folderId: 'b1gfolder', fetchImpl });
  assert.strictEqual(await llm.ask([{ role: 'user', content: 'привет' }]), '{"reply":"ок"}');
  assert.strictEqual(seen.url, 'https://ai.api.cloud.yandex.net/v1/chat/completions');
  assert.strictEqual(seen.opt.headers.Authorization, 'Api-Key KEY');
  assert.strictEqual(seen.opt.headers['OpenAI-Project'], 'b1gfolder');
  assert.strictEqual(seen.body.model, 'gpt://b1gfolder/aliceai-llm-flash');
  const slow = createLlm({ apiKey: 'K', folderId: 'F', log: { error() {} }, fetchImpl: (u, o) => new Promise((_, rej) => o.signal.addEventListener('abort', () => rej(Object.assign(new Error('a'), { name: 'AbortError' })))) });
  assert.strictEqual(await slow.ask([], { timeoutMs: 50 }), null);
});

test('голос и напоминания для окна: только после входа', async () => {
  const { createServer } = require('../src/server');
  const tts = { async synth(t) { return t === 'ошибка' ? null : Buffer.from('MP3:' + t); } };
  const srv = createServer({
    api: new FakeApi(), cfg: { secret: 'abcdefabcdefabcdef', offset: 180 }, log: { error() {} }, tts,
    notices: (since) => [{ at: since + 1, id: 5, title: 'Оплатить аренду' }],
    verifyUser: async (t) => (t === 'good.jwt.token-1234567890' ? { id: 1 } : null),
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}/alice`;
  const auth = { Authorization: 'Bearer good.jwt.token-1234567890', 'Content-Type': 'application/json' };
  try {
    assert.strictEqual((await fetch(`${base}/tts`, { method: 'POST', body: '{"text":"привет"}' })).status, 401);
    const r = await fetch(`${base}/tts`, { method: 'POST', headers: auth, body: JSON.stringify({ text: 'привет' }) });
    assert.strictEqual(r.headers.get('content-type'), 'audio/mpeg');
    assert.strictEqual(await r.text(), 'MP3:привет');
    assert.strictEqual((await fetch(`${base}/tts`, { method: 'POST', headers: auth, body: JSON.stringify({ text: 'ошибка' }) })).status, 503);
    assert.strictEqual((await fetch(`${base}/notices?since=100`)).status, 401);
    const n = await (await fetch(`${base}/notices?since=100`, { headers: auth })).json();
    assert.deepStrictEqual(n.items, [{ at: 101, id: 5, title: 'Оплатить аренду' }]);
  } finally {
    srv.close();
  }
});

test('секретарь: «очисти список» → вопрос → «да» удаляет всё; память разговора уходит в модель', async () => {
  const api = new FakeApi();
  for (const t of ['A', 'B', 'C']) await api.createTask(1, { title: t });
  const seen = [];
  const llm = { async ask(messages) {
    seen.push(messages);
    const last = messages[messages.length - 1].content;
    if (/очисти/i.test(last)) return JSON.stringify({ actions: [...messages[0].content.matchAll(/id=(\d+)/g)].map((m) => ({ type: 'delete', id: +m[1] })), reply: 'Удалить все задачи?' });
    return JSON.stringify({ actions: [], reply: 'Поняла. Что нужно сделать?' });
  } };
  const ctx = { api, offset: OFFSET, llm };
  const body = (t, st) => ({ request: req(t), state: { session: st || {} }, session: { new: false } });
  let out = await handle(body('Очисти весь список задач'), ctx);
  assert.match(out.text, /^Удалить задачи \(3\): «A», «B», «C»\? Скажите «да» или «нет»\.$/);
  assert.strictEqual(api.tasks.length, 3);
  out = await handle(body('да', out.state), ctx);
  assert.match(out.text, /^Удалила/);
  assert.strictEqual(api.tasks.length, 0);
  assert.strictEqual(seen.length, 1); // «да» не ушло в модель
  // следующая фраза идёт в модель вместе с прошлыми репликами
  await handle(body('а теперь что', out.state), ctx);
  const msgs = seen[1];
  assert.deepStrictEqual(msgs.slice(1, -1).map((m) => m.role), ['user', 'assistant', 'user', 'assistant']);
  assert.strictEqual(msgs[1].content, 'Очисти весь список задач');
  // «нет» снимает вопрос
  for (const t of ['X']) await api.createTask(1, { title: t });
  out = await handle(body('очисти всё'), ctx);
  out = await handle(body('нет', out.state), ctx);
  assert.strictEqual(out.text, 'Хорошо, не удаляю.');
  assert.strictEqual(api.tasks.length, 1);
});

test('голос SpeechKit: выбранный голос из списка, чужой — заменяется на голос по умолчанию', async () => {
  const { createTts } = require('../src/tts');
  const sent = [];
  const fetchImpl = async (u, o) => { sent.push(Object.fromEntries(o.body)); return { ok: true, arrayBuffer: async () => new ArrayBuffer(3) }; };
  const tts = createTts({ apiKey: 'K', folderId: 'F', fetchImpl });
  await tts.synth('привет', { voice: 'zahar' });
  await tts.synth('привет', { voice: 'hacker' });
  assert.deepStrictEqual(sent.map((b) => b.voice), ['zahar', 'marina']);
  assert.strictEqual(sent[0].format, 'mp3');
});
