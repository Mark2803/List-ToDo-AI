'use strict';

// Сервис-посредник: принимает запросы Яндекс Диалогов и работает с задачами в Vikunja.
const http = require('node:http');
const { Vikunja } = require('./vikunja');
const { handle } = require('./skill');
const { startReminders } = require('./reminders');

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

if (!cfg.secret || !cfg.token) {
  console.error('Нужны переменные ALICE_SECRET и VIKUNJA_TOKEN (файл /etc/list-todo-ai/alice.env)');
  process.exit(1);
}

const api = new Vikunja({ baseUrl: cfg.vikunjaUrl, token: cfg.token });
const route = `/alice/${cfg.secret}`;

function send(res, code, obj) {
  const data = JSON.stringify(obj);
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(data) });
  res.end(data);
}

const server = http.createServer((req, res) => {
  if (req.method === 'GET' && req.url === '/alice/health') return send(res, 200, { ok: true });
  if (req.method !== 'POST' || req.url !== route) return send(res, 404, { error: 'not found' });

  let raw = '';
  req.setEncoding('utf8');
  req.on('data', (c) => { raw += c; if (raw.length > 65536) req.destroy(); });
  req.on('end', async () => {
    let body;
    try { body = JSON.parse(raw); } catch { return send(res, 400, { error: 'bad json' }); }
    let out;
    try {
      out = await handle(body, { api, offset: cfg.offset, projectId: cfg.projectId });
    } catch (e) {
      console.error(new Date().toISOString(), e.message);
      out = { text: 'Не получилось связаться со списком задач. Попробуйте ещё раз чуть позже.' };
    }
    send(res, 200, {
      version: body.version || '1.0',
      response: { text: String(out.text).slice(0, 1024), end_session: false },
      session_state: out.state || {},
    });
  });
});

server.listen(cfg.port, cfg.host, () => {
  console.log(`Alice bridge слушает ${cfg.host}:${cfg.port}`);
  startReminders({ api, cfg });
});
