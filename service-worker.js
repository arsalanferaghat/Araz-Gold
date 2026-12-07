
/* =====================================
   ARAZ GOLD - SERVICE WORKER
   ===================================== */

const CACHE_NAME = 'araz-gold-v105';

const PRICE_API_HOST =
    'araz-gold-price.arsalanfaraghat8.workers.dev';

// فایل‌های اصلی برنامه و آیکون‌ها
const APP_FILES = [
    './',
    './index.html',
    './style.css',
    './app.js?v=8',
    './manifest.json',

    // آیکون‌های برنامه
    './icons/favicon.ico',
    './icons/favicon-32.png',
    './icons/favicon-48.png',
    './icons/icon-96.png',
    './icons/icon-192.png',
    './icons/icon-512.png',
    './icons/apple-touch-icon.png'
];

/* =====================================
   INSTALL
   ===================================== */

self.addEventListener('install', event => {
    event.waitUntil(
        caches.open(CACHE_NAME).then(cache => {
            return cache.addAll(APP_FILES);
        })
    );

    self.skipWaiting();
});

/* =====================================
   ACTIVATE
   ===================================== */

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

/* =====================================
   FETCH
   ===================================== */

self.addEventListener('fetch', event => {

    const request = event.request;
    const url = new URL(request.url);

    // قیمت آنلاین و فایل قیمت:
    // همیشه دریافت مستقیم از شبکه و بدون کش
    if (
        url.hostname === PRICE_API_HOST ||
        url.pathname.endsWith('/prices.json')
    ) {
        event.respondWith(
            fetch(request, {
                cache: 'no-store'
            })
        );

        return;
    }

    if (request.method !== 'GET') return;

    event.respondWith(

        // ابتدا تلاش برای دریافت از اینترنت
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

            // در صورت قطع اینترنت، استفاده از کش
            .catch(() => {

                return caches.match(request).then(cached => {

                    if (cached) {
                        return cached;
                    }

                    // نمایش صفحه اصلی در صورت نبود فایل در کش
                    return caches.match('./index.html');
                });
            })
    );
});
