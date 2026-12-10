/* 달의 기록 — 프리뷰(preview/app) 전용 서비스워커: 알림만 처리한다.
   화면 파일은 캐시하지 않는다(fetch 처리 없음) → 프리뷰는 늘 최신 파일로 뜬다.
   운영 sw.js(캐시)는 /period-tracker/ 범위, 이 파일은 /period-tracker/preview/app/ 범위라 서로 겹치지 않는다. */
const PUSH_SW_VERSION = 'push-1';

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

// 푸시를 받으면 반드시 알림을 띄운다(아이폰은 안 띄우면 구독을 끊는다).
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
      if (w.url.startsWith(self.registration.scope) && 'focus' in w) {
        try { await w.navigate(target); } catch (_) {}
        return w.focus();
      }
    }
    return self.clients.openWindow(target);
  })());
});
