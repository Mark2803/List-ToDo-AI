// Оформление «Чайный Мастер» поверх Vikunja: название вкладки браузера и значок.
(function () {
  'use strict';
  var NAME = 'Задачи · Чайный Мастер';
  function fixTitle() {
    var t = document.title;
    if (t === 'Vikunja') document.title = NAME;
    else if (/ \| Vikunja$/.test(t)) document.title = t.replace(/ \| Vikunja$/, ' · Задачи');
  }
  function fixIcon() {
    document.querySelectorAll('link[rel~="icon"]').forEach(function (l) {
      if (l.getAttribute('href') !== '/branding/icon.svg') { l.setAttribute('href', '/branding/icon.svg'); l.setAttribute('type', 'image/svg+xml'); }
    });
  }
  function run() { fixTitle(); fixIcon(); }
  run();
  new MutationObserver(run).observe(document.head, { childList: true, subtree: true, characterData: true });
})();
