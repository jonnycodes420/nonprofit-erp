// Bumped v2→v3 (BUILD-21 Part 2): the activate handler deletes every cache name
// != CACHE_NAME, so bumping forces a one-time purge of any stale precache on
// each client's next load — belt-and-suspenders against a poisoned bundle
// (the SW is already network-first, and Vite content-hashes JS/CSS).
// v7 (LOGO-2): the new name and the deep forest icon, so no browser keeps the old ones or the old offline page.
const CACHE_NAME = 'steward-v7';
const STATIC_ASSETS = ['/', '/index.html', '/offline.html', '/brand/steward-logo-on-dark.svg?v=52f'];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(cache => cache.addAll(STATIC_ASSETS))
  );
  self.skipWaiting();
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(keys =>
      Promise.all(keys.filter(k => k !== CACHE_NAME).map(k => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', event => {
  // Let API calls and Railway backend pass through without caching.
  // FLAKE-3: and anything on another origin. The API is always one (Railway in
  // production, a localhost port in tests), but only production's matched the
  // two names below, so in tests this worker stood in front of every API read
  // and cached them: not what production does.
  if (
    new URL(event.request.url).origin !== self.location.origin ||
    event.request.url.includes('railway.app') ||
    event.request.url.includes('/api/') ||
    // PHOTO-1: Home's photos are immutable files the browser's own cache keeps; the worker only slows them down.
    new URL(event.request.url).pathname.startsWith('/photos/home/') ||
    event.request.method !== 'GET'
  ) {
    return;
  }

  event.respondWith(
    fetch(event.request)
      .then(response => {
        // FIX-68: an /assets/ file answered with a page is a file that is gone, not that file.
        const gone = new URL(event.request.url).pathname.startsWith('/assets/') && /text\/html/.test(response.headers.get('content-type') || '');
        if (response.status === 200 && !gone) {
          const clone = response.clone();
          caches.open(CACHE_NAME).then(cache => cache.put(event.request, clone));
        }
        return response;
      })
      .catch(() => {
        return caches.match(event.request).then(cached => {
          if (cached) return cached;
          // For navigation requests (page loads), serve the offline page
          if (event.request.mode === 'navigate') {
            return caches.match('/offline.html');
          }
        });
      })
  );
});

// FIX-119: an alert to a staff member's phone (server/core/phone/). Every one is shown: a phone stops taking alerts from an
// app that receives one and shows nothing. No permission is asked for here or on a giving page.
self.addEventListener('push', event => {
  let alert = {};
  try { alert = event.data.json(); } catch { /* unreadable: still shown */ }
  event.waitUntil(self.registration.showNotification(alert.title || 'Steward', {
    body: alert.body || 'Tap to open Steward.',
    icon: '/icon-192.png',
    data: { url: alert.url || '/dashboard' },
  }));
});

// Opens its record in a window of its own, so nothing half typed in another is lost. Only ever a page of this site.
self.addEventListener('notificationclick', event => {
  event.notification.close();
  let to = new URL('/dashboard', self.location.origin);
  try { const asked = new URL((event.notification.data || {}).url, self.location.origin); if (asked.origin === self.location.origin) to = asked; } catch { /* Home */ }
  event.waitUntil(self.clients.openWindow(to.href));
});
