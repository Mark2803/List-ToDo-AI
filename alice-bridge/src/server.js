'use strict';

// Сервис-посредник: принимает запросы Яндекс Диалогов и окна помощника на сайте и работает с задачами в Vikunja.
//   POST /alice/<секрет>  — навык Алисы (Яндекс)
//   POST /alice/chat      — окно помощника на todo.tea-master-team.ru (только для вошедшего в Vikunja)
//   GET  /alice/history   — история общения (колонка и сайт), тоже только для вошедшего
const http = require('node:http');
const crypto = require('node:crypto');
const { Vikunja } = require('./vikunja');
const { handle } = require('./skill');
const { tokenize } = require('./parse');
const { startReminders } = require('./reminders');
const { createHistory } = require('./history');

const cfg = {
  port: Number(process.env.PORT || 3500),
  host: process.env.HOST || '127.0.0.1',
  secret: process.env.ALICE_SECRET || '',
  vikunjaUrl: process.env.VIKUNJA_URL || 'http://127.0.0.1:3456',
  token: process.env.VIKUNJA_TOKEN || '',
  projectId: Number(process.env.VIKUNJA_PROJECT_ID || 0) || null,
  offset: Number(process.env.TZ_OFFSET_MINUTES || 180),
  publicUrl: process.env.PUBLIC_URL || 'https://todo.tea-master-team.ru',
  // Напоминания в Telegram (бот и посредник — как у админки магазина)
  telegramToken: process.env.TELEGRAM_BOT_TOKEN || '',
  telegramChatId: process.env.TELEGRAM_CHAT_ID || '',
  telegramApiBase: process.env.TELEGRAM_API_BASE_URL || 'https://api.telegram.org',
  stateDir: process.env.STATE_DIRECTORY || process.env.STATE_DIR || '/var/lib/alice-bridge',
};

function send(res, code, obj) {
  const data = JSON.stringify(obj);
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(data), 'Cache-Control': 'no-store' });
  res.end(data);
}

function readBody(req, limit = 65536) {
  return new Promise((resolve) => {
    let raw = '';
    req.setEncoding('utf8');
    req.on('data', (c) => { raw += c; if (raw.length > limit) req.destroy(); });
    req.on('end', () => { try { resolve(JSON.parse(raw)); } catch { resolve(null); } });
    req.on('error', () => resolve(null));
  });
}

// Запрос из окна помощника → в том же виде, что присылает Яндекс (без разметки дат: даты разбираем сами)
function chatToAliceBody(text, state) {
  const original = String(text || '').slice(0, 500);
  const tokens = tokenize(original.replace(/(\d{1,2})[:.](\d{2})\b/g, '$1 $2'));
  return {
    version: '1.0',
    session: { new: false },
    request: { command: tokens.join(' '), original_utterance: original, nlu: { tokens, entities: [] } },
    state: { session: state && typeof state === 'object' ? state : {} },
  };
}

function createServer({ api, cfg: c, log = console, verifyUser, history = createHistory(null) }) {
  const route = `/alice/${c.secret}`;
  const checkUser = verifyUser || ((t) => api.userFromToken(t));
  const verified = new Map(); // sha256(токен) → до какого момента вход подтверждён
  const hits = new Map(); // ограничение частоты: адрес → время запросов

  async function isLoggedIn(req) {
    const m = String(req.headers.authorization || '').match(/^Bearer\s+([A-Za-z0-9._-]{20,4000})$/);
    if (!m) return false;
    const key = crypto.createHash('sha256').update(m[1]).digest('hex');
    const until = verified.get(key);
    if (until && until > Date.now()) return true;
    const user = await checkUser(m[1]).catch(() => null);
    if (!user) return false;
    verified.set(key, Date.now() + 5 * 60000);
    if (verified.size > 100) verified.delete(verified.keys().next().value);
    return true;
  }

  function tooMany(req) {
    const ip = String(req.headers['x-real-ip'] || req.socket.remoteAddress);
    const now = Date.now();
    const list = (hits.get(ip) || []).filter((t) => now - t < 60000);
    list.push(now);
    hits.set(ip, list);
    return list.length > 60;
  }

  async function run(body) {
    try {
      return await handle(body, { api, offset: c.offset, projectId: c.projectId });
    } catch (e) {
      log.error(new Date().toISOString(), e.message);
      return { text: 'Не получилось связаться со списком задач. Попробуйте ещё раз чуть позже.' };
    }
  }

  return http.createServer(async (req, res) => {
    if (req.method === 'GET' && req.url === '/alice/health') return send(res, 200, { ok: true });

    if (req.method === 'GET' && req.url.startsWith('/alice/history')) {
      if (tooMany(req)) return send(res, 429, { error: 'Слишком много запросов, подождите минуту' });
      if (!(await isLoggedIn(req))) return send(res, 401, { error: 'Войдите в список задач' });
      return send(res, 200, { items: history.list(200) });
    }

    if (req.method === 'POST' && req.url === '/alice/chat') {
      if (tooMany(req)) return send(res, 429, { error: 'Слишком много запросов, подождите минуту' });
      if (!(await isLoggedIn(req))) return send(res, 401, { error: 'Войдите в список задач' });
      const body = await readBody(req, 8192);
      if (!body || typeof body.text !== 'string' || !body.text.trim()) return send(res, 400, { error: 'Пустой запрос' });
      const out = await run(chatToAliceBody(body.text, body.state));
      history.add('site', body.text, out.text);
      return send(res, 200, { text: String(out.text).slice(0, 2000), state: out.state || {}, changed: Boolean(out.changed) });
    }

    if (c.secret && req.method === 'POST' && req.url === route) {
      const body = await readBody(req);
      if (!body) return send(res, 400, { error: 'bad json' });
      const out = await run(body);
      history.add('alice', body.request && body.request.original_utterance, out.text);
      return send(res, 200, {
        version: body.version || '1.0',
        response: { text: String(out.text).slice(0, 1024), end_session: false },
        session_state: out.state || {},
      });
    }
    return send(res, 404, { error: 'not found' });
  });
}

if (require.main === module) {
  if (!cfg.secret || !cfg.token) {
    console.error('Нужны переменные ALICE_SECRET и VIKUNJA_TOKEN (файл /etc/list-todo-ai/alice.env)');
    process.exit(1);
  }
  const api = new Vikunja({ baseUrl: cfg.vikunjaUrl, token: cfg.token });
  createServer({ api, cfg, history: createHistory(cfg.stateDir) }).listen(cfg.port, cfg.host, () => {
    console.log(`Alice bridge слушает ${cfg.host}:${cfg.port}`);
    startReminders({ api, cfg });
  });
}

module.exports = { createServer, chatToAliceBody };
