// Notifications. They are all shown by sw.js, which is there without a page too: while the page is open it is told by the page,
// and when it is closed by Telegram, through the push service of the browser. What Telegram sends is sealed for keys that never
// leave the browser. See core/src/client/push.rs.

import { event } from "./wire.js"

const NONE = 0, HOME = 1, REFUSED = 2, OFF = 3, LOCAL = 4, ON = 5
/// Pictures of so many chats are kept, and so many wait for notifications to be turned on.
const MOST_FACES = 300, MOST_WAITING = 100
/// A click that opened the page is as old as this at most.
const CLICK_MS = 120_000

const isApple = /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1)
const isAtHome = navigator.standalone === true || matchMedia("(display-mode: standalone)").matches

const fromText = (text) => Uint8Array.from(atob(text.replace(/-/g, "+").replace(/_/g, "/")), (letter) => letter.charCodeAt(0))
const toText = (text) => btoa(text).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")
const isSame = (one, other) => one?.byteLength === other?.byteLength && new Uint8Array(one ?? []).every((byte, i) => byte === new Uint8Array(other)[i])
const within = (promise, ms) => Promise.race([promise, new Promise((_, failed) => setTimeout(() => failed(new Error("too late")), ms))])

export class Notices {
  /// `push` says who carries pushes on, and by which key they are known; without it only an open page notifies.
  constructor({ store, batch, step, sound, push, hasFingers }) {
    Object.assign(this, { store, batch, step, sound, push, hasFingers, state: NONE, faces: new Map() })
  }

  get isOn() {
    return this.state === ON || this.state === LOCAL
  }

  /// Says how things stand, and listens to what a click on a notification asks for.
  async begin() {
    navigator.serviceWorker?.addEventListener("message", ({ data, ports }) => {
      if (data?.isOpen) this.takeClick()
      // On a computer an open page shows it itself, with the sound that is the person's own.
      if (data?.isTold) ports[0]?.postMessage(this.isOn && !this.hasFingers)
    })
    navigator.serviceWorker?.startMessages?.()
    addEventListener("focus", () => this.front())
    document.addEventListener("visibilitychange", () => document.hidden || this.front())
    this.front()
    if (!globalThis.Notification || !navigator.serviceWorker) return this.#say(isApple && !isAtHome ? HOME : NONE)
    if (!(await navigator.serviceWorker.getRegistration())) return this.#say(NONE)
    if (Notification.permission === "denied") return this.#say(REFUSED)
    const wish = await this.store?.plain("notices").catch(() => null)
    if (Notification.permission !== "granted" || wish?.[0] !== 1) return this.#say(OFF)
    await this.#turnOn()
  }

  /// Straight after a touch, or the browser asks nobody.
  async turn(isOn) {
    this.store?.keepPlain("notices", Uint8Array.of(isOn ? 1 : 0))
    if (!isOn) {
      const worker = await navigator.serviceWorker?.getRegistration()
      const place = await worker?.pushManager?.getSubscription().catch(() => null)
      this.#say(OFF)
      await place?.unsubscribe().catch(() => {})
      return this.forgetFaces()
    }
    const answer = await Notification.requestPermission().catch(() => "denied")
    if (answer === "granted") return this.#turnOn()
    this.#say(answer === "denied" ? REFUSED : OFF)
  }

  async #turnOn() {
    // The browser's service may be slow or shut off, and then an open page still notifies.
    const place = await within(this.#place(), 20_000).catch((error) => console.info("no pushes:", error.message))
    this.#say(place ? ON : LOCAL, place ?? "")
  }

  /// Where Telegram sends what comes, or nothing if this browser can't be reached.
  async #place() {
    if (!this.push?.key) return null
    const worker = await navigator.serviceWorker.ready
    if (!worker.pushManager) return null
    const key = fromText(this.push.key)
    let place = await worker.pushManager.getSubscription()
    // One that was made for another key hears nothing any more.
    if (place && !isSame(place.options?.applicationServerKey, key)) {
      await place.unsubscribe()
      place = null
    }
    place ??= await worker.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key })
    const { endpoint, keys } = place.toJSON()
    return JSON.stringify({ endpoint: this.push.relay + toText(endpoint), keys: { p256dh: keys.p256dh, auth: keys.auth } })
  }

  #say(state, place = "") {
    this.state = state
    if (this.isOn) {
      for (const face of this.faces.values()) this.face(...face).catch((error) => console.error(error))
      this.faces.clear()
    }
    this.batch.event(event.PUSH, (out) => out.u32(state).raw(new TextEncoder().encode(place)))
    this.step()
  }

  /// A message has come while the page is open.
  async tell(note) {
    // Whoever looks at the page only hears it. On a phone the push brings it, with the phone's own sound.
    if (document.hasFocus() || !this.isOn) return this.sound.ring()
    // One that has a sound of its own isn't silent, though the core plays that and not the system.
    const isSilent = note.isSilent && !this.sound.waiting
    if (this.hasFingers) {
      this.sound.waiting = null
      if (this.state === ON) return
    } else {
      this.sound.ring()
    }
    const worker = await navigator.serviceWorker.getRegistration()
    worker?.active?.postMessage({ note: { ...note, isSilent: isSilent || !this.hasFingers } })
  }

  /// The page is looked at, so nothing has to call to it any more.
  async front() {
    this.takeClick()
    if (!document.hasFocus()) return
    const worker = await navigator.serviceWorker?.getRegistration()
    const shown = (await worker?.getNotifications?.().catch(() => [])) ?? []
    for (const one of shown) one.close()
  }

  /// The chat of a notification that was clicked, which sw.js has left for whichever page there is.
  async takeClick() {
    if (!globalThis.caches) return
    const kept = await caches.open("told")
    const click = await kept.match("./open")
    if (!click) return
    await kept.delete("./open")
    const { user, peer, at } = await click.json()
    if (Date.now() - at > CLICK_MS) return
    this.batch.event(event.PUSHED, (out) => out.u64(user).u64(peer))
    this.step()
  }

  /// Whether what was written may be shown, and what is said in its place.
  async look(isHidden, words) {
    await (await globalThis.caches?.open("told"))?.put("./look", new Response(JSON.stringify({ isHidden, words })))
  }

  async face(user, peer, photo, bytes) {
    if (!peer) return this.forgetFaces()
    if (!this.isOn) return void (this.faces.size < MOST_WAITING && this.faces.set(peer, [user, peer, photo, bytes]))
    const kept = await caches.open("told")
    const name = `./face/${user}/${peer}`
    const before = await kept.match(name)
    if (before?.headers.get("photo") === String(photo)) return
    await kept.put(name, new Response(bytes, { headers: { photo: String(photo), "content-type": "image/jpeg" } }))
    const faces = (await kept.keys()).filter((one) => one.url.includes("/face/"))
    for (const one of faces.slice(0, Math.max(0, faces.length - MOST_FACES))) await kept.delete(one)
  }

  async forgetFaces() {
    this.faces.clear()
    const kept = await globalThis.caches?.open("told")
    for (const one of (await kept?.keys()) ?? []) if (one.url.includes("/face/")) await kept.delete(one)
  }
}
