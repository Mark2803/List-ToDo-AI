// Оформление «Чайный Мастер» поверх Vikunja: название вкладки, значок, приложение на телефоне
// и тексты интерфейса без слова «Vikunja». Сама Vikunja не меняется — скрипт вставляет nginx.
(function () {
  'use strict';
  var NAME = 'Чайный Мастер';
  var ICON = '/branding/icon.svg';

  // Точные замены целых надписей (после обновления Vikunja проверить, что всё ещё срабатывает)
  var EXACT = {
    'Trash': 'Корзина',
    'Vikunja загружается…': 'Загрузка…',
  };
  // Пункты, которые прячем целиком
  var HIDE = { 'О Vikunja': true, 'При поддержке Vikunja': true };

  function fixText(node) {
    var p = node.parentElement;
    // Не трогаем скрипты, стили и то, что вы сами пишете (поля ввода, редактор описания)
    if (!p || /^(SCRIPT|STYLE|TEXTAREA)$/.test(p.tagName) || p.closest('[contenteditable="true"], .tiptap, .ProseMirror')) return;
    var t = node.nodeValue;
    if (!t || t.indexOf('Vikunja') === -1 && !(t.trim() in EXACT)) return;
    var trimmed = t.trim();
    if (HIDE[trimmed]) {
      var item = node.parentElement && node.parentElement.closest('a, button, .dropdown-item, li');
      if (item) item.style.display = 'none';
      return;
    }
    if (trimmed in EXACT) { node.nodeValue = t.replace(trimmed, EXACT[trimmed]); return; }
    node.nodeValue = t.replace(/Vikunja/g, NAME);
  }

  function fixAttrs(el) {
    ['placeholder', 'title', 'alt', 'aria-label'].forEach(function (a) {
      var v = el.getAttribute && el.getAttribute(a);
      if (v && v.indexOf('Vikunja') !== -1) el.setAttribute(a, v.replace(/Vikunja/g, NAME));
    });
  }

  function walk(root) {
    if (root.nodeType === 3) return fixText(root);
    if (root.nodeType !== 1) return;
    fixAttrs(root);
    var w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
    var n;
    while ((n = w.nextNode())) { if (n.nodeType === 3) fixText(n); else fixAttrs(n); }
  }

  function fixHead() {
    var t = document.title;
    if (t === 'Vikunja') document.title = 'Задачи · ' + NAME;
    else if (/ \| Vikunja$/.test(t)) document.title = t.replace(/ \| Vikunja$/, ' · Задачи');
    document.querySelectorAll('link[rel~="icon"], link[rel="apple-touch-icon"]').forEach(function (l) {
      if (l.getAttribute('href') !== ICON) { l.setAttribute('href', ICON); l.setAttribute('type', 'image/svg+xml'); }
    });
    var m = document.querySelector('link[rel="manifest"]');
    if (m && m.getAttribute('href') !== '/branding/manifest.webmanifest') m.setAttribute('href', '/branding/manifest.webmanifest');
  }

  function start() {
    fixHead();
    walk(document.body);
    new MutationObserver(function (list) {
      list.forEach(function (rec) {
        if (rec.type === 'characterData') fixText(rec.target);
        else rec.addedNodes.forEach(walk);
      });
    }).observe(document.body, { childList: true, subtree: true, characterData: true });
    new MutationObserver(fixHead).observe(document.head, { childList: true, subtree: true, characterData: true });
  }

  // Окно помощника (как Алиса, только на сайте) — отдельные файлы, подключаем отсюда,
  // чтобы они появились даже там, где браузер запомнил старую страницу.
  function loadAssistant() {
    var v = '?v=5';
    var css = document.createElement('link');
    css.rel = 'stylesheet';
    css.href = '/branding/assistant.css' + v;
    document.head.appendChild(css);
    var js = document.createElement('script');
    js.src = '/branding/assistant.js' + v;
    js.defer = true;
    document.head.appendChild(js);
  }

  if (document.body) start(); else document.addEventListener('DOMContentLoaded', start);
  loadAssistant();
})();
