// The client in a browser. The core decides everything; this carries out what it says, as host/ does on Windows.

import { Engine } from "./engine.js"
import { Files } from "./files.js"
import { Films } from "./films.js"
import { Hand } from "./hand.js"
import { Net, Pretend } from "./net.js"
import { Notices } from "./notices.js"
import { GlPainter, lengthOf } from "./gl.js"
import { Painter } from "./paint.js"
import { Pictures } from "./pictures.js"
import { Sound } from "./sound.js"
import { Speech } from "./speech.js"
import { Store } from "./store.js"
import { Texts } from "./text.js"
import { Batch, Reader, Writer, command, event } from "./wire.js"

const FLAG_TEST = 1, FLAG_DARK = 2, FLAG_SERVER = 4, FLAG_STILL = 8, FLAG_ASKS = 32, FLAG_RUSSIAN = 64, FLAG_PAGE = 128, FLAG_FINGERS = 256, FLAG_APP = 2048, FLAG_LIBRARY = 4096, FLAG_CAMERA = 1 << 29, FLAG_CALLS = 1 << 22, FLAG_CALL_VIDEO = 1 << 31, FLAG_SPEAKS = 1 << 27
const AWAY_HIDDEN = 4
/// How much larger all is for fingers than for a mouse, and the narrowest screen that this has room on, in points.
const LARGER = 1.15, LEAST_WIDTH = 330

const wanted = new URLSearchParams(location.search)
const settings = globalThis.RATTLEGRAM ?? {}
const isDemo = Boolean(settings.demo) || wanted.has("demo")

const canvas = document.getElementById("screen")
const batch = new Batch()
const texts = new Texts(() => {
  isDirty = true
  draw()
})
let engine, store, net, pictures, painter, sound, films, files, hand, notices, speech

let frame = null, ground = null
let isMoving = false, isDirty = false, isKicked = false, isStepping = false, isDrawing = false, isStarted = false
let wakeTimer = 0
/// So many times in a row what was thrown hasn't moved.
let stuck = 0
const counts = { steps: 0, frames: 0, stepMs: 0, drawMs: 0, worstMs: 0 }

/// The core takes what has happened and says what to do, until nothing is left to tell it.
function step() {
  if (isStepping || !engine || !isStarted) return
  isStepping = true
  const start = performance.now()
  try {
    do {
      obey(engine.step(batch.take(Date.now())))
      counts.steps += 1
    } while (batch.count)
  } finally {
    isStepping = false
    isKicked = false
  }
  counts.stepMs += performance.now() - start
  if (isDirty || isMoving) draw()
}

/// Something has come that the core needn't hear of within this very moment.
function kick() {
  if (isKicked) return
  isKicked = true
  queueMicrotask(step)
}

/// What a hand does. Moves go with the next picture, and the rest at once.
function say(canWait) {
  if (canWait) draw()
  else step()
}

function draw() {
  if (isDrawing) return
  isDrawing = true
  requestAnimationFrame(show)
}

function show(now) {
  isDrawing = false
  const isFlying = hand.tick(now), before = frame
  if (isMoving || isFlying || batch.count) step()
  // What was thrown has come to its end, and a touch isn't to stop it but to press.
  if (!hand.fling || !hand.thrown) stuck = 0
  else if (!looksLike(before, frame)) stuck = 0
  else if (++stuck >= 2) hand.fling = null
  const hasChanged = pictures.tick(now)
  if ((isDirty || hasChanged) && frame) {
    const start = performance.now()
    isDirty = false
    pictures.seen.clear()
    try {
      painter.draw(frame, ground, origin)
    } catch (error) {
      failedToDraw(error)
    }
    const took = performance.now() - start
    meter?.drawn(now)
    counts.frames += 1
    counts.drawMs += took
    counts.worstMs = Math.max(counts.worstMs, took)
  }
  if ((isMoving || hand.fling || pictures.isMoving) && !document.hidden) draw()
  if (!isMoving && frame !== colored) colorTop()
}

/// The phone's own bar over the page, and the browser's, have the colour of what the core has drawn at the top.
let colored = null, topColor = ""
function colorTop() {
  colored = frame
  const [left, top] = origin, wide = canvas.width
  let color = null, dx = left, dy = top, alpha = 1
  const moved = [], fades = []
  for (let i = 0; i < frame.length; ) {
    const kind = frame[i]
    if (kind === 24 || kind === 4) {
      moved.push([dx, dy])
      if (kind === 24) [dx, dy] = [dx + (frame[i + 1] | 0), dy + (frame[i + 2] | 0)]
    } else if (kind === 5 || kind === 25) {
      ;[dx, dy] = moved.pop() ?? [left, top]
    } else if (kind === 8) {
      fades.push(alpha)
      alpha *= frame[i + 1] / 255
    } else if (kind === 9) {
      alpha = fades.pop() ?? 1
    } else if (kind === 1 || kind === 6 || kind === 10) {
      const x = (frame[i + 1] | 0) + dx, y = (frame[i + 2] | 0) + dy
      if (x <= 0 && y <= 0 && x + (frame[i + 3] | 0) >= wide && y + (frame[i + 4] | 0) > 0) color = over(color, frame[i + (kind === 10 ? 5 : 6)], alpha)
    }
    const size = lengthOf(frame, i)
    if (!size) return
    i += size
  }
  const css = color && `rgb(${color.map(Math.round).join(" ")})`
  if (!css || css === topColor) return
  topColor = css
  document.getElementById("top").style.background = document.documentElement.style.background = document.body.style.background = css
  document.querySelector("meta[name=theme-color]").content = css
}

