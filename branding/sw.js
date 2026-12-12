// Замена служебного скрипта Vikunja (sw.js), который хранил старые копии страниц в браузере:
// из-за него после обновлений долго показывались лама и старые надписи.
// Этот скрипт ничего не хранит: удаляет старые копии, и страница всегда берётся с сервера.
self.addEventListener('install', function () { self.skipWaiting(); });
self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys()
      .then(function (keys) { return Promise.all(keys.map(function (k) { return caches.delete(k); })); })
      .then(function () { return self.clients.claim(); })
  );
});
// Нажатие на уведомление браузера о задаче — открыть задачу (как было в Vikunja)
self.addEventListener('notificationclick', function (event) {
  var data = event.notification.data || {};
  event.notification.close();
  if (data.taskId) event.waitUntil(self.clients.openWindow('/tasks/' + data.taskId));
});
