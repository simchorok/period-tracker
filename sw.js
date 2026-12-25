const CACHE_NAME = 'dal-ui-girok-v46';
const ASSETS = [
  '/period-tracker/',
  '/period-tracker/index.html',
  '/period-tracker/manifest.json',
  '/period-tracker/styles/main.css',
  '/period-tracker/js/config.js',
  '/period-tracker/js/auth.js',
  '/period-tracker/js/records.js',
  '/period-tracker/js/questions.js',
  '/period-tracker/js/theme.js',
  '/period-tracker/js/ui.js',
  '/period-tracker/js/chat.js',
  '/period-tracker/js/memory.js',
  '/period-tracker/js/report.js',
  '/period-tracker/js/share.js',
  '/period-tracker/js/push.js',
  '/period-tracker/js/trips.js',
  '/period-tracker/js/app.js',
];

self.addEventListener('install', e => {
  e.waitUntil(
    caches.open(CACHE_NAME).then(cache => cache.addAll(ASSETS))
  );
  self.skipWaiting();
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys().then(keys =>
      Promise.all(keys.filter(k => k !== CACHE_NAME).map(k => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', e => {
  // GET 요청만 캐시 처리 — PATCH/POST/PUT은 그냥 통과
  if (e.request.method !== 'GET') return;
  // Supabase API 요청은 캐시하지 않음
  if (e.request.url.includes('supabase.co')) return;

  e.respondWith(
    fetch(e.request)
      .then(res => {
        const clone = res.clone();
        caches.open(CACHE_NAME).then(cache => cache.put(e.request, clone));
        return res;
      })
      .catch(() => caches.match(e.request, { ignoreSearch: true }))
  );
});

// ── 알림 (기획서 I) ── 푸시를 받으면 반드시 알림을 띄운다(아이폰은 안 띄우면 구독을 끊는다).
self.addEventListener('push', (e) => {
  let data = {};
  try { data = e.data ? e.data.json() : {}; } catch (_) { data = {}; }
  const title = '달의 기록'; // 제목은 늘 고정 — 잠금화면에 건강 정보가 보이지 않게
  const body = typeof data.body === 'string' && data.body ? data.body : '오늘의 달이 기다리고 있어요 🌙';
  e.waitUntil(self.registration.showNotification(title, {
    body,
    icon: 'assets/icon-192.png',
    badge: 'assets/icon-192.png',
    tag: 'dal-' + (data.kind || 'note'),
    data: { url: data.url || './' }
  }));
});

// 알림을 누르면 앱을 연다(이미 열려 있으면 그 창으로)
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const target = new URL((e.notification.data && e.notification.data.url) || './', self.registration.scope).href;
  e.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const w of wins) {
      if (w.url.startsWith(self.registration.scope) && !w.url.includes('/preview/') && 'focus' in w) {
        try { await w.navigate(target); } catch (_) {}
        return w.focus();
      }
    }
    return self.clients.openWindow(target);
  })());
});