/// A colour of the core's over another one.
function over(under, color, alpha) {
  const much = ((color >>> 24) / 255) * alpha, parts = [color >>> 16 & 255, color >>> 8 & 255, color & 255]
  return under ? parts.map((one, i) => one * much + under[i] * (1 - much)) : parts
}

/// A phone takes the graphics from a page that is away, and gives them back. If it doesn't, only a new start does.
function mournGraphics() {
  if (painter?.isLost && !document.hidden) setTimeout(() => painter.isLost && !document.hidden && location.reload(), 2000)
}

/// What the graphics processor can't draw the usual canvas does, from the next start on, which is now.
function failedToDraw(error) {
  console.error(error)
  if (!(painter instanceof GlPainter) || !store) return
  store.keepPlain("painter", Uint8Array.of(1))
  setTimeout(() => location.reload(), 300)
}

/// Whether two frames show the same, but for the snow, which never rests.
function looksLike(one, other) {
  if (one === other) return true
  if (!one || !other) return false
  let i = 0, j = 0
  while (i < one.length && j < other.length) {
    const kind = one[i]
    if (kind !== other[j]) return false
    if (kind === 15) {
      i += 8 + one[i + 7] * 2
      j += 8 + other[j + 7] * 2
      continue
    }
    const size = lengthOf(one, i)
    if (!size) return false
    for (let k = 1; k < size; k++) if (one[i + k] !== other[j + k]) return false
    i += size
    j += size
  }
  return i >= one.length && j >= other.length
}

function obey(commands) {
  const all = new Reader(commands)
  let sizes = null
  while (!all.isDone) {
    const length = all.u32()
    const kind = commands[all.at]
    const body = commands.subarray(all.at + 1, all.at + 1 + length)
    all.at += 1 + length
    if (kind === command.MEASURE) texts.measure(body, (sizes ??= new Writer(1 << 12)))
    else obeyOne(kind, new Reader(body))
  }
  if (sizes) batch.event(event.MEASURED, (out) => out.raw(sizes.taken()))
}

/// What a secret chat keeps is on the disk before anything that was said after it goes: the number of a message must
/// not be lost once the message has gone.
let unwritten = 0, written = Promise.resolve()
function inTurn(work) {
  unwritten += 1
  written = written
    .then(work)
    .catch((error) => console.error("something wasn't kept", error))
    .finally(() => (unwritten -= 1))
}

