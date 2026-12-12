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

  var EXAMPLES = [
    ['Добавить', 'добавь задачу купить улун на завтра'],
    ['Напомнить', 'напомни позвонить поставщику в пятницу в 11'],
    ['На несколько дней', 'добавь задачу инвентаризация с понедельника на 3 дня'],
    ['Что сегодня', 'что у меня сегодня'],
    ['Что завтра', 'что у меня завтра'],
    ['Выполнено', 'выполнил купить улун'],
    ['Перенести', 'перенеси инвентаризация на 20 декабря'],
    ['Удалить', 'удали задачу купить улун'],
    ['Заметка', 'добавь заметку к задаче купить улун: взять 500 грамм'],
    ['Прочитать заметки', 'прочитай заметки к задаче купить улун'],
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
  tt.appendChild(el('small', '', 'понимает те же команды, что Алиса'));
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

  function buildHelp() {
    helpView.appendChild(el('h4', '', 'Как дать команду'));
    var ol = el('ol');
    ['Нажмите 🎤 и скажите команду (или напишите её в поле внизу).',
      'Распознанный текст появится в поле — поправьте, если что-то не так.',
      'Нажмите «Отправить» или Enter. Ответ появится в диалоге (и прозвучит, если включён 🔊).',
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
    helpView.appendChild(el('h4', '', 'Заметки к задаче'));
    helpView.appendChild(el('p', '', 'Заметка записывается в описание задачи (его видно, если открыть задачу). '
      + 'Скажите «добавь заметку к задаче …» — если не назвали текст, помощник переспросит «Что записать?». '
      + 'Читать: «прочитай заметки к задаче …».'));
    helpView.appendChild(el('h4', '', 'А как же Алиса?'));
    helpView.appendChild(el('p', '', 'Саму Алису встроить в сайт нельзя — Яндекс этого не разрешает. Это окно — помощник, '
      + 'который понимает те же самые фразы и меняет тот же список. На колонке или в телефоне скажите: '
      + '«Алиса, запусти навык …» (название навыка, которое вы задали в Яндекс Диалогах), а потом команду. '
      + 'Всё, что вы говорили Алисе, видно во вкладке «История».'));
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

  function speak(text) {
    if (!voiceOn() || !window.speechSynthesis) return;
    try {
      window.speechSynthesis.cancel();
      var u = new SpeechSynthesisUtterance(text);
      u.lang = 'ru-RU';
      window.speechSynthesis.speak(u);
    } catch (e) { /* не страшно */ }
  }

  var busy = false;
  function send(text) {
    text = String(text || '').trim();
    if (!text || busy) return;
    if (!token()) {
      push({ who: 'bot', text: 'Сначала войдите в список задач — помощник работает только для вас.', login: true });
      return;
    }
    busy = true;
    sendBtn.disabled = true;
    push({ who: 'me', text: text });
    input.value = '';
    setStatus('Думаю…');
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
  var rec = null;
  var listening = false;
  var baseText = '';
  if (!Recognition) {
    micBtn.disabled = true;
    micBtn.title = 'Голосовой ввод работает в Chrome, Edge и Яндекс Браузере';
  } else {
    micBtn.title = 'Сказать команду (текст можно будет поправить)';
    micBtn.addEventListener('click', function () {
      if (listening) { rec.stop(); return; }
      rec = new Recognition();
      rec.lang = 'ru-RU';
      rec.interimResults = true;
      rec.continuous = false;
      baseText = input.value.trim() ? input.value.trim() + ' ' : '';
      rec.onresult = function (ev) {
        var text = '';
        for (var i = 0; i < ev.results.length; i++) text += ev.results[i][0].transcript;
        input.value = baseText + text;
      };
      rec.onerror = function (ev) {
        var msg = ev.error === 'not-allowed' || ev.error === 'service-not-allowed'
          ? 'Браузер не дал доступ к микрофону. Разрешите его (значок слева от адреса сайта).'
          : ev.error === 'no-speech' ? 'Ничего не услышала. Нажмите 🎤 и говорите.' : 'Не получилось распознать: ' + ev.error;
        setStatus(msg, 'error');
      };
      rec.onend = function () {
        listening = false;
        micBtn.classList.remove('is-on');
        if (input.value.trim()) {
          setStatus('Проверьте текст и нажмите «Отправить» (или Enter).');
          input.focus();
        } else if (!status.classList.contains('is-error')) setStatus('');
      };
      try {
        rec.start();
        listening = true;
        micBtn.classList.add('is-on');
        setStatus('Слушаю… Говорите. Нажмите 🎤 ещё раз, чтобы остановить.', 'live');
      } catch (e) {
        setStatus('Микрофон сейчас недоступен.', 'error');
      }
    });
  }

  // ---------- озвучка ответов ----------
  function voiceOn() {
    try { return localStorage.getItem(KEY_VOICE) === '1'; } catch (e) { return false; }
  }
  function renderVoice() {
    voiceBtn.textContent = voiceOn() ? '🔊' : '🔇';
    voiceBtn.title = voiceOn() ? 'Ответы читаются вслух (нажмите, чтобы выключить)' : 'Читать ответы вслух';
  }
  voiceBtn.addEventListener('click', function () {
    try { localStorage.setItem(KEY_VOICE, voiceOn() ? '0' : '1'); } catch (e) { /* ничего */ }
    if (!voiceOn() && window.speechSynthesis) window.speechSynthesis.cancel();
    renderVoice();
  });
  if (!window.speechSynthesis) voiceBtn.hidden = true;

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
    if (open) { renderChat(); input.focus(); }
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
  }

  if (document.body) mount(); else document.addEventListener('DOMContentLoaded', mount);
})();
