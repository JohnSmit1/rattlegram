// What the page and the core say to each other: see core/src/bridge.rs, whose numbers these are.

export const event = {
  INIT: 1, CONNECTED: 2, RECEIVED: 3, DISCONNECTED: 4, RESIZED: 5, POINTER: 6, WHEEL: 7, KEY: 8, TEXT: 9, MEASURED: 10,
  PICTURE: 11, THEME: 12, FOCUSED: 13, NETWORK: 14, OPEN_CHAT: 15, ZONE: 16, KEYS_GONE: 156, SYSTEM_LANGUAGE: 183, SAVED: 17, ATTACHED: 18, PART: 19, FOUND: 22,
  SOUND: 23, SOUND_BANDS: 178, MIC: 24, LEVEL: 25, RECORDED: 26, VIDEO_STATE: 30, VIDEO_WANT: 31, CACHE_GOT: 35, CACHE_STATE: 36, DOWNLOADS: 50,
  TARGET: 52, FILES: 53, PICTURE_COPIED: 54, WALL_KEPT: 66, PASTED: 67, EDITED: 71, AWAY: 109, VIDEO_THUMB: 110, HOME: 127, WEIGHED: 132,
  LIGHTENED: 134, SEEING: 154, TWO: 161, PAN: 135, PUSH: 136, PUSHED: 137, RIMS: 138, SPOKEN: 48, ERASE: 177, STORY_DRAFTS: 150,
  SECRET_KEPT: 205, SMALL_PICTURE: 254,
}

export const command = {
  CONNECT: 1, SEND: 2, DISCONNECT: 3, LOG: 4, WAKE: 5, SAVE: 6, MEASURE: 7, FORGET_TEXTS: 8, FRAME: 9, PICTURE: 10,
  FORGET_PICTURE: 11, CURSOR: 12, COPY: 13, PASTE: 14, OPEN_LINK: 15, NOTIFY: 16, UNREAD: 17, CARET: 18, FILE_PART: 19,
  OPEN_FILE: 20, READ_PART: 21, PICTURE_OF: 22, DETACH: 23, CHOOSE_FILES: 24, CHOICES: 25, FIND: 28, CHECK_SAVED: 29,
  SOUND_WATCH: 225, SOUND_PART: 30, SOUND_PLAY: 31, SOUND_SET: 32, SOUND_STOP: 33, SOUND_FORGET: 34, RECORD: 35, PICTURE_PACE: 36,
  VIDEO_OPEN: 40, VIDEO_PART: 41, VIDEO_ORDER: 42, VIDEO_CLOSE: 43, FULLSCREEN: 44, CACHE_GET: 50, CACHE_PUT: 51,
  CACHE_SETTINGS: 52, SCALE: 54, THEME: 55, CHIME: 60, SPEAK: 62, SAVE_AS: 75, SAVE_ALL_AS: 76, CANCEL_SAVE: 77, CHECK_FILES: 78,
  COPY_PICTURE: 82, WALL: 96, KEEP_WALL: 97, COPY_RICH: 98, STILL: 100, EDIT_FILE: 101, PICTURE_EDITED: 103, FILM_STRIP: 104,
  VIDEO_OPEN_FILE: 105, ATTACH_PART: 106, PICTURE_GROUND: 120, GROUND: 152, VIDEO_THUMB: 153, WEIGH: 172, LIGHTEN: 173, SMALL_PICTURE: 254,
  FACE_STILL: 195, KEYS: 202, KEYS_LOAD: 159, GRAB: 203, PUSH: 204, PUSH_LOOK: 205, PUSH_FACE: 206, METER: 207, HALT: 208, SCROLLS: 197, TWO_FINGERS: 185, WARM: 209, PRESS: 211, RING: 188, BEFORE: 224,
  SECRET_PUT: 243, SECRET_FORGET: 244,
}

const encoder = new TextEncoder()
const decoder = new TextDecoder()

/// Bytes that grow as they are written, with numbers as the core reads them.
export class Writer {
  constructor(size = 1 << 12) {
    this.bytes = new Uint8Array(size)
    this.view = new DataView(this.bytes.buffer)
    this.length = 0
  }

  #reserve(count) {
    const wanted = this.length + count
    if (wanted > this.bytes.length) {
      const bytes = new Uint8Array(Math.max(wanted, this.bytes.length * 2))
      bytes.set(this.bytes.subarray(0, this.length))
      this.bytes = bytes
      this.view = new DataView(bytes.buffer)
    }
    const at = this.length
    this.length = wanted
    return at
  }

  u32(value) {
    const at = this.#reserve(4)
    this.view.setUint32(at, value, true)
    return this
  }

  u64(value) {
    const at = this.#reserve(8)
    this.view.setBigUint64(at, BigInt.asUintN(64, BigInt(value)), true)
    return this
  }

  raw(bytes) {
    // The place first: making room may give other bytes than there were.
    const at = this.#reserve(bytes.length)
    this.bytes.set(bytes, at)
    return this
  }

  /// Bytes with their length before them, padded to a multiple of four, as in TL.
  sized(bytes) {
    const head = bytes.length < 254 ? 1 : 4
    const at = this.#reserve(head + bytes.length + (-(head + bytes.length) & 3))
    if (head === 1) {
      this.bytes[at] = bytes.length
    } else {
      this.view.setUint32(at, 254 | bytes.length << 8, true)
    }
    this.bytes.set(bytes, at + head)
    this.bytes.fill(0, at + head + bytes.length, this.length)
    return this
  }

  text(text) {
    return this.sized(encoder.encode(text))
  }

  taken() {
    return this.bytes.subarray(0, this.length)
  }
}

export class Reader {
  constructor(bytes) {
    this.bytes = bytes
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length)
    this.at = 0
  }

  u32() {
    const value = this.view.getUint32(this.at, true)
    this.at += 4
    return value
  }

  i32() {
    return this.u32() | 0
  }

  u64() {
    const value = this.view.getBigUint64(this.at, true)
    this.at += 8
    return value
  }

  /// The same as a number, for sizes and places in files, which are small enough for one.
  size() {
    return Number(this.u64())
  }

  sized() {
    const first = this.bytes[this.at]
    const [head, length] = first < 254 ? [1, first] : [4, this.view.getUint32(this.at, true) >>> 8]
    const start = this.at + head
    this.at = start + length + (-(head + length) & 3)
    return this.bytes.subarray(start, start + length)
  }

  text() {
    return decoder.decode(this.sized())
  }

  rest() {
    return this.bytes.subarray(this.at)
  }

  restText() {
    return decoder.decode(this.rest())
  }

  get isDone() {
    return this.at >= this.bytes.length
  }
}

/// The events that the core gets next, all at once.
export class Batch {
  constructor() {
    this.start()
  }

  start() {
    this.out = new Writer(1 << 12)
    // The time stands before the events, and is known when the batch goes.
    this.out.u64(0)
    this.count = 0
  }

  /// `body` writes what the event holds.
  event(kind, body) {
    const head = this.out.length
    this.out.u32(0).raw([kind])
    const from = this.out.length
    body?.(this.out)
    this.out.view.setUint32(head, this.out.length - from, true)
    this.count += 1
  }

  numbers(kind, ...values) {
    this.event(kind, (out) => values.forEach((value) => out.u32(value)))
  }

  take(nowMs) {
    this.out.view.setBigUint64(0, BigInt(Math.floor(nowMs)), true)
    const bytes = this.out.taken()
    this.start()
    return bytes
  }
}