const orders = {
  [command.CONNECT]: (r) => net.connect(r.u32()),
  [command.SEND]: (r) => {
    const [connection, bytes] = [r.u32(), r.rest()]
    if (!unwritten) return net.send(connection, bytes)
    const copy = bytes.slice()
    inTurn(() => net.send(connection, copy))
  },
  [command.SECRET_PUT]: (r) => {
    const name = r.text(), data = r.rest().slice()
    if (store?.key) inTurn(() => store.keepSecretFile(name, data))
  },
  [command.SECRET_FORGET]: (r) => {
    const prefix = r.restText()
    if (store?.key) inTurn(() => store.forgetSecretFiles(prefix))
  },
  [command.DISCONNECT]: (r) => net.disconnect(r.u32()),
  [command.LOG]: (r) => console.info(r.restText()),
  [command.WAKE]: (r) => {
    clearTimeout(wakeTimer)
    const at = r.size()
    if (at) wakeTimer = setTimeout(step, Math.min(Math.max(at - Date.now(), 0), 0x7fffffff))
  },
  [command.SAVE]: (r) => store?.keepSecret("session", r.rest().slice()),
  [command.CHOICES]: (r) => store?.keepPlain("choices", r.rest().slice()),
  [command.FORGET_TEXTS]: (r) => texts.forget(r.rest()),
  [command.FRAME]: (r) => {
    isMoving = r.u32() !== 0
    // A copy that lies as numbers have to.
    frame = new Uint32Array(r.rest().slice().buffer)
    ground = null
    isDirty = true
  },
  [command.GROUND]: (r) => {
    ground = new Uint32Array(r.rest().slice().buffer)
    isDirty = true
    draw()
  },
  [command.PICTURE]: (r) => pictures.open(r.u32(), r.u32(), r.u32(), r.rest().slice()),
  [command.PICTURE_OF]: (r) => {
    const [id, width, height] = [r.u32(), r.u32(), r.u32()]
    const blob = files.blob(r.u64(), true)
    if (blob) pictures.openBlob(id, width & 0x3fffffff, height, blob)
    else batch.numbers(event.PICTURE, id, 0)
  },
  [command.FORGET_PICTURE]: (r) => pictures.forget(r.u32()),
  [command.PICTURE_PACE]: (r) => pictures.pace(r.u32(), r.u32(), r.u32() !== 0),
  [command.CURSOR]: (r) => {
    canvas.style.cursor = ["default", "pointer", "text", "none", "ew-resize", "ns-resize", "nwse-resize", "nesw-resize", "move"][r.u32()] ?? "default"
  },
  [command.COPY]: (r) => navigator.clipboard?.writeText(r.restText()).catch(() => {}),
  [command.COPY_RICH]: (r) => {
    r.sized()
    navigator.clipboard?.writeText(r.restText()).catch(() => {})
  },
  [command.PASTE]: () =>
    navigator.clipboard?.readText().then((text) => {
      batch.event(event.TEXT, (out) => out.raw(new TextEncoder().encode(text)))
      step()
    }, () => {}),
  [command.OPEN_LINK]: (r) => {
    const address = r.restText()
    if (/^(https?|mailto|tel|sms):/i.test(address)) window.open(address, "_blank", "noopener")
  },
  [command.NOTIFY]: (r) => {
    r.u64()
    const note = { title: r.text(), body: r.text(), isSilent: r.u32() !== 0, user: String(r.u64()), peer: String(r.u64()), id: r.u32() }
    notices.tell(note).catch((error) => console.error(error))
  },
  [command.METER]: (r) => {
    meter?.end()
    meter = r.u32() ? new Meter() : null
  },
  [command.PUSH]: (r) => notices.turn(r.u32() !== 0).catch((error) => console.error(error)),
  [command.PUSH_LOOK]: (r) => notices.look(r.u32() !== 0, r.restText()).catch((error) => console.error(error)),
  [command.PUSH_FACE]: (r) => notices.face(r.u64(), r.u64(), r.u64(), r.rest().slice()).catch((error) => console.error(error)),
  [command.UNREAD]: (r) => {
    const count = r.u32()
    document.title = count ? `(${count}) Rattlegram` : "Rattlegram"
    if (count) navigator.setAppBadge?.(count).catch(() => {})
    else navigator.clearAppBadge?.().catch(() => {})
  },
  [command.WARM]: (r) => painter.warm?.(new Uint32Array(r.rest().slice().buffer)),
  [command.HALT]: () => (hand.fling = null),
  [command.SCROLLS]: () => hand.scrolls(),
  [command.TWO_FINGERS]: (r) => (hand.two = r.u32() !== 0),
  [command.GRAB]: (r) => (hand.grab = [r.u32(), r.u32()]),
  [command.RING]: (r) => (hand.ring = [r.i32(), r.i32(), r.i32(), r.i32()]),
  [command.PRESS]: (r) => {
    const place = () => (r.bytes.length - r.at >= 16 ? [r.i32(), r.i32(), r.i32(), r.i32()] : [0, 0, 0, 0])
    hand.press = place()
    hand.pressToo = place()
  },
  [command.KEYS]: (r) => hand.setKeys(r.u32()),
  // A page can't move the system's keyboard with the finger.
  [command.KEYS_LOAD]: () => {},
  [command.BEFORE]: (r) => hand.setBefore(r.restText()),
  [command.CARET]: (r) => hand.setCaret(r.i32(), r.i32(), r.i32()),
  [command.FILE_PART]: (r) => files.part(r.u64(), r.size(), r.u32() !== 0, r.text(), r.rest()),
  [command.OPEN_FILE]: (r) => files.open(r.u64()),
  [command.CHECK_SAVED]: (r) => files.tell(r.u64()),
  [command.SAVE_AS]: (r) => {
    const key = r.u64()
    batch.event(event.TARGET, (out) => out.u64(key).u32(1))
  },
  [command.CHECK_FILES]: (r) => {
    const keys = []
    while (!r.isDone) keys.push(r.u64())
    batch.event(event.FILES, (out) => {
      out.u32(keys.length)
      keys.forEach((key) => out.u64(key).u32(files.saved.get(key)?.blob ? 1 : 0))
    })
  },
  [command.READ_PART]: (r) => files.read(r.u64(), r.size(), r.u32(), r.u32() !== 0),
  [command.DETACH]: (r) => files.detach(r.u64()),
  [command.CHOOSE_FILES]: (r) => files.choose(r.isDone ? 0 : r.u32()),
  [command.VIDEO_THUMB]: (r) => files.thumb(r.u64()),
  [command.SMALL_PICTURE]: (r) => files.small(r.u64()),
  [command.WEIGH]: (r) => {
    const key = r.u64()
    batch.event(event.WEIGHED, (out) => out.u64(key))
  },
  [command.SOUND_PART]: (r) => sound.part(r.u64(), r.size(), r.size(), r.u32() !== 0, r.rest()),
  [command.SOUND_PLAY]: (r) => sound.play(r.u64(), r.u32(), r.u32()),
  [command.SOUND_SET]: (r) => sound.set(r.u32() !== 0, r.u32()),
  [command.SOUND_STOP]: () => sound.stop(),
  [command.SOUND_WATCH]: (r) => sound.watch(r.u32() !== 0),
  [command.SOUND_FORGET]: (r) => sound.forget(r.u64()),
  [command.CHIME]: (r) => sound.chime(r.u32() !== 0, r.rest().slice()),
  [command.RECORD]: (r) => sound.record(r.u32()),
  [command.SPEAK]: (r) => speech.read(r.u32(), r.restText()),
  [command.VIDEO_OPEN]: (r) => {
    const [id, size] = [r.u32(), r.size()]
    r.u32()
    r.u32()
    films.open(id, { size, volume: r.u32(), speed: r.u32(), flags: r.u32() })
  },
  [command.VIDEO_OPEN_FILE]: (r) => {
    const id = r.u32(), blob = files.blob(r.u64(), false)
    r.u32()
    r.u32()
    films.open(id, { size: blob?.size ?? 0, volume: r.u32(), speed: r.u32(), flags: r.u32(), blob: blob ?? new Blob() })
  },
  [command.VIDEO_PART]: (r) => films.part(r.u32(), r.size(), r.rest()),
  [command.VIDEO_ORDER]: (r) => films.order(r.u32(), r.u32(), r.u64()),
  [command.VIDEO_CLOSE]: (r) => {
    const [id, keeps] = [r.u32(), r.u32() !== 0]
    films.close(id, keeps)
    if (!keeps) pictures.forget(id)
  },
  [command.CACHE_GET]: async (r) => {
    const key = r.u64()
    const bytes = (await store?.file(r.rest()).catch(() => null)) ?? new Uint8Array()
    batch.event(event.CACHE_GOT, (out) => out.u64(key).raw(bytes))
    kick()
  },
  [command.CACHE_PUT]: (r) => {
    const identity = r.sized().slice()
    store?.keepFile(identity, r.rest().slice())
  },
  [command.CACHE_SETTINGS]: async (r) => {
    const [what, value] = [r.u32(), r.u64()]
    if (store) await store.settings(what, value, batch).catch(() => {})
    else if (what !== 3) batch.event(event.CACHE_STATE, (out) => out.u64(0).u64(0).u32(0))
    kick()
  },
  [command.THEME]: (r) => {
    const look = r.u32()
    const color = look & 2 ? `#${(look >>> 8).toString(16).padStart(6, "0")}` : look & 1 ? "#191816" : "#f0ede4"
    document.documentElement.style.background = color
    document.querySelector('meta[name="theme-color"]').content = color
    document.documentElement.style.colorScheme = look & 1 ? "dark" : "light"
  },
  [command.STILL]: (r) => (pictures.isStill = r.u32() !== 0),
  [command.WALL]: (r) => pictures.wall(r.u32(), r.rest().slice()),
  [command.KEEP_WALL]: () => batch.numbers(event.WALL_KEPT, 0),
  [command.COPY_PICTURE]: (r) => {
    const key = r.u64(), blob = new Blob([r.rest().slice()])
    const png = createImageBitmap(blob).then((bitmap) => {
      const made = document.createElement("canvas")
      made.width = bitmap.width
      made.height = bitmap.height
      made.getContext("2d").drawImage(bitmap, 0, 0)
      return new Promise((done) => made.toBlob(done, "image/png"))
    })
    const tell = (isGood) => {
      batch.event(event.PICTURE_COPIED, (out) => out.u64(key).u32(isGood ? 1 : 0))
      kick()
    }
    navigator.clipboard?.write([new ClipboardItem({ "image/png": png })]).then(() => tell(true), () => tell(false))
  },
}
// How it was cut and turned is left out here: this page can't edit yet.
orders[command.PICTURE_EDITED] = async (r) => {
  const [id, width, height] = [r.u32(), r.u32(), r.u32()]
  const blob = await files.look(r.u64())
  if (blob) return pictures.openBlob(id, width & 0x3fffffff, height, blob)
  batch.numbers(event.PICTURE, id, 0)
  kick()
}
// What answers "it couldn't be made", so that nothing waits for ever.
for (const kind of [command.PICTURE_GROUND, command.FILM_STRIP]) {
  orders[kind] = (r) => batch.numbers(event.PICTURE, r.u32(), 0)
}
orders[command.EDIT_FILE] = (r) => batch.numbers(event.EDITED, r.u32())
/// What the core lays out, such as the card of a post in a story, becomes an attached JPEG. It is drawn by the canvas's
/// painter, whichever paints the screen.
orders[command.FACE_STILL] = (r) => {
  const [ticket, width, height] = [r.u32(), r.u32(), r.u32()]
  const shapes = new Uint32Array(r.rest().slice().buffer)
  files.still(ticket, width, height, (canvas) => new Painter(canvas, texts, pictures).draw(shapes, null))
}
orders[command.ATTACH_PART] = (r) => files.arrive(r.u32(), r.size(), r.u32() !== 0, r.text(), r.rest())

