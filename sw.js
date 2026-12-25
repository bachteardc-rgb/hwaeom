/* 화엄세계 service worker — 앱 설치(PWA) 지원용.
   캐시를 만들지 않는 통과(pass-through) 방식이라 배포 직후에도 오래된 화면이 남지 않는다.
   관리자/제어 페이지, 쿼리·API 요청, 다른 출처(Apps Script 등)는 건드리지 않는다. */
var SCOPE_PATH = '/hwaeom/';
var EXCLUDE_FILES = ['admin.html', 'control.html'];

self.addEventListener('install', function () {
  self.skipWaiting();
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.map(function (k) { return caches.delete(k); }));
    }).then(function () {
      return self.clients.claim();
    })
  );
});

self.addEventListener('fetch', function (event) {
  var req = event.request;
  if (req.method !== 'GET') return;

  var url;
  try { url = new URL(req.url); } catch (e) { return; }
  if (url.origin !== self.location.origin) return;
  if (url.pathname.indexOf(SCOPE_PATH) !== 0) return;
  if (url.search) return;

  var name = url.pathname.slice(SCOPE_PATH.length);
  if (EXCLUDE_FILES.indexOf(name) !== -1) return;

  if (req.mode === 'navigate') {
    event.respondWith(fetch(req, { redirect: 'follow' }));
  } else {
    event.respondWith(fetch(req));
  }
});
