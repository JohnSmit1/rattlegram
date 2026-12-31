// What the page leaves behind in the browser. It keeps the page on the phone, so that it opens at once and without the net: a
// new one is loaded while the old one is used, and shows once the page says that nobody would notice, or at the next start. And it shows the notifications, those that an open
// page tells of and those that Telegram pushes when none is open. web/build.py writes what the page is known by and its files.

const NAME = "page-bb280a3d7ea4"
const FILES = ["badge.png", "engine.js", "engine.wasm", "files.js", "films.js", "gl.js", "hand.js", "icon-180.png", "icon-192.png", "icon-512.png", "icon-mask.png", "index.html", "main.js", "manifest.webmanifest", "mic.js", "net.js", "notices.js", "paint.js", "photo.js", "pictures.js", "player.js", "settings.js", "signs.ttf", "sound.js", "store.js", "text.js", "wire.js"]

self.addEventListener("install", (e) => {
  // Past the browser's own cache, which may still have those of the last page.
  const all = async () => {
    await (await caches.open(NAME)).addAll(["./", ...FILES].map((file) => new Request(file, { cache: "reload" })))
    // The pages before 31 December 2026 don't ask for the new one, so it doesn't wait for them.
    const [before] = (await caches.keys()).filter((name) => name.startsWith("page-") && name !== NAME)
    const main = before && (await (await caches.open(before)).match("main.js"))
    if (main && !(await main.text()).includes("isWanted")) await self.skipWaiting()
  }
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

// Notifications.

/// What is no news to anybody.
const QUIET = ["DC_UPDATE", "SESSION_REVOKE", "GEO_LIVE_PENDING", "MESSAGE_MUTED", "LOCKED_MESSAGE"]
/// So many of the last messages of a chat stand in its notification.
const MOST_LINES = 4
/// The colours of those who have no picture, as `PEOPLE` of core/src/ui/theme.rs has them.
const PEOPLE = ["#e06c66", "#df9142", "#9778e3", "#56b264", "#43abc2", "#4f8ee6", "#d9669f"]
const isSafari = /Safari\//.test(navigator.userAgent) && !/Chrome\/|Chromium\/|Android/.test(navigator.userAgent)

const wait = (ms) => new Promise((done) => setTimeout(done, ms))
const kept = (name) => caches.open("told").then((all) => all.match(name))
const shown = (tag) => self.registration.getNotifications({ tag })
const tagOf = (user, peer) => `${user}/${peer}`

/// The number of a chat as the client has it: the kind of it and its own number.
function peerOf({ channel_id, chat_id, from_id }) {
  const [kind, id] = channel_id ? [2n, channel_id] : chat_id ? [1n, chat_id] : [0n, from_id ?? 0]
  return String((kind << 60n) | BigInt(id))
}

self.addEventListener("push", (e) => e.waitUntil(pushed(e.data).catch((error) => console.error(error))))

async function pushed(data) {
  const told = data?.json() ?? {}
  const { loc_key: kind = "", custom = {} } = told
  const user = String(told.user_id ?? 0), peer = peerOf(custom)
  if (kind === "READ_HISTORY" || kind === "MESSAGE_DELETED") {
    const gone = String(custom.messages ?? "").split(",").map(Number)
    for (const one of await shown(tagOf(user, peer))) {
      if (kind === "READ_HISTORY" ? one.data.id <= Number(custom.max_id) : gone.includes(one.data.id)) one.close()
    }
    return
  }
  if (QUIET.includes(kind) || told.mute === "1") return
  if (told.badge !== undefined) self.navigator.setAppBadge?.(Number(told.badge) || 0).catch(() => {})
  const look = (await (await kept("./look"))?.json()) ?? {}
  const words = look.words || "Новое сообщение"
  const note = {
    user, peer, id: Number(custom.msg_id ?? 0), isSilent: custom.silent === "1",
    title: look.isHidden ? "Rattlegram" : told.title || "Rattlegram",
    body: look.isHidden ? words : told.description || told.message || words,
    isHidden: look.isHidden,
  }
  const pages = await self.clients.matchAll({ type: "window", includeUncontrolled: true })
  if (pages.some((page) => page.focused)) {
    if (!isSafari) return
    // Safari takes the pushes away from whoever gets some and shows nothing.
    await show({ ...note, isSilent: true })
    for (const one of await shown(tagOf(user, peer))) one.close()
    return
  }
  if (await isTold(pages, note)) return
  await show(note)
}

/// Whether an open page has shown it already, or does so within a moment.
async function isTold(pages, { user, peer, id }) {
  const asked = pages.map((page) => new Promise((done) => {
    const line = new MessageChannel()
    line.port1.onmessage = ({ data }) => done(data)
    setTimeout(done, 700, false)
    page.postMessage({ isTold: true }, [line.port2])
  }))
  if (!(await Promise.all(asked)).some(Boolean)) return false
  for (let i = 0; i < 12; i++) {
    if ((await shown(tagOf(user, peer))).some((one) => one.data.id >= id)) return true
    await wait(250)
  }
  return false
}

async function show({ user, peer, id, title, body, isSilent, isHidden }) {
  const tag = tagOf(user, peer)
  const before = (await shown(tag))[0]?.data
  if (before && id && before.ids.includes(id)) return
  // The words before stay above those that have just come.
  const lines = isHidden ? [body] : [...(before?.lines ?? []), body].slice(-MOST_LINES)
  const icon = isHidden ? "icon-192.png" : await face(user, peer, title).catch(() => "icon-192.png")
  await self.registration.showNotification(title, {
    body: lines.join("\n"), tag, icon, badge: "badge.png", silent: isSilent, renotify: !isSilent, timestamp: Date.now(),
    data: { user, peer, id, lines, ids: [...(before?.ids ?? []), id].slice(-20) },
  })
}

/// The picture of a chat, or its letters on its colour, with the corners of large pixels that the client is made of.
async function face(user, peer, title) {
  const side = 192, step = 12
  const canvas = new OffscreenCanvas(side, side), pen = canvas.getContext("2d")
  const isPerson = BigInt(peer) >> 60n === 0n
  // A round of squares for a person, and stairs at the corners for what people meet in.
  for (let y = 0; y < side; y += step) {
    const far = Math.abs(y + step / 2 - side / 2), near = side / 2 - far
    const cut = isPerson ? side / 2 - Math.sqrt((side / 2) ** 2 - far ** 2) : [36, 12, 12][Math.floor(near / step)] ?? 0
    const x = Math.round(cut / step) * step
    pen.rect(x, y, side - x * 2, step)
  }
  pen.clip()
  const photo = await kept(`./face/${user}/${peer}`)
  if (photo) {
    pen.drawImage(await createImageBitmap(await photo.blob()), 0, 0, side, side)
  } else {
    pen.fillStyle = PEOPLE[Number((BigInt(peer) & ((1n << 60n) - 1n)) % 7n)]
    pen.fillRect(0, 0, side, side)
    const letters = title.split(/[ -]/).map((word) => /[\p{L}\p{N}]/u.exec(word)?.[0] ?? "").join("").slice(0, 2).toUpperCase()
    pen.fillStyle = "#fff"
    pen.font = `600 ${side * 0.42}px system-ui, sans-serif`
    pen.textAlign = "center"
    pen.textBaseline = "middle"
    pen.fillText(letters, side / 2, side * 0.53)
  }
  const blob = await canvas.convertToBlob()
  return new Promise((done, failed) => {
    const reader = new FileReader()
    reader.onload = () => done(reader.result)
    reader.onerror = failed
    reader.readAsDataURL(blob)
  })
}

self.addEventListener("message", (e) => {
  if (e.data?.note) e.waitUntil(show(e.data.note))
  if (e.data?.isWanted) self.skipWaiting()
})

self.addEventListener("notificationclick", (e) => {
  e.notification.close()
  e.waitUntil(open(e.notification.data))
})

/// The page finds which chat it is for, whether it is there already or is only opened by this.
async function open({ user, peer }) {
  await (await caches.open("told")).put("./open", new Response(JSON.stringify({ user, peer, at: Date.now() })))
  const [page] = await self.clients.matchAll({ type: "window", includeUncontrolled: true })
  if (!page) return self.clients.openWindow("./")
  await page.focus().catch(() => {})
  page.postMessage({ isOpen: true })
}
