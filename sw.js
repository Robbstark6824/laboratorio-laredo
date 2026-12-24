/* Permite instalar la página y abrirla aunque internet esté lento o caído.
   Guarda SOLO los archivos de la página (los que llevan ?v= y los íconos).
   Las consultas y los datos de pacientes nunca pasan por aquí ni se guardan. */
'use strict';
const CAJA = 'lab-laredo', ESPERA = 3000;
const PAGINA = new URL('./', self.location).href;
const PROPIO = /\?v=[0-9a-f]{8}$|\/iconos\/[\w-]+\.png$|\/manifest\.webmanifest$/;

/** Guarda la página con sus archivos completos, y recién entonces borra los anteriores. */
async function guardarPagina(r) {
  const html = await r.clone().text(), caja = await caches.open(CAJA);
  const partes = (html.match(/[\w.]+\?v=[0-9a-f]{8}/g) || []).map((x) => new URL(x, PAGINA).href);
  if (!partes.length) return;
  await Promise.all(partes.map(async (u) => { if (!await caja.match(u)) await caja.add(u); }));
  await caja.put(PAGINA, r);
  for (const k of await caja.keys()) if (k.url.includes('?v=') && !partes.includes(k.url)) await caja.delete(k);
}
const pedirPagina = () => fetch(PAGINA, { cache: 'no-cache' });

self.addEventListener('install', (ev) => {
  self.skipWaiting();
  ev.waitUntil(pedirPagina().then((r) => r.ok && guardarPagina(r)));
});
self.addEventListener('activate', (ev) => ev.waitUntil(self.clients.claim()));

self.addEventListener('fetch', (ev) => {
  const q = ev.request, u = new URL(q.url);
  if (q.method !== 'GET' || u.origin !== self.location.origin) return;
  if (q.mode === 'navigate') {
    if (u.origin + u.pathname !== PAGINA) return;
    const red = pedirPagina();
    ev.waitUntil(red.then((r) => r.ok && guardarPagina(r.clone())).catch(() => {}));
    ev.respondWith(abrir(red));
  } else if (PROPIO.test(u.href)) {
    ev.respondWith(caches.open(CAJA).then(async (caja) => {
      const copia = await caja.match(q.url);
      if (copia) return copia;
      const r = await fetch(q);
      if (r.ok) ev.waitUntil(caja.put(q.url, r.clone()));
      return r;
    }));
  }
});
/** Primero la versión de internet; si demora más de 3 segundos o falla, la guardada. */
async function abrir(red) {
  const copia = await (await caches.open(CAJA)).match(PAGINA);
  if (!copia) return red;
  const tarde = new Promise((ok) => setTimeout(ok, ESPERA, copia));
  return Promise.race([red.then((r) => r.ok ? r : copia, () => copia), tarde]);
}
