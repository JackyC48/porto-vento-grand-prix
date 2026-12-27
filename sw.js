// Keeps a full copy of the game on the phone, so it also opens without internet. Each time the game is opened online,
// this looks for a newer version. A version is saved and used as a whole, so old and new files never mix.
'use strict';
const HOME = new URL('./', location).href, NAME = 'porto-vento-', OUTSIDE = NAME + 'outside';
const PATIENCE = 2000;                 // how long opening the game may wait for news of a newer version, in ms
const own = url => url.startsWith(HOME), wait = ms => new Promise(r => setTimeout(r, ms));
const versions = async () => (await caches.keys()).filter(n => /^porto-vento-\d+$/.test(n)).sort();
let current = null;                    // the version that the page on screen was started from

// Reads each file to its end at once. A worker that is being installed may only have a few downloads open, so holding
// them all open until the last one arrives would never finish.
async function load(url) {
  const r = await fetch(url, { cache: 'no-cache' });
  if (!r.ok) throw new Error(`${r.status} for ${url}`);
  return new Response(await r.arrayBuffer(), { headers: { 'content-type': r.headers.get('content-type') || '' } });
}

// The newest complete version. The page itself is saved last, so a version without it was interrupted.
async function newest() {
  for (const name of (await versions()).reverse()) { const v = await caches.open(name); if (await v.match(HOME)) return v; }
}

async function same(saved, fresh) {
  if (!saved) return false;
  const [a, b] = (await Promise.all([saved.arrayBuffer(), fresh.clone().arrayBuffer()])).map(x => new Uint8Array(x));
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

// The 3D library and the typeface come from other sites and do not change, so one copy of each is enough.
async function keepOutside(urls) {
  const kept = await caches.open(OUTSIDE);
  const keep = async url => { if (!await kept.match(url)) await kept.put(url, await load(url)); return kept.match(url); };
  await Promise.all(urls.map(async url => {
    if (!url.includes('//fonts.')) return keep(url);
    try {
      // Of the font files, the game only needs the ones for Latin letters. Some browsers are sent a list without labels.
      const css = await (await keep(url)).text(), find = pattern => [...css.matchAll(pattern)].map(m => m[1]), latin = find(/\/\* latin \*\/[^}]*?url\(([^)]+)\)/g);
      await Promise.all((latin.length ? latin : find(/url\(([^)]+)\)/g)).map(keep));
    } catch (e) { /* the game can be played without its typeface: try again next time */ }
  }));
}

// Fetch everything the page asks for and, if anything differs from the saved version, save a new one.
async function update() {
  const page = await load(HOME), html = await page.clone().text();
  const urls = [...html.matchAll(/<(?:script|link)\b[^>]*?\b(?:src|href)="([^"]+)"[^>]*>/g)].filter(m => !m[0].includes('preconnect')).map(m => new URL(m[1].replace(/&amp;/g, '&'), HOME).href);
  const [files] = await Promise.all([Promise.all(urls.filter(own).map(async url => [url, await load(url)])), keepOutside(urls.filter(url => !own(url)))]);
  files.push([HOME, page]);
  const saved = await newest();
  if (saved && (await Promise.all(files.map(async ([url, r]) => same(await saved.match(url), r)))).every(Boolean)) return;
  const next = await caches.open(NAME + Date.now()), last = files.pop();
  await Promise.all(files.map(([url, r]) => next.put(url, r)));
  await next.put(...last);
  for (const old of (await versions()).slice(0, -2)) await caches.delete(old);
}

addEventListener('install', e => e.waitUntil(update().then(() => skipWaiting())));

addEventListener('fetch', e => {
  const r = e.request, url = r.url.replace(/#.*/, '');
  if (r.method !== 'GET') return;
  if (r.mode === 'navigate') {
    if (![HOME, HOME + 'index.html'].includes(url.replace(/\?.*/, ''))) return;
    const looked = update().catch(() => { /* offline: play the saved version */ });
    e.waitUntil(looked);
    e.respondWith(Promise.race([looked, wait(PATIENCE)]).then(async () => { current = await newest(); return current ? current.match(HOME) : fetch(r); }));
  } else {
    e.respondWith((async () => { const from = own(url) ? current || await newest() : await caches.open(OUTSIDE); return from && await from.match(url) || fetch(r); })());
  }
});
