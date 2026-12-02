/* =====================================
   ARAZ GOLD - SERVICE WORKER
   ===================================== */

const CACHE_NAME = 'araz-gold-v4';

const PRICE_API_HOST =
    'araz-gold-price.arsalanfaraghat8.workers.dev';

const APP_FILES = [
    './',
    './index.html',
    './style.css',
    './app.js?v=8',
    './manifest.json',
    './icon-192.png',
    './icon-512.png'
];

self.addEventListener('install', event => {
    event.waitUntil(
        caches.open(CACHE_NAME).then(cache => {
            return cache.addAll(APP_FILES);
        })
    );

    self.skipWaiting();
});

self.addEventListener('activate', event => {
    event.waitUntil(
        caches.keys().then(keys =>
            Promise.all(
                keys
                    .filter(key => key !== CACHE_NAME)
                    .map(key => caches.delete(key))
            )
        )
    );

    self.clients.claim();
});

self.addEventListener('fetch', event => {
    const request = event.request;
    const url = new URL(request.url);

    // قیمت آنلاین و فایل قیمت: همیشه شبکه بدون کش
    if (url.hostname === PRICE_API_HOST || url.pathname.endsWith('/prices.json')) {
        event.respondWith(
            fetch(request, {
                cache: 'no-store'
            })
        );
        return;
    }

    if (request.method !== 'GET') return;

    event.respondWith(
        fetch(request)
            .then(networkResponse => {
                if (
                    networkResponse &&
                    networkResponse.status === 200 &&
                    networkResponse.type === 'basic'
                ) {
                    const copy = networkResponse.clone();
                    caches.open(CACHE_NAME).then(cache => {
                        cache.put(request, copy);
                    });
                }
                return networkResponse;
            })
            .catch(() => {
                return caches.match(request).then(cached => {
                    return cached || caches.match('./index.html');
                });
            })
    );
});
