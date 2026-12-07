const CACHE_NAME = 'orphancare-shell-v1';
const APP_SHELL = [
  './',
  './index.html',
  './style.css',
  './app.js',
  './pwa.js',
  './manifest.webmanifest',
  './icons/icon.svg',
  './icons/icon-180.png',
  './icons/icon-192.png',
  './icons/icon-512.png'
];

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(function (cache) {
        return cache.addAll(APP_SHELL);
      })
      .then(function () {
        return self.skipWaiting();
      })
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys()
      .then(function (cacheNames) {
        return Promise.all(cacheNames.map(function (cacheName) {
          if (cacheName.startsWith('orphancare-shell-') && cacheName !== CACHE_NAME) {
            return caches.delete(cacheName);
          }
        }));
      })
      .then(function () {
        return self.clients.claim();
      })
  );
});

self.addEventListener('fetch', function (event) {
  const request = event.request;
  const url = new URL(request.url);

  if (request.method !== 'GET' || url.origin !== self.location.origin) {
    return;
  }

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then(function (response) {
          if (response.ok) {
            const copy = response.clone();
            caches.open(CACHE_NAME).then(function (cache) {
              return cache.put('./index.html', copy);
            }).catch(function (error) {
              console.error('Unable to update the cached OrphanCare page:', error);
            });
          }
          return response;
        })
        .catch(function (networkError) {
          return caches.match('./index.html').then(function (cachedPage) {
            if (cachedPage) {
              return cachedPage;
            }
            throw networkError;
          });
        })
    );
    return;
  }

  if (url.pathname.startsWith(new URL('./', self.location).pathname)) {
    event.respondWith(
      caches.match(request).then(function (cachedResponse) {
        if (cachedResponse) {
          return cachedResponse;
        }

        return fetch(request).then(function (response) {
          if (response.ok) {
            const copy = response.clone();
            caches.open(CACHE_NAME).then(function (cache) {
              return cache.put(request, copy);
            }).catch(function (error) {
              console.error('Unable to update the OrphanCare app cache:', error);
            });
          }
          return response;
        }).catch(function (networkError) {
          return caches.match(request).then(function (cachedResponse) {
            if (cachedResponse) {
              return cachedResponse;
            }
            throw networkError;
          });
        });
      })
    );
  }
});