const unknown = new Set()

function obeyOne(kind, reader) {
  const order = orders[kind]
  if (order) return order(reader)
  // What only Windows has, such as its tray: said once, for whoever works on this.
  if (!unknown.has(kind)) console.debug("not done here yet:", kind)
  unknown.add(kind)
}

/// How fast it all goes, over the screen: for whoever says that it is slow, and to see why.
let meter = null
class Meter {
  constructor() {
    this.box = document.createElement("div")
    this.box.id = "meter"
    document.body.append(this.box)
    this.begin()
    this.timer = setInterval(() => this.say(), 500)
  }

  begin() {
    this.was = { ...counts, at: performance.now() }
    this.gaps = []
  }

  /// Only what follows the frame before at once is a gap: at rest nothing is drawn.
  drawn(now) {
    if (this.last && now - this.last < 200) this.gaps.push(now - this.last)
    this.last = now
  }

  say() {
    const { was, gaps } = this, passed = performance.now() - was.at
    const mean = (time, count) => ((counts[time] - was[time]) / Math.max(1, counts[count] - was[count])).toFixed(1)
    const middle = gaps.sort((a, b) => a - b)[gaps.length >> 1] ?? 0
    this.box.textContent = [
      `${Math.round(((counts.frames - was.frames) / passed) * 1000)} к/с  кадр ${middle.toFixed(0)} мс, худший ${(gaps.at(-1) ?? 0).toFixed(0)}`,
      `логика ${mean("stepMs", "steps")}  рисование ${mean("drawMs", "frames")}  ${painter instanceof GlPainter ? `GPU ${painter.calls}` : "canvas"}`,
      `${innerWidth}×${innerHeight} вид ${Math.round(globalThis.visualViewport?.height ?? 0)} весь ${whole.offsetHeight} экран ${screen.height} поля ${insets().map(Math.round).join(" ")} ×${devicePixelRatio}`,
    ].join("\n")
    this.begin()
  }

