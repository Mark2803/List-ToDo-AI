'use strict';

// Напоминания Vikunja → Telegram (тот же бот и посредник Cloudflare, что у админки магазина).
// Раз в минуту читаем открытые задачи, и если время напоминания пришло — отправляем сообщение.
// Что уже отправлено, помним в файле (STATE_DIR/sent.json), чтобы не повторять после перезапуска.
const fs = require('node:fs');
const path = require('node:path');

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function telegramSender({ token, chatId, apiBase }, fetchImpl = fetch) {
  return async (text) => {
    const res = await fetchImpl(`${apiBase.replace(/\/+$/, '')}/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text, parse_mode: 'HTML', disable_web_page_preview: true }),
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) throw new Error(`Telegram ответил ${res.status}`);
  };
}

function fmtLocal(iso, offset) {
  const d = new Date(Date.parse(iso) + offset * 60000);
  const p = (n) => String(n).padStart(2, '0');
  return `${p(d.getUTCDate())}.${p(d.getUTCMonth() + 1)} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
}

function reminderText(task, { offset, publicUrl }) {
  const due = task.due_date && !task.due_date.startsWith('0001') ? `\nСрок: ${fmtLocal(task.due_date, offset)}` : '';
  const desc = task.description ? `\n${esc(String(task.description).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 300))}` : '';
  const link = publicUrl ? `\n${publicUrl.replace(/\/+$/, '')}/tasks/${task.id}` : '';
  return `⏰ <b>Напоминание</b>\n${esc(task.title)}${due}${desc}${link}`;
}

function loadState(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}

function saveState(file, state) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(`${file}.tmp`, JSON.stringify(state));
  fs.renameSync(`${file}.tmp`, file);
}

// Недавние напоминания — окно помощника на сайте озвучивает их (GET /alice/notices)
const recent = [];
function recentReminders(sinceMs) {
  return recent.filter((r) => r.at > sinceMs);
}

// Один проход. state = { since: мс, sent: { "задача:время": мс } }
async function checkReminders({ api, send, state, nowMs = Date.now(), offset = 180, publicUrl = '', log = console }) {
  const tasks = await api.openTasks();
  let sent = 0;
  for (const task of tasks) {
    for (const r of task.reminders || []) {
      const at = Date.parse(r.reminder);
      if (!Number.isFinite(at) || at > nowMs || at <= state.since) continue;
      const key = `${task.id}:${r.reminder}`;
      if (state.sent[key]) continue;
      try {
        await send(reminderText(task, { offset, publicUrl }));
        state.sent[key] = nowMs;
        recent.push({ at: nowMs, id: task.id, title: task.title });
        if (recent.length > 50) recent.shift();
        sent++;
      } catch (err) {
        log.error(`[reminders] задача ${task.id}: ${err.message}`);
        return sent; // повторим в следующий раз, since не двигаем
      }
    }
  }
  // Старше двух суток — забываем; новые напоминания ищем начиная с «минуту назад» (запас на задержки)
  for (const [k, t] of Object.entries(state.sent)) if (nowMs - t > 2 * 86400000) delete state.sent[k];
  state.since = Math.max(state.since, nowMs - 2 * 86400000);
  return sent;
}

function startReminders({ api, cfg, log = console }) {
  if (!cfg.telegramToken || !cfg.telegramChatId) {
    log.log('Напоминания в Telegram выключены (нет TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID)');
    return null;
  }
  const send = telegramSender({ token: cfg.telegramToken, chatId: cfg.telegramChatId, apiBase: cfg.telegramApiBase });
  const file = path.join(cfg.stateDir, 'sent.json');
  // При первом запуске не шлём старые напоминания: только с «10 минут назад»
  const state = loadState(file) || { since: Date.now() - 10 * 60000, sent: {} };
  let busy = false;
  const tick = async () => {
    if (busy) return;
    busy = true;
    try {
      const n = await checkReminders({ api, send, state, offset: cfg.offset, publicUrl: cfg.publicUrl, log });
      if (n) saveState(file, state);
    } catch (err) {
      log.error(`[reminders] ${err.message}`);
    } finally {
      busy = false;
    }
  };
  const timer = setInterval(tick, 60000);
  tick();
  log.log('Напоминания в Telegram включены, проверка раз в минуту');
  return timer;
}

module.exports = { telegramSender, reminderText, checkReminders, startReminders, recentReminders };
