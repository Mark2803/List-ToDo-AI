'use strict';

// Голос для ответов на сайте: Yandex SpeechKit (тот же ключ, что у нейросети). Если ключ не даёт права
// на синтез речи — сайт говорит голосом браузера.
const URL_TTS = 'https://tts.api.cloud.yandex.net/speech/v1/tts:synthesize';

function createTts({ apiKey, folderId, voice = 'alena', fetchImpl = fetch, log = console } = {}) {
  if (!apiKey) return null;
  let disabledUntil = 0; // после отказа в доступе не дёргаем SpeechKit час
  return {
    async synth(text, { timeoutMs = 6000 } = {}) {
      if (Date.now() < disabledUntil) return null;
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), timeoutMs);
      try {
        const form = new URLSearchParams({ text: String(text).slice(0, 1000), lang: 'ru-RU', voice, format: 'mp3', speed: '1.1' });
        if (folderId) form.set('folderId', folderId);
        const res = await fetchImpl(URL_TTS, {
          method: 'POST', signal: ctrl.signal, body: form,
          headers: { Authorization: `Api-Key ${apiKey}`, 'Content-Type': 'application/x-www-form-urlencoded' },
        });
        if (!res.ok) {
          const t = await res.text().catch(() => '');
          log.error(`[tts] ${res.status} ${t.slice(0, 200)}`);
          if (res.status === 401 || res.status === 403) disabledUntil = Date.now() + 3600000;
          return null;
        }
        return Buffer.from(await res.arrayBuffer());
      } catch (e) {
        log.error(`[tts] ${e.name === 'AbortError' ? 'долго' : e.message}`);
        return null;
      } finally {
        clearTimeout(timer);
      }
    },
  };
}

module.exports = { createTts };
