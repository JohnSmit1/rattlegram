// The pictures that the core names by numbers: photos and faces, moving stickers, and the frames of films.

import { photoOf } from "./photo.js"
import { css } from "./text.js"

/// Moving stickers are drawn so often, and no longer than this at once, so that a scroll stays smooth.
const FRAMES_A_SECOND = 30
const MOST_AT_ONCE_MS = 7
/// The frames of small ones are kept, up to so many bytes for one and for all, and then cost nothing any more.
const MOST_KEPT = 3 << 20, MOST_KEPT_IN_ALL = 48 << 20

const isPacked = (bytes) => bytes[0] === 0x1f && bytes[1] === 0x8b
const isWebm = (bytes) => bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3
const isMp4 = (bytes) => bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70

function newCanvas(width, height) {
  const canvas = document.createElement("canvas")
  canvas.width = width
  canvas.height = height
  return canvas
}

export class Pictures {
  /// `ready` is told each number whose picture has come or can't be shown, and `changed` when one looks different.
  constructor(engine, ready, changed) {
    Object.assign(this, { engine, ready, changed })
    this.kept = 0
    this.#hire()
    this.all = new Map()
    this.orders = new Map()
    this.last = 0
    /// What was drawn since the last tick, which is all that has to move.
    this.seen = new Set()
    this.isStill = false
    /// Whether the painter takes pixels, and not canvases.
    this.isRaw = false
  }

  /// A picture that is here, as the painter needs it.
  of(id) {
    if (!id) return null
    const picture = this.all.get(id)
    if (!picture) return null
    if (picture.moves) this.seen.add(picture)
    return picture.sw ? picture : null
  }

  /// The shape of a picture in one colour.
  tinted(id, color, w, h) {
    const picture = this.of(id)
    if (!picture || w <= 0 || h <= 0) return null
    const key = `${color} ${w} ${h} ${picture.frame ?? 0}`
    if (picture.tint?.key !== key) {
      const canvas = picture.tint?.canvas ?? newCanvas(w, h)
      if (canvas.width !== w || canvas.height !== h) [canvas.width, canvas.height] = [w, h]
      const to = canvas.getContext("2d")
      to.globalCompositeOperation = "copy"
      to.drawImage(picture.source, 0, 0, w, h)
      to.globalCompositeOperation = "source-in"
      to.fillStyle = css(color)
      to.fillRect(0, 0, w, h)
      picture.tint = { key, canvas }
    }
    return picture.tint.canvas
  }

