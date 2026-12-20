// Lets LogicSim open without a network: every file is kept when the app is first opened.
// scripts/write-sw.mjs fills in the two constants after a build; development has no service worker.
const VERSION = '__VERSION__';
const FILES = ['__FILES__'];

const CACHE = `logicsim-${VERSION}`;
const HASHED = /-[A-Z0-9]{8}\.(js|css)$/; // another build gives these another name

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(FILES.map((file) => new Request(file, { cache: 'no-cache' }))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) => Promise.all(names.filter((n) => n.startsWith('logicsim-') && n !== CACHE).map((n) => caches.delete(n))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || !url.href.startsWith(self.registration.scope)) return;
  const kept = () => caches.match(request.mode === 'navigate' ? './' : request, { ignoreSearch: true });
  if (HASHED.test(url.pathname)) event.respondWith(kept().then((found) => found ?? fetch(request)));
  // The page, examples and lessons: the newest there is, or else the kept one
  else event.respondWith(fetch(request).catch(async () => (await kept()) ?? Response.error()));
});
