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
      if (method === 'GET' && path === '/projects') return [{ id: 1, title: 'Inbox' }, { id: -1, title: 'Фильтр' }];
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