  end() {
    clearInterval(this.timer)
    this.box.remove()
  }
}

const hasFingers = matchMedia("(pointer: coarse)").matches || wanted.has("fingers")
const whole = document.createElement("div")
whole.id = "whole"
document.body.append(whole)
/// How far the island, the round corners and the line at the foot reach into the page: from the left, the top, the right and below.
const insets = () => {
  const style = getComputedStyle(document.getElementById("rims"))
  return ["Left", "Top", "Right", "Bottom"].map((side) => parseFloat(style[`padding${side}`]) || 0)
}
/// Whether the page was opened from the home screen of an iPhone, and lies under its status bar: see index.html.
let isUnder = false
/// Where the core's part of the canvas begins, in pixels. Around it only what is plain goes on: see `event.RIMS`.
let origin = [0, 0]
let told = ""

function size() {
  const view = globalThis.visualViewport
  const rims = insets()
  const isHome = navigator.standalone === true || wanted.has("home")
  // On its side the phone shows no status bar, and there is no mistake either.
  if (isUnder !== (isHome && rims[1] > 0)) document.documentElement.classList.toggle("is-under", (isUnder = !isUnder))
  // The status bar is less than 70 points high, and a keyboard more than 120.
  const usual = isUnder ? Math.max(innerHeight, whole.offsetHeight - 70) : innerHeight
  const isWritten = view && usual - view.height * view.scale > 120
  // The bar at the foot of a phone is under the keyboard while that is there.
  if (isWritten) rims[3] = 0
  const width = innerWidth - rims[0] - rims[2]
  const high = isUnder && !isWritten ? Math.max(view?.height ?? 0, whole.offsetHeight) : view ? view.height : innerHeight
  const dense = Number(wanted.get("dense")) || devicePixelRatio || 1
  const screen_ = [Math.round(innerWidth * dense), Math.round(high * dense)], around = rims.map((rim) => Math.round(rim * dense))
  return { whole: screen_, rims: around, width: screen_[0] - around[0] - around[2], height: screen_[1] - around[1] - around[3], dense, scale: Math.round(1000 * dense * Math.min(hasFingers ? LARGER : 1, width / LEAST_WIDTH)) }
}

