// Service worker: оболочка приложения открывается без сети.
// Данные из Supabase не кэшируются: запросы к базе идут напрямую.
// При изменении файлов приложения увеличьте номер версии, чтобы телефон обновил кэш.
const CACHE = 'budget-v8';
const SHELL = [
  './', 'index.html', 'styles.css', 'app.js', 'config.js',
  'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png',
];
// Внешние файлы, которые безопасно хранить: библиотека и шрифты
const STATIC_HOSTS = ['cdn.jsdelivr.net', 'fonts.googleapis.com', 'fonts.gstatic.com'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL.map(u => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  const sameOrigin = url.origin === self.location.origin;
  if (!sameOrigin && !STATIC_HOSTS.includes(url.hostname)) return; // Supabase и всё прочее: напрямую

  // Файлы приложения: сначала сеть, чтобы страница и стили всегда были одной версии.
  // Кэш нужен, только когда сети нет.
  if (sameOrigin) {
    e.respondWith(
      caches.open(CACHE).then(async cache => {
        try {
          const res = await fetch(req, { cache: 'no-cache' });
          if (res.ok) await cache.put(req, res.clone());
          return res;
        } catch {
          const cached = await cache.match(req, { ignoreSearch: true })
            || (req.mode === 'navigate' && await cache.match('index.html'));
          return cached || new Response('', { status: 504 });
        }
      })
    );
    return;
  }

  // Библиотека и шрифты меняются редко: сначала кэш
  e.respondWith(
    caches.open(CACHE).then(async cache => {
      const cached = await cache.match(req);
      if (cached) return cached;
      const res = await fetch(req);
      if (res.ok || res.type === 'opaque') await cache.put(req, res.clone());
      return res;
    })
  );
});
