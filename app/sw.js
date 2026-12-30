// Keeps the page on the phone, so that it opens at once and without the net. A new one is loaded while the old one is used,
// and shows at the next start. web/build.py writes what it is known by and its files.

const NAME = "page-9b8ac3ce2624"
const FILES = ["engine.js", "engine.wasm", "files.js", "films.js", "hand.js", "icon-180.png", "icon-192.png", "icon-512.png", "icon-mask.png", "index.html", "main.js", "manifest.webmanifest", "mic.js", "net.js", "paint.js", "pictures.js", "settings.js", "signs.ttf", "sound.js", "store.js", "text.js", "wire.js"]

self.addEventListener("install", (e) => {
  // Past the browser's own cache, which may still have those of the last page.
  const all = async () => (await caches.open(NAME)).addAll(["./", ...FILES].map((file) => new Request(file, { cache: "reload" })))
  e.waitUntil(all())
})

self.addEventListener("activate", (e) => {
  const clean = async () => {
    for (const name of await caches.keys()) if (name.startsWith("page-") && name !== NAME) await caches.delete(name)
    await self.clients.claim()
  }
  e.waitUntil(clean())
})

self.addEventListener("fetch", (e) => {
  const { request } = e
  if (request.method !== "GET" || !request.url.startsWith(self.registration.scope)) return
  e.respondWith(
    caches.open(NAME).then(async (kept) => (await kept.match(request, { ignoreSearch: true })) ?? fetch(request)),
  )
})