function fit() {
  const now = size()
  const as = [now.whole, now.rims].join(" ")
  if (as === told) return now
  told = as
  const [wide, high] = now.whole
  // Setting it empties the canvas even if nothing changes.
  if (canvas.width !== wide || canvas.height !== high) [canvas.width, canvas.height] = [wide, high]
  canvas.style.width = `${wide / now.dense}px`
  canvas.style.height = `${high / now.dense}px`
  origin = hand.origin = [now.rims[0], now.rims[1]]
  if (isStarted) {
    batch.numbers(event.RESIZED, now.width, now.height, now.scale)
    batch.numbers(event.RIMS, ...now.rims)
    // At once, or an empty canvas shows for a moment.
    step()
    if (frame) painter.draw(frame, ground, origin)
    isDirty = false
  }
  return now
}

function deviceName() {
  const agent = navigator.userAgent
  const device = /iPhone|iPad|Android|Windows|Macintosh|Linux/.exec(agent)?.[0] ?? "Web"
  const browser = /Firefox\/\d+|Edg\/\d+|Chrome\/\d+|Version\/[\d.]+(?=.*Safari)/.exec(agent)?.[0].replace("Version", "Safari").replace("Edg/", "Edge/").replace("/", " ")
  return [device === "Macintosh" ? "Mac" : device, browser ?? "Browser"]
}

/// Only one page at a time may have the account, or the two would write over each other what they keep.
function alone() {
  return new Promise((done) => {
    if (isDemo || !navigator.locks) return done(true)
    navigator.locks.request("rattlegram", { ifAvailable: true }, (lock) => {
      done(lock !== null)
      // Held for as long as the page lives.
      return lock && new Promise(() => {})
    })
  })
}

/// The application's keys, which web/build.py has turned around.
function applicationKeys() {
  if (!settings.keys) return ["1", "made up"]
  const bytes = Uint8Array.from(atob(settings.keys), (letter, i) => letter.charCodeAt(0) ^ (i * 7 + 90) & 255)
  return new TextDecoder().decode(bytes).split(" ")
}

async function begin() {
  // In a frame of another site somebody could have the user click on what they don't see.
  if (!isDemo && globalThis.top !== globalThis) return failed("in a frame", "Откройте Rattlegram отдельной страницей.")
  if (!CanvasRenderingContext2D.prototype.roundRect) {
    return failed("the browser is too old", "Этот браузер слишком старый. Нужен iOS 16.4 или новее, либо свежий Chrome.")
  }
  if (!(await alone())) return failed("another page has the account", "Rattlegram уже открыт в другой вкладке.")
  const signs = new FontFace("Rattlegram Signs", "url(signs.ttf)")
  const [made] = await Promise.all([
    fetch(settings.engine ?? "engine.wasm").then((response) => Engine.load(response, (here) => {
      document.getElementById("wait").textContent = `Загружаю Rattlegram… ${(here / 2 ** 20).toFixed(1).replace(".", ",")} МБ`
    })),
    signs.load().then((font) => document.fonts.add(font)),
    // A browser that keeps nothing, as in a private window, still has the client for this once.
    isDemo ? null : Store.open("rattlegram").then((opened) => (store = opened), (error) => console.error(error)),
  ])
  engine = made
  engine.onfailed = failed
  pictures = new Pictures(engine, (id, isGood) => {
    batch.numbers(event.PICTURE, id, isGood ? 1 : 0)
    kick()
  }, () => {
    isDirty = true
    draw()
  })
  // The emoji of Telegram's site may be shown, but the browser doesn't let the graphics processor have them, so only a device
  // with drawings of its own that need no others is drawn by it. `?gl` and `?canvas` are for whoever compares the two.
  if (wanted.has("gl")) texts.shelf.isNeeded = false
  const isRefused = (await store?.plain("painter").catch(() => null))?.[0] === 1
  const isFast = !texts.shelf.isNeeded && !wanted.has("canvas") && !isRefused && GlPainter.isGood(texts)
  painter = (isFast && GlPainter.over(canvas, texts, pictures)) || new Painter(canvas, texts, pictures)
  pictures.isRaw = painter instanceof GlPainter
  painter.onrestored = () => {
    isDirty = true
    draw()
  }
  painter.onlost = mournGraphics
  files = new Files(batch, kick)
  sound = new Sound(engine, files, batch, kick)
  if (Speech.isThere) {
    speech = new Speech((...how) => {
      batch.numbers(event.SPOKEN, ...how)
      step()
    })
  }
  films = new Films(batch, kick, pictures, () => {
    isDirty = true
    draw()
  })
  hand = new Hand(canvas, batch, say)
  hand.onfiles = (given) => files.attach(given)

  let server = null
  if (isDemo) {
    net = new Pretend(engine, batch, kick)
    server = await net.begin(settings.pictures ?? [])
    if (!wanted.has("unscanned")) setTimeout(() => net.scan(), 1500)
  } else {
    net = new Net(engine, batch, kick, Boolean(settings.isTest))
  }
  notices = new Notices({ store, batch, step, sound, push: settings.push, hasFingers })
  await init(server)
  listen()
  notices.begin().catch((error) => console.error(error))
  document.body.classList.add("is-here")
}

