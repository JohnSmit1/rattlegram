// The players of videos. The browser decodes them, and their frames are drawn where the core has a picture.

import { event } from "./wire.js"

const OPENING = 0, PLAYING = 1, PAUSED = 2, WAITING = 3, ENDED = 4, FAILED = 5
const HAS_SOUND = 1, HAS_FRAME = 2
const STARTS_PAUSED = 1, STARTS_MUTED = 2, IS_SILENT = 4
/// A larger one doesn't fit into the memory of a page on a phone.
const MOST = 300 << 20

export class Films {
  constructor(batch, kick, pictures, changed) {
    Object.assign(this, { batch, kick, pictures, changed })
    this.all = new Map()
  }

  open(id, { size, volume, speed, flags, blob }) {
    this.close(id, true)
    const film = document.createElement("video")
    film.playsInline = true
    film.muted = (flags & (STARTS_MUTED | IS_SILENT)) !== 0
    film.volume = Math.min(1, volume / 1000)
    film.defaultPlaybackRate = film.playbackRate = Math.max(speed, 100) / 1000
    // Said while the finger is still known, or an iPhone lets it play only without its sound.
    film.load()
    const one = { id, film, size, here: 0, state: OPENING, wantsPlay: !(flags & STARTS_PAUSED), told: 0 }
    this.all.set(id, one)
    const say = (state) => {
      if (this.all.get(id) !== one) return
      one.state = state
      this.#tell(one)
    }
    film.onloadeddata = () => {
      this.#show(one)
      say(film.paused ? PAUSED : PLAYING)
    }
    film.onplaying = () => {
      say(PLAYING)
      this.#follow(one)
    }
    film.onpause = () => !film.ended && say(PAUSED)
    film.onwaiting = () => say(WAITING)
    film.onended = () => say(ENDED)
    film.onseeked = () => {
      this.#show(one)
      say(film.paused ? (film.ended ? ENDED : PAUSED) : PLAYING)
    }
    film.ontimeupdate = () => performance.now() - one.told > 200 && say(one.state)
    film.onerror = () => film.getAttribute("src") && say(FAILED)
    if (blob) return this.#start(one, blob)
    if (size > MOST) return say(FAILED)
    one.bytes = new Uint8Array(size)
    one.has = new Set()
    this.#tell(one)
    this.batch.event(event.VIDEO_WANT, (out) => out.u32(id).u64(0).u64(size))
    this.kick()
  }

  part(id, offset, bytes) {
    const one = this.all.get(id)
    if (!one?.bytes || one.has.has(offset)) return
    one.has.add(offset)
    one.bytes.set(bytes.subarray(0, Math.max(0, one.size - offset)), offset)
    one.here += bytes.length
    if (one.here < one.size) return
    const blob = new Blob([one.bytes], { type: "video/mp4" })
    one.bytes = null
    this.#start(one, blob)
  }

  #start(one, blob) {
    one.address = URL.createObjectURL(blob)
    one.film.src = one.address
    if (one.seek) one.film.currentTime = one.seek
    if (one.wantsPlay) this.#play(one)
    else one.film.load()
  }

  #play(one) {
    one.film.play().catch((error) => {
      if (error.name !== "NotAllowedError" || this.all.get(one.id) !== one) return
      // What nobody has touched may only play without its sound.
      one.state = PAUSED
      this.#tell(one)
    })
  }

  #show(one) {
    const { film } = one
    if (!film.videoWidth) return
    this.pictures.show(one.id, film, film.videoWidth, film.videoHeight)
    this.changed()
  }

  /// Each new frame has the page drawn anew.
  #follow(one) {
    if (one.isFollowed) return
    one.isFollowed = true
    const next = () => {
      if (this.all.get(one.id) !== one || one.film.paused || one.film.ended) {
        one.isFollowed = false
        return
      }
      this.#show(one)
      wait()
    }
    const wait = () => (one.film.requestVideoFrameCallback ? one.film.requestVideoFrameCallback(next) : requestAnimationFrame(next))
    wait()
  }

  order(id, order, value) {
    const one = this.all.get(id)
    if (!one) return
    const { film } = one
    const number = Number(value)
    if (order === 1) {
      one.wantsPlay = true
      if (one.address) this.#play(one)
    } else if (order === 2) {
      one.wantsPlay = false
      film.pause()
    } else if (order === 3) {
      if (one.address) film.currentTime = number / 1000
      else one.seek = number / 1000
    } else if (order === 4) {
      film.volume = Math.min(1, number / 1000)
    } else if (order === 5) {
      film.muted = number !== 0
    } else if (order === 6) {
      film.playbackRate = number / 1000
    } else if (order === 8) {
      one.state = FAILED
      this.#tell(one)
    } else if (order === 9) {
      film.muted = !(value & 1n)
    }
  }

  close(id, keeps) {
    const one = this.all.get(id)
    if (!one) return
    this.all.delete(id)
    const { film } = one
    if (keeps && film.videoWidth) {
      // Its last frame stays, but the player doesn't.
      const canvas = document.createElement("canvas")
      canvas.width = film.videoWidth
      canvas.height = film.videoHeight
      canvas.getContext("2d").drawImage(film, 0, 0)
      this.pictures.show(id, canvas, canvas.width, canvas.height)
    }
    film.pause()
    film.removeAttribute("src")
    film.load()
    if (one.address) URL.revokeObjectURL(one.address)
  }

  #tell(one) {
    const { film, state } = one
    one.told = performance.now()
    const ms = (seconds) => (Number.isFinite(seconds) ? Math.round(seconds * 1000) : 0)
    const hasSound = film.mozHasAudio ?? film.audioTracks?.length !== 0
    const flags = (hasSound ? HAS_SOUND : 0) | (film.readyState >= 2 ? HAS_FRAME : 0)
    this.batch.event(event.VIDEO_STATE, (out) =>
      out.u32(one.id).u32(state).u32(flags).u64(ms(film.currentTime)).u64(ms(film.duration)).u32(film.videoWidth).u32(film.videoHeight),
    )
    this.kick()
  }
}
