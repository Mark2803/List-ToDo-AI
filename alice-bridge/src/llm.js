'use strict';

// Связь с нейросетью Яндекса (Yandex AI Studio, модель семейства Alice AI / YandexGPT),
// OpenAI-совместимый адрес. Что спрашивать и что делать с ответом — в agent.js.
// Ключи — в /etc/list-todo-ai/alice.env (YANDEX_GPT_API_KEY, YANDEX_GPT_FOLDER_ID), в git их нет.

const DEFAULT_URL = 'https://ai.api.cloud.yandex.net/v1/chat/completions';
const DEFAULT_MODEL = 'aliceai-llm-flash';

// Вынимает JSON-объект из ответа модели (она иногда оборачивает его в ```)
function extractJson(text) {
  const s = String(text || '');
  const a = s.indexOf('{');
  const b = s.lastIndexOf('}');
  if (a < 0 || b <= a) return null;
  try { return JSON.parse(s.slice(a, b + 1)); } catch { return null; }
}

function createLlm({ apiKey, folderId, model = DEFAULT_MODEL, url = DEFAULT_URL, fetchImpl = fetch, log = console } = {}) {
  if (!apiKey || !folderId) return null;
  const modelUri = model.startsWith('gpt://') ? model : `gpt://${folderId}/${model}`;
  return {
    modelUri,
    // messages: [{role, content}] → текст ответа модели или null (нет связи, долго, ошибка)
    async ask(messages, { timeoutMs = 3000, maxTokens = 800 } = {}) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), timeoutMs);
      try {
        const res = await fetchImpl(url, {
          method: 'POST',
          signal: ctrl.signal,
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Api-Key ${apiKey}`,
            'OpenAI-Project': folderId,
          },
          body: JSON.stringify({ model: modelUri, temperature: 0.1, max_tokens: maxTokens, messages }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          log.error(`[llm] ${res.status} ${JSON.stringify(data).slice(0, 300)}`);
          return null;
        }
        return (data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content) || null;
      } catch (e) {
        log.error(`[llm] ${e.name === 'AbortError' ? 'не успела ответить' : e.message}`);
        return null;
      } finally {
        clearTimeout(timer);
      }
    },
  };
}

module.exports = { createLlm, extractJson };
