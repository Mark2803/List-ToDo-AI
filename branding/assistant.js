// Окно помощника на todo.tea-master-team.ru: те же команды, что у навыка в Алисе.
// Голос распознаёт браузер (Chrome, Edge, Яндекс Браузер): текст попадает в поле ввода,
// его можно поправить и только потом отправить. Есть ручной ввод и общая история
// (что говорили колонке с Алисой и что писали здесь). Сервер — alice-bridge (/alice/chat, /alice/history),
// пускает только вошедшего в список задач (тот же вход, что у сайта).
(function () {
  'use strict';
  if (window.__tmAssistant) return;
  window.__tmAssistant = true;

  var KEY_LOG = 'tm-assistant-log';
  var KEY_STATE = 'tm-assistant-state';
  var KEY_VOICE = 'tm-assistant-voice';
  var KEY_OPEN = 'tm-assistant-open';
  var KEY_VOICE_NAME = 'tm-assistant-voice-name'; // 'y:marina' — голос Яндекса, 'b:<имя>' — голос браузера
  var YANDEX_VOICES = [['marina', 'Марина'], ['jane', 'Джейн'], ['omazh', 'Омаж'], ['zahar', 'Захар'], ['filipp', 'Филипп'], ['ermil', 'Ермил'], ['madi_ru', 'Мади']];

  var EXAMPLES = [
    ['Добавить', 'завтра в 11 срочно позвонить поставщику улуна'],
    ['Разбить на шаги', 'разбей задачу инвентаризация на подзадачи'],
    ['Что сегодня', 'что у меня сегодня, начни со срочного'],
    ['Выполнено', 'купил пельмени, отметь'],
    ['Перенести', 'перенеси звонок поставщику на пятницу'],
    ['Важность и тип', 'сделай заказ упаковки важным, метка закупка'],
    ['Заметка', 'к задаче заказ упаковки допиши: коробки 20 на 30'],
    ['Напомнить', 'напомни в понедельник в 9 оплатить аренду'],
  ];

  var Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }

  function load(key, def) {
    try { var v = JSON.parse(sessionStorage.getItem(key)); return v === null ? def : v; } catch (e) { return def; }
  }
  function save(key, v) {
    try { sessionStorage.setItem(key, JSON.stringify(v)); } catch (e) { /* без памяти — не страшно */ }
  }

  function token() {
    try { return localStorage.getItem('token') || ''; } catch (e) { return ''; }
  }

  function fmtTime(iso) {
    var d = new Date(iso);
    if (isNaN(d)) return '';
    var p = function (n) { return String(n).padStart(2, '0'); };
    var today = new Date();
    var time = p(d.getHours()) + ':' + p(d.getMinutes());
    return d.toDateString() === today.toDateString() ? time : p(d.getDate()) + '.' + p(d.getMonth() + 1) + ' ' + time;
  }

  // ---------- разметка ----------
  var fab = el('button', 'tma-fab');
  fab.type = 'button';
  fab.title = 'Помощник: команды голосом или текстом';
  fab.setAttribute('aria-label', 'Открыть помощника');
  fab.appendChild(el('span', 'tma-fab-icon'));
  fab.appendChild(el('span', 'tma-fab-text', 'Помощник'));

  var panel = el('section', 'tma-panel');
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-label', 'Помощник списка задач');
  panel.hidden = true;

  var head = el('header', 'tma-head');
  var title = el('div', 'tma-title');
  title.appendChild(el('span', 'tma-fab-icon'));
  var tt = el('div');
  tt.appendChild(el('strong', '', 'Помощник задач'));
  tt.appendChild(el('small', '', 'секретарь на нейросети Яндекса'));
  title.appendChild(tt);
  var voiceBtn = el('button', 'tma-icon-btn', '');
  voiceBtn.type = 'button';
  var closeBtn = el('button', 'tma-icon-btn', '✕');
  closeBtn.type = 'button';
  closeBtn.title = 'Закрыть';
  head.appendChild(title);
  head.appendChild(voiceBtn);
  head.appendChild(closeBtn);

  var tabs = el('nav', 'tma-tabs');
  var tabChat = el('button', 'tma-tab is-active', 'Диалог');
  var tabHist = el('button', 'tma-tab', 'История');
  var tabHelp = el('button', 'tma-tab', 'Как пользоваться');
  [tabChat, tabHist, tabHelp].forEach(function (b) { b.type = 'button'; tabs.appendChild(b); });

  var chatView = el('div', 'tma-view tma-chat');
  var histView = el('div', 'tma-view tma-hist');
  histView.hidden = true;
  var helpView = el('div', 'tma-view tma-help');
  helpView.hidden = true;

  var form = el('form', 'tma-form');
  var status = el('div', 'tma-status');
  var row = el('div', 'tma-row');
  var input = el('textarea', 'tma-input');
  input.rows = 2;
  input.maxLength = 500;
  input.placeholder = 'Напишите или нажмите 🎤 и скажите команду…';
  var micBtn = el('button', 'tma-mic', '🎤');
  micBtn.type = 'button';
  var sendBtn = el('button', 'tma-send', 'Отправить');
  sendBtn.type = 'submit';
  row.appendChild(input);
  row.appendChild(micBtn);
  row.appendChild(sendBtn);
  form.appendChild(status);
  form.appendChild(row);

  panel.appendChild(head);
  panel.appendChild(tabs);
  panel.appendChild(chatView);
  panel.appendChild(histView);
  panel.appendChild(helpView);
  panel.appendChild(form);

  // ---------- подсказки ----------
  function fillInput(text) {
    input.value = text;
    showTab('chat');
    input.focus();
    input.setSelectionRange(text.length, text.length);
    setStatus('Проверьте текст и нажмите «Отправить».');
  }

  function exampleChips(container) {
    var wrap = el('div', 'tma-chips');
    EXAMPLES.forEach(function (ex) {
      var b = el('button', 'tma-chip', ex[0]);
      b.type = 'button';
      b.title = ex[1];
      b.addEventListener('click', function () { fillInput(ex[1]); });
      wrap.appendChild(b);
    });
    container.appendChild(wrap);
  }

  // Выбор голоса: голоса Яндекса (SpeechKit) и русские голоса этого браузера
  var voiceSelect = el('select', 'tma-select');
  function fillVoiceSelect() {
    var cur = voiceChoice();
    voiceSelect.textContent = '';
    var g1 = el('optgroup');
    g1.label = 'Голоса Яндекса';
    YANDEX_VOICES.forEach(function (v) { var o = el('option', '', v[1]); o.value = 'y:' + v[0]; g1.appendChild(o); });
    voiceSelect.appendChild(g1);
    var list = window.speechSynthesis ? window.speechSynthesis.getVoices().filter(function (v) { return /^ru/i.test(v.lang); }) : [];
    if (list.length) {
      var g2 = el('optgroup');
      g2.label = 'Голоса этого браузера';
      list.forEach(function (v) { var o = el('option', '', v.name.replace(/^(Microsoft|Google)\s*/, '')); o.value = 'b:' + v.name; g2.appendChild(o); });
      voiceSelect.appendChild(g2);
    }
    voiceSelect.value = cur;
    if (voiceSelect.value !== cur) voiceSelect.value = 'y:marina';
  }
  voiceSelect.addEventListener('change', function () {
    try { localStorage.setItem(KEY_VOICE_NAME, voiceSelect.value); } catch (e) { /* */ }
    yandexVoice = true; // новый выбор — пробуем снова
    pickVoice();
  });

  function buildHelp() {
    helpView.appendChild(el('h4', '', 'Голос ответов'));
    var vrow = el('div', 'tma-voice-row');
    vrow.appendChild(voiceSelect);
    var listen = el('button', 'tma-refresh', '▶ Послушать');
    listen.type = 'button';
    listen.addEventListener('click', function () {
      try { localStorage.setItem(KEY_VOICE, '1'); } catch (e) { /* */ }
      renderVoice();
      speak('Здравствуйте, Марк! Я ваш секретарь. Что запланируем?');
    });
    vrow.appendChild(listen);
    helpView.appendChild(vrow);
    helpView.appendChild(el('p', 'tma-muted', 'Голоса Яндекса звучат естественнее, но нужен доступ ключа к SpeechKit. Без него говорит голос браузера.'));
    fillVoiceSelect();
    if (window.speechSynthesis) window.speechSynthesis.addEventListener('voiceschanged', fillVoiceSelect);
    helpView.appendChild(el('h4', '', 'Как дать команду'));
    var ol = el('ol');
    ['Нажмите 🎤 и скажите команду (или напишите её в поле внизу).',
      'Распознанный текст появится в поле — поправьте, если что-то не так.',
      'Нажмите «Отправить» или Enter. Секретарь ответит голосом (выключить — 🔊 вверху) и текстом в диалоге.',
    ].forEach(function (t) { ol.appendChild(el('li', '', t)); });
    helpView.appendChild(ol);
    helpView.appendChild(el('h4', '', 'Примеры — нажмите, чтобы вставить в поле'));
    var list = el('ul', 'tma-examples');
    EXAMPLES.forEach(function (ex) {
      var li = el('li');
      var b = el('button', 'tma-example', '«' + ex[1] + '»');
      b.type = 'button';
      b.addEventListener('click', function () { fillInput(ex[1]); });
      li.appendChild(el('span', 'tma-example-name', ex[0] + ':'));
      li.appendChild(b);
      list.appendChild(li);
    });
    helpView.appendChild(list);
    helpView.appendChild(el('h4', '', 'Говорите как обычно'));
    helpView.appendChild(el('p', '', 'Фразы разбирает нейросеть Яндекса (Alice AI): можно говорить своими словами и сразу о нескольких делах. '
      + 'Она создаёт и переносит задачи, отмечает выполненные, ставит важность (цвет полосы на Ганте: срочно — красный, '
      + 'важно — оранжевый, средне — жёлтый), метки-типы, заметки и подзадачи, напоминания (приходят в Telegram и звучат здесь). '
      + 'Удаляет только после вашего «да».'));
    helpView.appendChild(el('h4', '', 'С колонки или телефона'));
    helpView.appendChild(el('p', '', 'Скажите «Алиса, запусти навык …» (название, которое вы задали в Яндекс Диалогах), а потом своими словами, что сделать. '
      + 'Работает тот же секретарь. Всё сказанное видно во вкладке «История».'));
    helpView.appendChild(el('p', 'tma-muted', Recognition
      ? 'Голосовой ввод работает в этом браузере. При первом нажатии 🎤 браузер спросит разрешение на микрофон.'
      : 'Этот браузер не умеет распознавать речь — пишите текстом или откройте сайт в Chrome, Edge или Яндекс Браузере.'));
  }

  // ---------- диалог ----------
  var log = load(KEY_LOG, []);
  var state = load(KEY_STATE, {});

  function bubble(item) {
    var b = el('div', 'tma-msg tma-' + item.who);
    b.appendChild(el('div', 'tma-msg-text', item.text));
    if (item.refresh) {
      var r = el('button', 'tma-refresh', '↻ Обновить страницу, чтобы увидеть изменения');
      r.type = 'button';
      r.addEventListener('click', function () { location.reload(); });
      b.appendChild(r);
    }
    if (item.login) {
      var a = el('a', 'tma-refresh', 'Войти');
      a.href = '/login';
      b.appendChild(a);
    }
    if (item.at) b.appendChild(el('div', 'tma-msg-time', fmtTime(item.at)));
    return b;
  }

  function renderChat() {
    chatView.textContent = '';
    if (!log.length) {
      var hello = el('div', 'tma-hello');
      hello.appendChild(el('p', '', 'Здравствуйте! Скажите или напишите, что сделать со списком задач. Например:'));
      exampleChips(hello);
      chatView.appendChild(hello);
    }
    log.forEach(function (item) { chatView.appendChild(bubble(item)); });
    chatView.scrollTop = chatView.scrollHeight;
  }

  function push(item) {
    item.at = item.at || new Date().toISOString();
    log.push(item);
    if (log.length > 60) log = log.slice(-60);
    save(KEY_LOG, log);
    renderChat();
  }

  function setStatus(text, kind) {
    status.textContent = text || '';
    status.className = 'tma-status' + (kind ? ' is-' + kind : '');
  }

  // Ответы голосом: сначала голос Яндекса (SpeechKit через наш сервер), если недоступен — голос браузера
  var audio = null;
  var yandexVoice = true;
  function voiceChoice() {
    try { return localStorage.getItem(KEY_VOICE_NAME) || 'y:marina'; } catch (e) { return 'y:marina'; }
  }
  // Голос браузера. В Chrome: русский голос выбираем явно (иначе бывает тишина),
  // и не вызываем cancel() прямо перед speak() — из-за этого Chrome иногда молчит.
  var ruVoice = null;
  function pickVoice() {
    if (!window.speechSynthesis) return;
    var list = window.speechSynthesis.getVoices() || [];
    var ru = list.filter(function (v) { return /^ru/i.test(v.lang); });
    var chosen = voiceChoice();
    if (chosen.indexOf('b:') === 0) {
      var exact = ru.filter(function (v) { return v.name === chosen.slice(2); })[0];
      if (exact) { ruVoice = exact; return; }
    }
    ruVoice = ru.filter(function (v) { return /google/i.test(v.name); })[0]
      || ru.filter(function (v) { return /(svetlana|irina|dariya|natalia|ekaterina)/i.test(v.name); })[0]
      || ru[0] || null;
  }
  if (window.speechSynthesis) {
    pickVoice();
    window.speechSynthesis.onvoiceschanged = pickVoice;
  }
  function browserSpeak(text) {
    var ss = window.speechSynthesis;
    if (!ss) { setStatus('Этот браузер не умеет говорить вслух.', 'error'); return; }
    if (!ruVoice) pickVoice();
    var go = function () {
      try {
        var u = new SpeechSynthesisUtterance(String(text).replace(/[«»]/g, ''));
        u.lang = 'ru-RU';
        if (ruVoice) u.voice = ruVoice;
        u.onerror = function (e) {
          if (e.error === 'not-allowed') setStatus('Браузер не дал говорить вслух: нажмите на окно помощника и повторите.', 'error');
        };
        ss.resume(); // Chrome иногда «засыпает» на паузе
        ss.speak(u);
      } catch (e) { /* не страшно */ }
    };
    if (ss.speaking || ss.pending) { ss.cancel(); setTimeout(go, 150); } else go();
  }
  function stopSpeaking() {
    if (audio) { try { audio.pause(); } catch (e) { /* */ } audio = null; }
    if (window.speechSynthesis) window.speechSynthesis.cancel();
  }
  function speak(text) {
    if (!voiceOn() || !text) return;
    if (audio) { try { audio.pause(); } catch (e) { /* */ } audio = null; }
    var choice = voiceChoice();
    if (choice.indexOf('y:') !== 0 || !yandexVoice || !token()) { browserSpeak(text); return; }
    fetch('/alice/tts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token() },
      body: JSON.stringify({ text: String(text).slice(0, 900), voice: choice.slice(2) }),
    }).then(function (res) {
      if (res.status === 503) { // ключ без права на голос — дальше голосом браузера
        yandexVoice = false;
        setStatus('Голос Яндекса пока недоступен (ключу нужен доступ к SpeechKit) — говорю голосом браузера.');
      }
      if (!res.ok) throw new Error('tts');
      return res.blob();
    }).then(function (blob) {
      audio = new Audio(URL.createObjectURL(blob));
      return audio.play();
    }).catch(function () { browserSpeak(text); });
  }

  var busy = false;
  function send(text) {
    text = String(text || '').trim();
    if (!text || busy) return;
    if (wantListen) stopListening(' '); // отправили — микрофон выключаем, чтобы новый текст не смешался
    if (!token()) {
      push({ who: 'bot', text: 'Сначала войдите в список задач — помощник работает только для вас.', login: true });
      return;
    }
    busy = true;
    sendBtn.disabled = true;
    push({ who: 'me', text: text });
    input.value = '';
    setStatus('Секретарь думает…');
    fetch('/alice/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token() },
      body: JSON.stringify({ text: text, state: state }),
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (data) { return { status: res.status, data: data }; });
    }).then(function (r) {
      if (r.status === 401) {
        push({ who: 'bot', text: 'Вход устарел. Войдите в список задач ещё раз.', login: true });
        return;
      }
      if (r.status !== 200) {
        push({ who: 'bot', text: (r.data && r.data.error) || 'Не получилось, попробуйте ещё раз.' });
        return;
      }
      state = r.data.state || {};
      save(KEY_STATE, state);
      push({ who: 'bot', text: r.data.text, refresh: Boolean(r.data.changed) });
      speak(r.data.text);
    }).catch(function () {
      push({ who: 'bot', text: 'Нет связи с сервером. Проверьте интернет и попробуйте ещё раз.' });
    }).then(function () {
      busy = false;
      sendBtn.disabled = false;
      setStatus('');
      if (histLoaded) loadHistory();
    });
  }

  form.addEventListener('submit', function (e) { e.preventDefault(); send(input.value); });
  input.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(input.value); }
  });

  // ---------- микрофон ----------
  // Браузер сам останавливает распознавание после короткой паузы. Поэтому, пока вы не нажали 🎤 ещё раз,
  // мы запускаем его заново и дописываем текст. Ничего не отправляется само.
  var rec = null;
  var wantListen = false;   // вы включили микрофон и не выключали
  var finalText = '';       // уже распознанное (окончательно)
  var fatal = false;        // запрет микрофона — не перезапускать

  function stopListening(note) {
    wantListen = false;
    micBtn.classList.remove('is-on');
    if (rec) { try { rec.stop(); } catch (e) { /* уже остановлен */ } }
    if (note) setStatus(note);
    else if (input.value.trim()) setStatus('Проверьте текст и нажмите «Отправить» (или Enter).');
    else setStatus('');
    input.focus();
  }

  function startRec() {
    rec = new Recognition();
    rec.lang = 'ru-RU';
    rec.interimResults = true;
    rec.continuous = true;
    rec.onresult = function (ev) {
      var interim = '';
      for (var i = ev.resultIndex; i < ev.results.length; i++) {
        var t = ev.results[i][0].transcript;
        if (ev.results[i].isFinal) finalText = (finalText + ' ' + t).replace(/\s+/g, ' ').trim();
        else interim += t;
      }
      input.value = (finalText + ' ' + interim).replace(/\s+/g, ' ').trim();
    };
    rec.onerror = function (ev) {
      if (ev.error === 'no-speech' || ev.error === 'aborted') return; // пауза — просто слушаем дальше
      if (ev.error === 'not-allowed' || ev.error === 'service-not-allowed') {
        fatal = true;
        stopListening('Браузер не дал доступ к микрофону. Разрешите его (значок слева от адреса сайта).');
        status.classList.add('is-error');
        return;
      }
      if (ev.error === 'network') { fatal = true; stopListening('Распознавание речи недоступно: нет связи с сервисом браузера.'); return; }
      setStatus('Помеха при распознавании (' + ev.error + '), слушаю дальше…', 'live');
    };
    rec.onend = function () {
      if (wantListen && !fatal) {
        try { startRec(); return; } catch (e) { /* не вышло — выключаем */ }
      }
      if (wantListen) stopListening();
    };
    rec.start();
  }

  if (!Recognition) {
    micBtn.disabled = true;
    micBtn.title = 'Голосовой ввод работает в Chrome, Edge и Яндекс Браузере';
  } else {
    micBtn.title = 'Включить микрофон (текст можно будет поправить). Нажмите ещё раз, чтобы выключить';
    micBtn.addEventListener('click', function () {
      if (wantListen) { stopListening(); return; }
      fatal = false;
      finalText = input.value.trim();
      try {
        wantListen = true;
        startRec();
        micBtn.classList.add('is-on');
        setStatus('Слушаю… Говорите, паузы не страшны. Закончили — нажмите 🎤 ещё раз.', 'live');
      } catch (e) {
        wantListen = false;
        setStatus('Микрофон сейчас недоступен.', 'error');
      }
    });
  }

  // ---------- озвучка ответов ----------
  function voiceOn() {
    try { return localStorage.getItem(KEY_VOICE) !== '0'; } catch (e) { return true; } // по умолчанию включено
  }
  function renderVoice() {
    voiceBtn.textContent = voiceOn() ? '🔊' : '🔇';
    voiceBtn.title = voiceOn() ? 'Ответы читаются вслух (нажмите, чтобы выключить)' : 'Читать ответы вслух';
  }
  voiceBtn.addEventListener('click', function () {
    try { localStorage.setItem(KEY_VOICE, voiceOn() ? '0' : '1'); } catch (e) { /* ничего */ }
    if (!voiceOn()) stopSpeaking();
    renderVoice();
  });


  // ---------- напоминания голосом ----------
  // Раз в минуту спрашиваем сервер, не пришло ли напоминание; если да — пишем в диалог и говорим вслух
  var noticeSince = Date.now();
  function checkNotices() {
    if (!token() || document.hidden) return;
    fetch('/alice/notices?since=' + noticeSince, { headers: { Authorization: 'Bearer ' + token() }, cache: 'no-store' })
      .then(function (res) { return res.ok ? res.json() : null; })
      .then(function (d) {
        if (!d) return;
        noticeSince = d.now || Date.now();
        (d.items || []).forEach(function (it) {
          var text = 'Напоминание: ' + it.title;
          push({ who: 'bot', text: '⏰ ' + text });
          speak(text);
          if (panel.hidden) fab.classList.add('has-notice');
        });
      }).catch(function () { /* нет связи — попробуем позже */ });
  }

  // ---------- история ----------
  var histLoaded = false;
  function loadHistory() {
    histLoaded = true;
    if (!token()) {
      histView.textContent = '';
      histView.appendChild(el('p', 'tma-muted', 'Войдите в список задач, чтобы увидеть историю.'));
      return;
    }
    fetch('/alice/history', { headers: { Authorization: 'Bearer ' + token() }, cache: 'no-store' })
      .then(function (res) { return res.json().then(function (d) { return { status: res.status, data: d }; }); })
      .then(function (r) {
        histView.textContent = '';
        var bar = el('div', 'tma-hist-bar');
        bar.appendChild(el('span', 'tma-muted', 'Колонка с Алисой и это окно, последние 200 команд'));
        var again = el('button', 'tma-icon-btn', '↻');
        again.type = 'button';
        again.title = 'Обновить историю';
        again.addEventListener('click', loadHistory);
        bar.appendChild(again);
        histView.appendChild(bar);
        if (r.status === 401) { histView.appendChild(el('p', 'tma-muted', 'Вход устарел — войдите заново.')); return; }
        var items = (r.data && r.data.items) || [];
        if (!items.length) { histView.appendChild(el('p', 'tma-muted', 'Пока пусто.')); return; }
        items.slice().reverse().forEach(function (it) {
          var card = el('div', 'tma-hist-item');
          var top = el('div', 'tma-hist-top');
          top.appendChild(el('span', 'tma-badge tma-badge-' + it.source, it.source === 'alice' ? 'Алиса' : 'Сайт'));
          top.appendChild(el('span', 'tma-muted', fmtTime(it.at)));
          var rep = el('button', 'tma-link', 'Повторить');
          rep.type = 'button';
          rep.title = 'Вставить эту команду в поле ввода';
          rep.addEventListener('click', function () { fillInput(it.said); });
          top.appendChild(rep);
          card.appendChild(top);
          card.appendChild(el('div', 'tma-hist-said', '«' + it.said + '»'));
          card.appendChild(el('div', 'tma-hist-reply', it.reply));
          histView.appendChild(card);
        });
      })
      .catch(function () {
        histView.textContent = '';
        histView.appendChild(el('p', 'tma-muted', 'Не удалось загрузить историю. Проверьте интернет.'));
      });
  }

  // ---------- вкладки, открыть/закрыть ----------
  function showTab(name) {
    chatView.hidden = name !== 'chat';
    histView.hidden = name !== 'hist';
    helpView.hidden = name !== 'help';
    tabChat.classList.toggle('is-active', name === 'chat');
    tabHist.classList.toggle('is-active', name === 'hist');
    tabHelp.classList.toggle('is-active', name === 'help');
    if (name === 'hist') loadHistory();
    if (name === 'chat') chatView.scrollTop = chatView.scrollHeight;
  }
  tabChat.addEventListener('click', function () { showTab('chat'); });
  tabHist.addEventListener('click', function () { showTab('hist'); });
  tabHelp.addEventListener('click', function () { showTab('help'); });

  function setOpen(open) {
    panel.hidden = !open;
    fab.hidden = open;
    save(KEY_OPEN, open);
    if (open) { fab.classList.remove('has-notice'); renderChat(); input.focus(); }
  }
  fab.addEventListener('click', function () { setOpen(true); });
  closeBtn.addEventListener('click', function () { setOpen(false); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !panel.hidden) setOpen(false); });

  // Кнопку показываем только вошедшему и не на страницах входа/регистрации
  function updateVisibility() {
    var authPage = /^\/(login|register|get-password-reset|password-reset|openid)/.test(location.pathname);
    var show = Boolean(token()) && !authPage;
    fab.style.display = show ? '' : 'none';
    if (!show && !panel.hidden) setOpen(false);
  }

  function mount() {
    document.body.appendChild(fab);
    document.body.appendChild(panel);
    buildHelp();
    renderVoice();
    renderChat();
    if (load(KEY_OPEN, false)) setOpen(true);
    updateVisibility();
    setInterval(updateVisibility, 1500); // вход/выход и переходы внутри сайта
    setInterval(checkNotices, 60000);
  }

  if (document.body) mount(); else document.addEventListener('DOMContentLoaded', mount);
})();
