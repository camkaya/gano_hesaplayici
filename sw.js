'use strict';

/*
 * Servis çalışanı.
 *
 * Amaç: yayına alınan sürüm kullanıcıya hemen ulaşsın.
 *  - Sayfa ve uygulama dosyaları (stil, betikler) her açılışta ağdan tazelenir;
 *    ağ yoksa ya da yanıt gecikirse son indirilen kopya kullanılır (çevrimdışı çalışma).
 *  - Açık duran sayfalar version.json dosyasını izler ve yeni sürümde kendini yeniler (app.js).
 *
 * Bu dosyanın her yayında değişmesi gerekmez. Sürüm numarası version.json ile index.html'dedir;
 * her yayından önce `python3 tools/surum.py` çalıştırılır.
 */

const CACHE = 'gano-app';
const SCOPE = self.registration.scope;
const PAGE = new URL('index.html', SCOPE).href;
const STATIC = [
  'manifest.webmanifest',
  'icons/icon.svg',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/maskable-512.png',
  'icons/apple-touch-icon.png',
].map((u) => new URL(u, SCOPE).href);
const TIMEOUT = 3000; // ağ bu sürede yanıt vermezse önbellekteki kopya gösterilir

const isShellAsset = (url) => /\.(?:js|css)$/.test(new URL(url).pathname) && !url.startsWith(new URL('sw.js', SCOPE).href);
const isPage = (url) => {
  const u = new URL(url);
  return u.origin + u.pathname === SCOPE || u.origin + u.pathname === PAGE;
};

/** Dosyayı sunucudan alır; tarayıcı ve CDN önbellekleri atlanır (adres 10 saniyelik dilimle değişir). */
async function fetchFresh(url) {
  const u = new URL(url);
  u.searchParams.set('_', Math.floor(Date.now() / 10000));
  const res = await fetch(u.href, { cache: 'no-store' });
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  // Sunucunun "10 dakika önbellekte tut" başlığı kaldırılır; yoksa tarayıcı yenilemede eski kopyayı
  // servis çalışanına sormadan bellekten kullanabilir.
  const headers = new Headers(res.headers);
  headers.set('Cache-Control', 'no-store');
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}

function withTimeout(promise, ms) {
  return Promise.race([promise, new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), ms))]);
}

/** Ağdan alıp önbelleğe yazar. Aynı dosya kısa süre içinde bir kez indirilir. */
const inflight = new Map();
function refresh(url) {
  let p = inflight.get(url);
  if (!p) {
    p = fetchFresh(url).then(async (res) => {
      const cache = await caches.open(CACHE);
      await cache.put(url, res.clone());
      return res;
    });
    inflight.set(url, p);
    p.then(() => setTimeout(() => inflight.delete(url), 5000), () => inflight.delete(url));
  }
  return p.then((res) => res.clone());
}

/** index.html içindeki uygulama dosyaları (styles.css?v=…, app.js?v=… gibi) */
function shellAssets(html) {
  const out = new Set();
  for (const m of html.matchAll(/(?:href|src)="([^"#]+\.(?:css|js)(?:\?[^"#]*)?)"/g)) {
    const u = new URL(m[1], SCOPE);
    if (u.origin === self.location.origin) out.add(u.href);
  }
  return [...out];
}

/**
 * Çevrimdışı kopyayı günceller: önce sayfanın istediği bütün dosyalar indirilir, sonra sayfa
 * kaydedilir ve eski sürümün dosyaları silinir. Böylece önbellekteki sayfa ile dosyaları hep uyumludur.
 */
async function snapshot(pageRes) {
  const html = await pageRes.clone().text();
  const assets = shellAssets(html);
  const cache = await caches.open(CACHE);
  await Promise.all(assets.map((u) => refresh(u)));
  await Promise.all(STATIC.map(async (u) => (await cache.match(u)) || refresh(u)));
  await cache.put(PAGE, pageRes);
  const keep = new Set(assets);
  for (const req of await cache.keys()) {
    if (isShellAsset(req.url) && !keep.has(req.url)) await cache.delete(req);
  }
}

let preferCacheUntil = 0; // ağ yavaşken dosyalar da beklemeden önbellekten verilir

/** Sayfa: önce ağ (en yeni sürüm), olmazsa önbellek. */
async function page(event) {
  const net = fetchFresh(PAGE);
  event.waitUntil(net.then((res) => snapshot(res.clone())).catch(() => {}));
  try {
    return (await withTimeout(net, TIMEOUT)).clone();
  } catch {
    preferCacheUntil = Date.now() + 15000;
    const cached = await (await caches.open(CACHE)).match(PAGE);
    return cached || net.then((res) => res.clone()).catch(() => fetch(event.request));
  }
}

/** Stil ve betikler: önce ağ; yalnızca aynı sürümün kopyası varsa gecikmede o kullanılır. */
async function asset(event) {
  const url = event.request.url;
  const cache = await caches.open(CACHE);
  const cached = await cache.match(url);
  const net = refresh(url);
  event.waitUntil(net.catch(() => {}));
  if (cached && Date.now() < preferCacheUntil) return cached;
  try {
    return await (cached ? withTimeout(net, TIMEOUT) : net);
  } catch {
    return cached || (await cache.match(url, { ignoreSearch: true })) || Response.error();
  }
}

/** Simge, manifest vb.: önbellekten hemen, arka planda tazelenir. */
async function other(event) {
  const cache = await caches.open(CACHE);
  const cached = await cache.match(event.request);
  const net = fetch(event.request).then((res) => {
    if (res.ok) cache.put(event.request, res.clone());
    return res;
  });
  if (!cached) return net;
  event.waitUntil(net.catch(() => {}));
  return cached;
}

self.addEventListener('install', (event) => {
  self.skipWaiting(); // beklemeden devreye gir
  event.waitUntil(fetchFresh(PAGE).then(snapshot).catch(() => {})); // çevrimdışı kopya; hata kurulumu engellemez
});

self.addEventListener('activate', (event) => {
  const activated = (async () => {
    // Eski sürümlerin (gano-v1 … gano-v19) önbellekleri. Aynı alan adındaki başka uygulamalara dokunulmaz.
    const old = (await caches.keys()).filter((k) => /^gano-v\d+$/.test(k));
    await Promise.all(old.map((k) => caches.delete(k)));
    await self.clients.claim();
    return old.length > 0;
  })();
  event.waitUntil(activated);
  // Eski sürümden geçiş: açık sayfalar eski kodu gösteriyor, yeni sürümle yeniden yüklenir.
  // Etkinleşme bittikten sonra yapılır; yoksa yeni sayfa isteği etkinleşmeyi, etkinleşme de onu bekler.
  activated.then(async (migrated) => {
    if (!migrated) return;
    for (const client of await self.clients.matchAll({ type: 'window' })) {
      client.navigate(client.url).catch(() => { /* desteklenmiyorsa sonraki açılışta güncellenir */ });
    }
  }).catch(() => {});
});

self.addEventListener('message', (event) => {
  // Eski sürümdeki "Güncelle" düğmesi: sayfayı yeni sürümle yeniden yükle
  if (event.data === 'skipWaiting' && event.source?.navigate) event.source.navigate(event.source.url).catch(() => {});
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET' || !req.url.startsWith(SCOPE)) return;
  const path = new URL(req.url).pathname;
  if (path.endsWith('/version.json') || path.endsWith('/sw.js')) return; // her zaman doğrudan ağdan
  if (req.mode === 'navigate') {
    if (isPage(req.url)) event.respondWith(page(event));
    return;
  }
  event.respondWith(isShellAsset(req.url) ? asset(event) : other(event));
});