/// The country that the browser is set to, by its first language that names one.
function homeOf(languages) {
  for (const one of languages) {
    const region = /^[a-z]{2,3}(?:-[a-z]{4})?-([a-z]{2})\b/i.exec(one ?? "")?.[1]
    if (region) return region.toUpperCase()
  }
  return ""
}

/// Minutes east of UTC.
function zoneNow() {
  return -new Date().getTimezoneOffset()
}

async function init(server) {
  const { width, height, scale, rims } = fit()
  const likes = (what) => matchMedia(what).matches
  const languages = wanted.has("lang") ? [wanted.get("lang")] : (navigator.languages ?? [navigator.language])
  let flags = (settings.isTest ? FLAG_TEST : 0) | (server ? FLAG_SERVER : FLAG_ASKS) | FLAG_PAGE
  if (hasFingers) flags |= FLAG_FINGERS
  if (Speech.isThere) flags |= FLAG_SPEAKS
  // Whoever films the demo answers for the voices of a voice chat themself.
  if (isDemo && wanted.has("calls")) flags |= FLAG_CALLS | (wanted.has("video") ? FLAG_CALL_VIDEO : 0)
  // And of a phone's application, for the pages that only that has.
  if (isDemo && wanted.has("app")) flags |= FLAG_APP | FLAG_LIBRARY | FLAG_CAMERA
  if (likes("(prefers-color-scheme: dark)")) flags |= FLAG_DARK
  if (likes("(prefers-reduced-motion: reduce)")) flags |= FLAG_STILL
  if (languages.some((one) => /^(ru|uk|be|kk|ky|uz|tg|hy|az)\b/i.test(one))) flags |= FLAG_RUSSIAN
  const [device, system] = deviceName(), [apiId, apiHash] = applicationKeys()
  const random = crypto.getRandomValues(new Uint8Array(64))
  const [saved, choices] = store ? await Promise.all([store.secret("session"), store.plain("choices")]) : [new Uint8Array(), new Uint8Array()]
  // Secret chats are only where the sign-in is kept: without it their keys would be lost at once.
  if (store?.key || (isDemo && wanted.has("secrets"))) {
    const secrets = store?.key ? await store.secretFiles() : []
    batch.event(event.SECRET_KEPT, (out) => secrets.forEach(([name, bytes]) => out.text(name).sized(bytes)))
  }
  batch.event(event.SYSTEM_LANGUAGE, (out) => out.raw(new TextEncoder().encode(languages[0] ?? "")))
  batch.event(event.INIT, (out) => {
    out.u32(flags).u32(Number(apiId)).u32(width).u32(height).u32(scale).u32(zoneNow())
    out.text(apiHash).text(device).text(system).text(settings.version ?? "0")
    out.sized(saved).sized(random).sized(choices)
    if (server) out.raw([127, 0, 0, 1]).u32(443).raw(server)
  })
  batch.numbers(event.RIMS, ...rims)
  const home = homeOf(navigator.languages ?? [navigator.language])
  if (home) batch.event(event.HOME, (out) => out.raw(new TextEncoder().encode(home)))
  batch.event(event.DOWNLOADS, (out) => out.text("").u32(0).u32(0))
  // On a phone a page that is seen is the one in use, whether the browser calls that a focus or not.
  batch.numbers(event.FOCUSED, !document.hidden && (hasFingers || document.hasFocus()) ? 1 : 0)
  isStarted = true
  step()
}

