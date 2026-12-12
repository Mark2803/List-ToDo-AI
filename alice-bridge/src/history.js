'use strict';

// История общения: что сказали (колонка с Алисой или окно на сайте) и что ответил помощник.
// Хранится последние 500 записей в STATE_DIR/history.json.
const fs = require('node:fs');
const path = require('node:path');

function createHistory(dir, { limit = 500 } = {}) {
  const file = dir ? path.join(dir, 'history.json') : null;
  let items = [];
  if (file) { try { items = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { items = []; } }
  let timer = null;
  const save = () => {
    if (!file) return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      try {
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(`${file}.tmp`, JSON.stringify(items));
        fs.renameSync(`${file}.tmp`, file);
      } catch (e) { console.error(`[history] ${e.message}`); }
    }, 500);
    if (timer.unref) timer.unref();
  };
  return {
    add(source, said, reply) {
      const s = String(said || '').trim();
      if (!s || s.toLowerCase() === 'ping') return;
      items.push({ at: new Date().toISOString(), source, said: s.slice(0, 500), reply: String(reply || '').slice(0, 1000) });
      if (items.length > limit) items = items.slice(-limit);
      save();
    },
    list(n = 100) {
      return items.slice(-Math.min(n, limit));
    },
  };
}

module.exports = { createHistory };
