// Files that the user sends, and those that come from Telegram.

import { Writer, event } from "./wire.js"

/// The longest side of a photo that is sent as one.
const PHOTO_SIDE = 2560
const MOST_WAIT = 4000

async function photoOf(blob, side = PHOTO_SIDE, quality = 0.87) {
  const bitmap = await createImageBitmap(blob)
  const times = Math.min(1, side / Math.max(bitmap.width, bitmap.height))
  const canvas = document.createElement("canvas")
  canvas.width = Math.max(1, Math.round(bitmap.width * times))
  canvas.height = Math.max(1, Math.round(bitmap.height * times))
  const context = canvas.getContext("2d")
  context.fillStyle = "#fff"
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.imageSmoothingQuality = "high"
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  bitmap.close()
  const photo = await new Promise((done) => canvas.toBlob(done, "image/jpeg", quality))
  return { photo, width: canvas.width, height: canvas.height }
}

/// The size and length of a video, or of a sound, whose size is 0.
function filmOf(blob, kind) {
  return new Promise((done) => {
    const film = document.createElement(kind)
    const address = URL.createObjectURL(blob)
    const end = () => {
      clearTimeout(timer)
      URL.revokeObjectURL(address)
      done({ width: film.videoWidth || 0, height: film.videoHeight || 0, seconds: Number.isFinite(film.duration) ? Math.round(film.duration) : 0 })
    }
    const timer = setTimeout(end, MOST_WAIT)
    film.preload = "metadata"
    film.muted = true
    film.onloadedmetadata = film.onerror = end
    film.src = address
  })
}

/// The first frame of a video that isn't black, no larger than a side, as a picture of that kind.
async function frameOf(blob, side, kind) {
  const film = document.createElement("video")
  const address = URL.createObjectURL(blob)
  film.muted = film.playsInline = true
  film.preload = "auto"
  try {
    await new Promise((done, failed) => {
      const timer = setTimeout(failed, MOST_WAIT)
      film.onloadeddata = () => (film.currentTime = Math.min(0.1, (film.duration || 0) / 2))
      film.onseeked = () => done(clearTimeout(timer))
      film.onerror = failed
      film.src = address
      film.load()
    })
    const times = Math.min(1, side / Math.max(film.videoWidth, film.videoHeight))
    const canvas = document.createElement("canvas")
    canvas.width = Math.max(1, Math.round(film.videoWidth * times))
    canvas.height = Math.max(1, Math.round(film.videoHeight * times))
    canvas.getContext("2d").drawImage(film, 0, 0, canvas.width, canvas.height)
    return await new Promise((done) => canvas.toBlob(done, kind, 0.85))
  } finally {
    film.removeAttribute("src")
    film.load()
    URL.revokeObjectURL(address)
  }
}

export class Files {
  constructor(batch, kick) {
    Object.assign(this, { batch, kick })
    this.sent = new Map()
    this.lastKey = BigInt(Date.now()) << 16n
    this.saved = new Map()
    this.input = document.createElement("input")
    this.input.type = "file"
    this.input.multiple = true
    this.input.hidden = true
    document.body.append(this.input)
    this.input.onchange = () => {
      this.attach([...this.input.files])
      this.input.value = ""
    }
    /// Files that the core writes, by their tickets, as far as they have come.
    this.arriving = new Map()
  }

  /// Any files, photos and videos, or what the camera takes now.
  choose(kind) {
    this.input.accept = kind ? "image/*,video/*" : ""
    if (kind === 2) this.input.setAttribute("capture", "environment")
    else this.input.removeAttribute("capture")
    this.input.click()
  }

  async attach(files) {
    for (const file of files) {
      const key = ++this.lastKey
      const about = { width: 0, height: 0, seconds: 0, photo: null }
      const kind = file.type.split("/")[0]
      try {
        if (kind === "image" && file.type !== "image/gif" && file.type !== "image/svg+xml") Object.assign(about, await photoOf(file))
        else if (kind === "video" || kind === "audio") Object.assign(about, await filmOf(file, kind))
      } catch {
        // A picture that the browser can't open goes as a file.
      }
      this.sent.set(key, { file, photo: about.photo })
      this.batch.event(event.ATTACHED, (out) => {
        out.u64(key).u64(file.size).u64(about.photo?.size ?? 0).u32(about.width).u32(about.height).u32(about.seconds)
        out.text(file.name).text(file.type || "application/octet-stream")
      })
      this.kick()
    }
  }

  /// A file that the core writes itself comes in parts, in any order, and the last one after all others: a voice message out of several
  /// runs of the microphone. The answer is what `EDITED` says of a file that was made.
  arrive(ticket, offset, isLast, name, bytes) {
    const parts = this.arriving.get(ticket) ?? []
    parts.push([offset, bytes.slice()])
    this.arriving.set(ticket, parts)
    if (!isLast) return
    this.arriving.delete(ticket)
    parts.sort((a, b) => a[0] - b[0])
    const type = name.endsWith(".ogg") ? "audio/ogg" : "application/octet-stream"
    const file = new File(parts.map((part) => part[1]), name, { type })
    const key = this.keep(file)
    this.batch.event(event.EDITED, (out) => {
      out.u32(ticket).u64(key).u64(file.size).u64(0).u32(0).u32(0).u32(0).text(name).text(type)
    })
    this.kick()
  }