function listen() {
  addEventListener("resize", fit)
  globalThis.visualViewport?.addEventListener("resize", fit)
  // The page isn't pushed up by the keyboard, whatever the browser would like.
  globalThis.visualViewport?.addEventListener("scroll", () => {
    scrollTo(0, 0)
    canvas.style.transform = visualViewport.offsetTop ? `translateY(${visualViewport.offsetTop}px)` : ""
  })
  const tell = (kind, ...values) => {
    batch.numbers(kind, ...values)
    step()
  }
  let hiddenAt = 0, zone = zoneNow()
  document.addEventListener("visibilitychange", () => {
    batch.numbers(event.AWAY, document.hidden ? AWAY_HIDDEN : 0)
    if (document.hidden) hiddenAt = Date.now()
    // A phone cuts the connections of a page that is away, and doesn't always tell it.
    else if (Date.now() - hiddenAt > 5000) batch.event(event.NETWORK)
    // Whoever comes back may have gone to another time zone.
    if (!document.hidden && zone !== zoneNow()) batch.numbers(event.ZONE, (zone = zoneNow()))
    tell(event.FOCUSED, document.hidden ? 0 : 1)
    if (!document.hidden) {
      mournGraphics()
      isDirty = true
      draw()
    }
  })
  addEventListener("focus", () => tell(event.FOCUSED, 1))
  addEventListener("blur", () => document.hidden && tell(event.FOCUSED, 0))
  addEventListener("online", () => {
    // The sort isn't known to a page: as over a wire.
    batch.event(event.NETWORK, (out) => out.u32(0))
    step()
  })
  addEventListener("offline", () => {
    batch.event(event.NETWORK, (out) => out.u32(2))
    step()
  })
  for (const kind of ["pointerdown", "touchend", "keydown"]) addEventListener(kind, () => sound.wake(), { capture: true, passive: true })
  const theme = () => tell(event.THEME, matchMedia("(prefers-color-scheme: dark)").matches ? 1 : 0, matchMedia("(prefers-reduced-motion: reduce)").matches ? 1 : 0, 0)
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", theme)
  matchMedia("(prefers-reduced-motion: reduce)").addEventListener("change", theme)
  // How large the system's text is: an iPhone has a font that is of that size, and elsewhere a browser has a size of its own for it.
  let seen = ""
  const seeing = () => {
    const probe = document.createElement("span")
    probe.style.cssText = "position: absolute; visibility: hidden; font: -apple-system-body"
    document.body.append(probe)
    const size = Number.parseFloat(getComputedStyle(probe).fontSize) || 16
    probe.remove()
    const points = Number(wanted.get("letters")) || Math.round(CSS.supports("font", "-apple-system-body") ? size : (size * 17) / 16)
    const flags = matchMedia("(prefers-contrast: more)").matches ? 2 : 0
    if (seen === (seen = `${points} ${flags}`)) return
    tell(event.SEEING, points, flags)
  }
  seeing()
  addEventListener("focus", seeing)
  document.addEventListener("visibilitychange", seeing)
  matchMedia("(prefers-contrast: more)").addEventListener("change", seeing)
  // Android's button to go back, which would else close the client.
  history.replaceState({ here: true }, "")
  history.pushState({ over: true }, "")
  addEventListener("popstate", () => {
    history.pushState({ over: true }, "")
    tell(event.KEY, 0xa6, 0)
  })
  addEventListener("dragover", (e) => e.preventDefault())
  addEventListener("drop", (e) => {
    e.preventDefault()
    if (e.dataTransfer.files.length) files.attach([...e.dataTransfer.files])
  })
}

function failed(text, words = "Что-то сломалось. Обновите страницу, вход сохранён.") {
  document.body.classList.remove("is-here")
  document.getElementById("wait").textContent = words
  globalThis.RATTLEGRAM_FAILED = text
}

/// A new version of the page is loaded while the old one is used. It takes the old one's place as soon as nobody would notice: when
/// the client has only just been opened, or comes back after a while.
const LOOKS_MS = 30 * 60_000, AWAY_MS = 60_000, FRESH_MS = 12_000
async function renew() {
  const { serviceWorker } = navigator
  const kept = await serviceWorker.register("sw.js", { updateViaCache: "none" })
  let isUsed = false, hiddenAt = 0, lookedAt = Date.now(), isTurning = false
  const isFree = () => !isStarted || (!hand.isBusy && !files.isBusy && !sound.isBusy)
  const turn = () => {
    if (!kept.waiting || !serviceWorker.controller || isTurning || !isFree()) return
    isTurning = true
    serviceWorker.addEventListener("controllerchange", () => location.reload(), { once: true })
    kept.waiting.postMessage({ isWanted: true })
  }
  const look = () => {
    if (Date.now() - lookedAt < LOOKS_MS) return
    lookedAt = Date.now()
    kept.update().catch(() => {})
  }
  for (const kind of ["pointerdown", "touchstart", "keydown"]) addEventListener(kind, () => (isUsed = true), { capture: true, passive: true })
  const follow = (worker) => worker?.addEventListener("statechange", () => {
    if (worker.state === "installed" && ((!isUsed && performance.now() < FRESH_MS) || (hiddenAt && Date.now() - hiddenAt > AWAY_MS))) turn()
  })
  follow(kept.installing)
  kept.addEventListener("updatefound", () => follow(kept.installing))
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) return void (hiddenAt = Date.now())
    const away = hiddenAt ? Date.now() - hiddenAt : 0
    hiddenAt = 0
    if (away > AWAY_MS) turn()
    look()
  })
  setInterval(look, LOOKS_MS / 3)
  // One that was loaded while the client was used the last time.
  turn()
}
if (settings.isKept && globalThis.isSecureContext && navigator.serviceWorker) renew().catch((error) => console.error(error))

begin().catch((error) => {
  console.error(error)
  failed(String(error))
})

// For looking into it by hand and for tests.
globalThis.rattlegram = { orders, counts, get files() { return files }, batch, step, texts, get net() { return net }, get pictures() { return pictures }, get hand() { return hand }, get frame() { return frame }, get ground() { return ground }, get painter() { return painter } }