  /// The thread that draws moving stickers. A page that may have none draws them itself.
  #hire() {
    this.opening = new Map()
    this.photos = new Map()
    try {
      this.player = new Worker("player.js", { type: "module" })
    } catch {
      return
    }
    this.player.postMessage({ module: this.engine.module })
    this.player.onmessage = ({ data }) => this.#played(data)
    this.player.onerror = () => {
      this.player = null
      for (const done of this.photos.values()) done(null)
      this.photos.clear()
      for (const [id, one] of this.opening) this.#openDrawing(id, one.width, one.height, one.bytes, one.isStill, one.isOnce)
      this.opening.clear()
    }
  }

  #played({ id, drawing, frames, rate, frame, pixels, isBad, asked, photo }) {
    if (asked) {
      this.photos.get(asked)?.(photo)
      return void this.photos.delete(asked)
    }
    if (pixels === undefined) {
      const one = this.opening.get(id)
      this.opening.delete(id)
      // It may have been let go of, or ordered anew.
      if (!one || this.orders.get(id) !== one.order) return void (drawing && this.player.postMessage({ order: "close", drawing }))
      this.orders.delete(id)
      if (isBad) return this.ready(id, false)
      const picture = this.#drawing(one.width, one.height, drawing, frames, rate, one.isStill, one.isOnce)
      picture.sw = 0
      this.#keep(id, picture)
      return this.#ask(id, picture, 0)
    }
    const picture = this.all.get(id)
    if (picture?.drawing !== drawing) return
    picture.isAsked = false
    if (!pixels.length) return
    const isFirst = picture.sw === 0
    picture.sw = picture.wide
    if (picture.cache) {
      picture.cache.set(frame, pixels)
      this.kept += pixels.length
    }
    this.#lay(picture, frame, pixels)
    if (isFirst) this.ready(id, true)
    else this.changed()
  }

  #unkeep(picture) {
    for (const pixels of picture.cache?.values() ?? []) this.kept -= pixels.length
    picture.cache = null
  }

  #ask(id, picture, frame) {
    picture.isAsked = true
    this.player.postMessage({ order: "draw", id, drawing: picture.drawing, frame, w: picture.wide, h: picture.sh })
  }

  #keep(id, picture) {
    this.#drop(this.all.get(id))
    picture.key = ++this.last
    picture.id = id
    this.all.set(id, picture)
  }

  #drop(picture) {
    if (!picture) return
    picture.close?.()
    picture.free?.()
    if (picture.source instanceof ImageBitmap) picture.source.close()
    if (picture.drawing) {
      if (this.player) this.player.postMessage({ order: "close", drawing: picture.drawing })
      else this.engine.words.drawing_close(picture.drawing)
      this.#unkeep(picture)
    }
    if (picture.film) {
      picture.film.pause()
      picture.film.removeAttribute("src")
      picture.film.load()
      URL.revokeObjectURL(picture.address)
    }
  }

  /// An encoded picture that is to fill a size.
  open(id, width, height, bytes) {
    const isStill = width >>> 31 !== 0, isOnce = (width >>> 30 & 1) !== 0
    width &= 0x3fffffff
    if (isPacked(bytes)) return this.#openDrawing(id, width, height, bytes, isStill, isOnce)
    if (isWebm(bytes) || isMp4(bytes)) return this.#openFilm(id, bytes, isWebm(bytes) ? "video/webm" : "video/mp4", isStill, isOnce)
    this.openBlob(id, width, height, new Blob([bytes]))
  }

  /// In the other thread if there is one, since a large photo takes longer than a frame of the screen.
  async #photo(blob, width, height) {
    if (!this.player) return photoOf(blob, width, height)
    const asked = ++this.last
    const photo = new Promise((done) => this.photos.set(asked, done))
    this.player.postMessage({ order: "photo", asked, blob, width, height })
    // Nothing comes from a thread that is no more.
    return (await photo) ?? photoOf(blob, width, height)
  }

  async openBlob(id, width, height, blob) {
    const order = ++this.last
    this.orders.set(id, order)
    const bitmap = await this.#photo(blob, width, height)
    // It may have been let go of, or ordered anew.
    if (this.orders.get(id) !== order) return bitmap?.close()
    this.orders.delete(id)
    if (bitmap) this.#keep(id, { source: bitmap, sw: bitmap.width, sh: bitmap.height })
    this.ready(id, bitmap !== null)
  }

  /// What lies behind the messages, made by an engine from a `command::WALL` after its number.
  async wall(id, body) {
    const head = new DataView(body.buffer, body.byteOffset, 8)
    const [width, height] = [head.getUint32(0, true), head.getUint32(4, true)]
    const order = ++this.last
    this.orders.set(id, order)
    const pixels = await this.#made(body)
    // It may have been let go of, or ordered anew.
    if (this.orders.get(id) !== order) return
    this.orders.delete(id)
    const isGood = pixels?.length === width * height * 4 && width * height > 0
    if (isGood) {
      const picture = { source: null, sw: width, sh: height, wide: width, version: 1 }
      if (this.isRaw) {
        picture.pixels = pixels
      } else {
        picture.source = newCanvas(width, height)
        picture.source.getContext("2d").putImageData(new ImageData(new Uint8ClampedArray(pixels.buffer), width, height), 0, 0)
      }
      this.#keep(id, picture)
    }
    this.ready(id, isGood)
  }

  async #made(body) {
    const here = () => this.engine.taken(this.engine.words.wall_make(this.engine.give(body)))
    if (!this.player) return here()
    const asked = ++this.last
    const made = new Promise((done) => this.photos.set(asked, done))
    this.player.postMessage({ order: "wall", asked, body })
    // Nothing comes from a thread that is no more.
    return (await made) ?? here()
  }

  #openDrawing(id, width, height, bytes, isStill, isOnce) {
    if (this.player) {
      const order = ++this.last
      this.orders.set(id, order)
      this.opening.set(id, { width, height, bytes, isStill, isOnce, order })
      return this.player.postMessage({ order: "open", id, bytes })
    }
    const { engine } = this
    const drawing = engine.words.drawing_open(engine.give(bytes))
    if (!drawing) return this.ready(id, false)
    const [frames, rate] = new Float32Array(engine.last().buffer.slice(0, 8))
    const picture = this.#drawing(width, height, drawing, frames, rate, isStill, isOnce)
    this.#keep(id, picture)
    this.#drawFrame(picture, 0)
    this.ready(id, true)
  }

  #drawing(width, height, drawing, frames, rate, isStill, isOnce) {
    // Fine lines need every pixel, but a large sticker needn't have three for each point of a phone.
    const times = Math.min(1, 420 / Math.max(width, height))
    const [wide, sh] = [width, height].map((side) => Math.max(1, Math.round(side * times)))
    const moves = !isStill && frames > 1
    const step = Math.max(1, Math.round(rate / FRAMES_A_SECOND))
    const isSmall = moves && Math.ceil(frames / step) * wide * sh * 4 <= MOST_KEPT
    return {
      source: this.isRaw ? null : newCanvas(wide, sh), sw: wide, wide, sh, drawing, frames, rate, frame: -1, passed: 0, pace: 1000, isOnce, moves,
      cache: isSmall ? new Map() : null,
    }
  }

  #drawFrame(picture, frame) {
    const { engine } = this
    const pixels = engine.taken(engine.words.drawing_draw(picture.drawing, frame, picture.sw, picture.sh))
    picture.frame = frame
    if (pixels.length) this.#lay(picture, frame, pixels)
  }

  /// Puts the pixels of a frame where the painter finds them.
  #lay(picture, frame, pixels) {
    picture.frame = frame
    picture.version = (picture.version ?? 0) + 1
    // The graphics processor takes them as they are.
    if (this.isRaw) return void (picture.pixels = pixels)
    picture.context ??= picture.source.getContext("2d")
    picture.context.putImageData(new ImageData(new Uint8ClampedArray(pixels.buffer), picture.wide, picture.sh), 0, 0)
  }

  #openFilm(id, bytes, type, isStill, isOnce) {
    const film = document.createElement("video")
    film.muted = film.playsInline = true
    film.loop = !isOnce
    film.preload = "auto"
    const address = URL.createObjectURL(new Blob([bytes], { type }))
    const picture = { source: film, sw: 0, sh: 0, film, address, moves: !isStill, pace: 1000 }
    this.#keep(id, picture)
    film.addEventListener("loadeddata", () => {
      if (this.all.get(id) !== picture) return
      picture.sw = film.videoWidth
      picture.sh = film.videoHeight
      picture.version = 1
      if (film.requestVideoFrameCallback) {
        picture.hasNew = true
        const next = () => {
          if (this.all.get(id) !== picture) return
          picture.version += 1
          picture.hasNew = true
          film.requestVideoFrameCallback(next)
        }
        film.requestVideoFrameCallback(next)
      }
      this.ready(id, true)
    }, { once: true })
    film.addEventListener("error", () => this.all.get(id) === picture && this.ready(id, false), { once: true })
    film.src = address
    film.load()
  }

  /// The frames of a player of films.js are shown as that picture.
  show(id, source, sw, sh) {
    const old = this.all.get(id)
    if (old?.source === source) {
      old.sw = sw
      old.sh = sh
      old.version += 1
      return
    }
    this.#keep(id, { source, sw, sh, version: 0, isLive: true })
  }

  pace(id, pace, isRestarted) {
    const picture = this.all.get(id)
    if (!picture) return
    picture.pace = pace
    if (picture.film) {
      if (isRestarted) picture.film.currentTime = 0
      if (pace) picture.film.playbackRate = pace / 1000
    }
    if (isRestarted) picture.passed = 0
  }

  forget(id) {
    this.orders.delete(id)
    this.#drop(this.all.get(id))
    this.all.delete(id)
  }

  /// Moves on what was seen last. Tells whether anything of it looks different now.
  tick(nowMs) {
    const passed = Math.min(nowMs - (this.ticked ?? nowMs), 100)
    this.ticked = nowMs
    let hasChanged = false
    const until = performance.now() + MOST_AT_ONCE_MS
    for (const picture of this.all.values()) {
      if (picture.film && !this.seen.has(picture) && !picture.film.paused) picture.film.pause()
    }
    for (const picture of this.seen) {
      const isHeld = this.isStill || picture.pace === 0
      if (picture.film) {
        if (isHeld) picture.film.pause()
        else if (picture.film.paused && !picture.film.ended) picture.film.play().catch(() => {})
        // The page is drawn anew when the film has gone on, and not with every frame of the screen.
        hasChanged ||= picture.hasNew ?? !isHeld
        if (picture.hasNew) picture.hasNew = false
        continue
      }
      if (isHeld) continue
      picture.passed += (passed * picture.pace) / 1000
      const step = Math.max(1, Math.round(picture.rate / FRAMES_A_SECOND))
      let frame = Math.floor((picture.passed * picture.rate) / 1000 / step) * step
      if (picture.isOnce) frame = Math.min(frame, picture.frames - 1)
      else frame %= picture.frames
      if (frame === picture.frame) continue
      const kept = picture.cache?.get(frame)
      if (kept) {
        this.#lay(picture, frame, kept)
        hasChanged = true
      } else if (this.player) {
        // All that is kept has its end, and what is asked for comes when it is made.
        if (this.kept > MOST_KEPT_IN_ALL) this.#unkeep(picture)
        if (!picture.isAsked) this.#ask(picture.id, picture, frame)
      } else if (performance.now() <= until) {
        this.#drawFrame(picture, frame)
        hasChanged = true
      }
    }
    return hasChanged
  }

  /// Whether anything that was seen last wants to be moved on.
  get isMoving() {
    return !this.isStill && this.seen.size > 0
  }
}
