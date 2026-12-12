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
