// 오프라인 지원: 항상 네트워크 우선(최신 시세), 실패할 때만 마지막으로 받은 사본을 보여줌
const CACHE = 'desk-v3'; // 버전을 올리면 이전 캐시는 activate 때 삭제됨
// 설치 순간 화면 + 데이터까지 저장 → 첫 방문 직후 바로 오프라인이 돼도 내용이 보임
const SHELL = ['./', 'index.html', 'style.css', 'app.js', 'manifest.webmanifest', 'icons/icon-192.png',
  'data/market.json', 'data/news.json', 'data/briefings.json', 'data/meta.json', 'data/calendar.json'];

self.addEventListener('install', (e) => {
  // addAll은 하나만 실패해도 설치 전체가 실패하므로 파일별로 저장(일부 실패해도 설치는 진행)
  e.waitUntil(caches.open(CACHE).then((c) => Promise.allSettled(SHELL.map((p) => c.add(new Request(p, { cache: 'reload' }))))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  // 같은 사이트의 GET만 처리 · 로컬 서버 API(실시간 조회·관심종목)는 절대 캐시하지 않음
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.includes('/api/')) return;
  // 저장 키에서 ?t=… 같은 쿼리를 떼어 파일당 사본 1개만 유지 (안 그러면 10분마다 새 사본이 쌓임)
  const key = url.origin + url.pathname;
  e.respondWith(
    // cache:'no-cache' → 브라우저 HTTP 캐시(GitHub Pages 10분)를 그대로 쓰지 않고 서버에 최신인지 확인(바뀐 게 없으면 304로 가볍게)
    fetch(e.request, { cache: 'no-cache' }).then((res) => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(key, copy)); }
      return res;
    }).catch(() => caches.match(key).then((r) => r || (e.request.mode === 'navigate' ? caches.match('index.html') : Response.error())))
  );
});