  /// A picture that `paint` draws on a canvas of that size, attached as a JPEG, which `EDITED` of the ticket tells of,
  /// or that it couldn't be made.
  async still(ticket, width, height, paint) {
    let blob = null
    try {
      const canvas = document.createElement("canvas")
      canvas.width = width
      canvas.height = height
      paint(canvas)
      blob = await new Promise((done) => canvas.toBlob(done, "image/jpeg", 0.92))
    } catch {
      // What can't be drawn makes no file.
    }
    if (!blob) {
      this.batch.event(event.EDITED, (out) => out.u32(ticket))
      return this.kick()
    }
    const file = new File([blob], "card.jpg", { type: "image/jpeg" })
    const key = this.keep(file)
    this.sent.get(key).photo = file
    this.batch.event(event.EDITED, (out) => {
      out.u32(ticket).u64(key).u64(file.size).u64(file.size).u32(width).u32(height).u32(0).text(file.name).text(file.type)
    })
    this.kick()
  }

  /// A file of our own making, such as a voice message. Gives its key.
  keep(file) {
    const key = ++this.lastKey
    this.sent.set(key, { file, photo: null })
    return key
  }

  blob(key, asPhoto) {
    const one = this.sent.get(key)
    return one && ((asPhoto && one.photo) || one.file)
  }

  /// What an attached file looks like: a photo is itself, and a video its first frame.
  async look(key, side) {
    const one = this.sent.get(key)
    if (!one) return null
    if (!one.file.type.startsWith("video/")) return one.photo ?? one.file
    one.look ??= frameOf(one.file, 1280, "image/webp").catch(() => null)
    return side ? frameOf(one.file, side, "image/jpeg").catch(() => null) : one.look
  }

  /// The small picture that goes with a video.
  async thumb(key) {
    const blob = await this.look(key, 320)
    const bytes = blob ? new Uint8Array(await blob.arrayBuffer()) : new Uint8Array()
    this.batch.event(event.VIDEO_THUMB, (out) => out.u64(key).raw(bytes))
    this.kick()
  }

  /// The small picture of a photo or a video that goes within a message of a secret chat.
  async small(key) {
    const one = this.sent.get(key)
    let blob = null
    try {
      if (one?.file.type.startsWith("video/")) blob = await this.look(key, 90)
      else if (one) blob = (await photoOf(one.photo ?? one.file, 90, 0.6)).photo
    } catch {
      // A file that is no picture goes without one.
    }
    const bytes = blob ? new Uint8Array(await blob.arrayBuffer()) : new Uint8Array()
    this.batch.event(event.SMALL_PICTURE, (out) => out.u64(key).raw(bytes))
    this.kick()
  }

  async read(key, offset, length, asPhoto) {
    let bytes = new Uint8Array()
    try {
      const blob = this.blob(key, asPhoto)
      if (blob) bytes = new Uint8Array(await blob.slice(offset, offset + length).arrayBuffer())
    } catch {
      // It was deleted or changed meanwhile, which the empty answer says.
    }
    this.batch.event(event.PART, (out) => out.u64(key).u64(offset).raw(bytes))
    this.kick()
  }

  /// Whether something chosen here isn't sent yet, and would be lost with the page.
  get isBusy() {
    return this.sent.size > 0
  }

  detach(key) {
    this.sent.delete(key)
  }

  /// A part of a file for the downloads. Once it is whole the browser puts it there.
  part(key, offset, isLast, name, bytes) {
    let file = this.saved.get(key)
    if (!file || file.blob) this.saved.set(key, (file = { out: new Writer(1 << 16), name }))
    const { out } = file
    if (offset > out.length) out.raw(new Uint8Array(offset - out.length))
    if (offset === out.length) out.raw(bytes)
    else out.bytes.set(bytes, offset)
    if (!isLast) return
    file.blob = new Blob([out.taken()])
    file.out = null
    this.#hand(file)
    this.tell(key)
  }

  #hand(file) {
    const link = document.createElement("a")
    link.href = URL.createObjectURL(file.blob)
    link.download = file.name
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 60_000)
  }

  open(key) {
    const file = this.saved.get(key)
    if (file?.blob) this.#hand(file)
    else this.tell(key)
  }

  tell(key) {
    const file = this.saved.get(key)
    const isGood = Boolean(file?.blob)
    this.batch.event(event.SAVED, (out) => out.u64(key).u32(isGood ? 1 : 0).text(isGood ? file.name : ""))
    this.kick()
  }
}
