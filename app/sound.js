// What is heard: the small sounds that the core makes itself, and voices and songs from Telegram.

import { event } from "./wire.js"

/// How the microphone does.
const RECORDS = 0, NO_MIC = 1, FORBIDDEN = 2, MIC_FAILED = 3
const RATE = 48000

const ENDED = 0, PLAYING = 1, PAUSED = 2, FAILED = 3

// What is looked at of music: so many samples at that rate, as `bands_of` wants them, and of no larger file than that.
const HEARD = 512, HEARD_RATE = 16000, MOST_HEARD = 24 << 20

/// What kind of file it is, by its first bytes.
function kindOf(bytes) {
  const head = String.fromCharCode(...bytes.subarray(0, 12))
  if (head.startsWith("OggS")) return "audio/ogg"
  if (head.startsWith("fLaC")) return "audio/flac"
  if (head.startsWith("RIFF")) return "audio/wav"
  if (head.slice(4, 8) === "ftyp") return "audio/mp4"
  return "audio/mpeg"
}

export class Sound {
  /// `attached` takes what was recorded, from where it is sent.
  constructor(engine, attached, batch, kick) {
    Object.assign(this, { engine, attached, batch, kick })
    // Older iPhones know no voice messages, so the engine makes something that they do.
    this.needsHelp = !new Audio().canPlayType('audio/ogg; codecs="opus"')
    this.files = new Map()
    this.context = null
    this.waiting = null
    this.player = null
  }

  /// A browser lets a page be heard only once somebody has touched it.
  wake() {
    this.context ??= new (globalThis.AudioContext ?? globalThis.webkitAudioContext)({ sampleRate: 48000 })
    if (this.context.state !== "running") this.context.resume().catch(() => {})
    // An iPhone lets a player be heard later only if a finger has started it once.
    if (!this.audio) {
      this.audio = new Audio()
      this.audio.load()
    }
  }

  /// Left and right samples of 16 bits in turn.
  chime(waits, bytes) {
    if (waits) {
      this.waiting = bytes
      return
    }
    if (this.context?.state !== "running" || bytes.length < 4) return
    const samples = new Int16Array(bytes.slice().buffer)
    const buffer = this.context.createBuffer(2, samples.length >> 1, 48000)
    for (const side of [0, 1]) {
      const to = buffer.getChannelData(side)
      for (let i = 0; i < to.length; i++) to[i] = samples[i * 2 + side] / 32768
    }
    const source = this.context.createBufferSource()
    source.buffer = buffer
    source.connect(this.context.destination)
    source.start()
  }

  /// A notification shows, so what goes with it is heard.
  ring() {
    const bytes = this.waiting
    this.waiting = null
    if (bytes) this.chime(false, bytes)
  }

  part(key, offset, total, isLast, bytes) {
    let file = this.files.get(key)
    if (!file) this.files.set(key, (file = { bytes: new Uint8Array(total), isWhole: false }))
    file.bytes.set(bytes, offset)
    file.isWhole ||= isLast
    if (isLast && this.wanted?.key === key) this.play(key, this.wanted.position, this.wanted.speed)
  }

  play(key, position, speed) {
    const file = this.files.get(key)
    this.stop()
    if (!file?.isWhole) {
      this.wanted = { key, position, speed }
      return
    }
    this.wanted = null
    const player = this.audio ?? new Audio()
    let bytes = file.bytes, kind = kindOf(bytes)
    if (this.needsHelp && kind === "audio/ogg") {
      file.made ??= this.engine.taken(this.engine.words.voice_open(this.engine.give(bytes)))
      if (file.made.length) [bytes, kind] = [file.made, "audio/wav"]
    }
    const address = URL.createObjectURL(new Blob([bytes], { type: kind }))
    Object.assign(this, { player, address, key })
    const tell = (state) => this.player === player && this.#tell(state)
    player.preservesPitch = true
    player.onloadedmetadata = () => {
      if (position) player.currentTime = position / 1000
      player.playbackRate = speed / 1000
    }
    player.onplaying = () => tell(PLAYING)
    player.ontimeupdate = () => !player.paused && tell(PLAYING)
    player.onpause = () => !player.ended && tell(PAUSED)
    player.onended = () => tell(ENDED)
    player.onerror = () => tell(FAILED)
    player.src = address
    player.play().catch((error) => error.name === "NotAllowedError" && tell(PAUSED))
  }

  set(isPaused, speed) {
    if (!this.player) return
    this.player.playbackRate = speed / 1000
    if (isPaused) this.player.pause()
    else this.player.play().catch(() => {})
  }

  stop() {
    this.wanted = null
    if (!this.player) return
    const player = this.player
    this.player = null
    player.onplaying = player.ontimeupdate = player.onpause = player.onended = player.onerror = player.onloadedmetadata = null
    player.pause()
    player.removeAttribute("src")
    URL.revokeObjectURL(this.address)
  }

  /// The page of music is seen, whose sand leaps by what is heard: about thirty times a second that is told in its parts.
  watch(isWatched) {
    clearInterval(this.telling)
    this.telling = isWatched ? setInterval(() => this.#tellBands(), 33) : 0
    if (!isWatched) this.heard = null
  }

  #tellBands() {
    const { player, key, engine } = this
    if (!player || player.paused || document.hidden) return
    if (this.heard?.key !== key) return void this.#hear(key)
    const { samples } = this.heard
    if (!samples) return
    const from = Math.max(0, Math.round(player.currentTime * HEARD_RATE) - (HEARD >> 1))
    const piece = samples.slice(from, from + HEARD)
    const bands = engine.taken(engine.words.bands_of(engine.give(new Uint8Array(piece.buffer))))
    this.batch.event(event.SOUND_BANDS, (out) => out.u64(key).raw(bands))
    this.kick()
  }

  /// The file's own sound, thin enough to be kept while it is looked at. The player itself isn't touched, since one that goes through
  /// here would fall silent on an iPhone as soon as the page is put away.
  async #hear(key) {
    const heard = (this.heard = { key, samples: null })
    const file = this.files.get(key)
    if (!file?.isWhole || file.bytes.length > MOST_HEARD || !globalThis.OfflineAudioContext) return
    try {
      const sound = await new OfflineAudioContext(1, 1, HEARD_RATE).decodeAudioData(file.bytes.slice().buffer)
      if (this.heard !== heard) return
      const samples = sound.getChannelData(0)
      for (let side = 1; side < sound.numberOfChannels; side++) {
        const other = sound.getChannelData(side)
        for (let i = 0; i < samples.length; i++) samples[i] += other[i]
      }
      if (sound.numberOfChannels > 1) for (let i = 0; i < samples.length; i++) samples[i] /= sound.numberOfChannels
      heard.samples = samples
    } catch {
      // What can't be read is heard all the same, and the sand lies still.
    }
  }

  forget(key) {
    if (this.key === key) this.stop()
    this.files.delete(key)
  }

  /// Whether somebody speaks or listens now.
  get isBusy() {
    return Boolean(this.recording) || Boolean(this.audio && !this.audio.paused && !this.audio.ended)
  }

  // The microphone.

  record(action) {
    if (action === 0) return this.#listen()
    const recording = this.recording
    this.recording = null
    this.#hush(recording)
    if (!recording?.isGoing || action !== 1) {
      if (recording?.isGoing) this.engine.words.record_finish()
      return
    }
    const { engine } = this
    const all = engine.taken(engine.words.record_finish())
    if (all.length < 8) return this.batch.numbers(event.MIC, MIC_FAILED)
    const view = new DataView(all.buffer)
    const [length, waves] = [view.getUint32(0, true), view.getUint32(4, true)]
    const file = new Blob([all.subarray(8 + waves)], { type: "audio/ogg" })
    const key = this.attached.keep(file)
    this.batch.event(event.RECORDED, (out) => out.u64(key).u64(file.size).u32(length).sized(all.subarray(8, 8 + waves)))
    this.kick()
  }

  async #listen() {
    const recording = (this.recording = {})
    const say = (state) => {
      this.batch.numbers(event.MIC, state)
      this.kick()
    }
    if (!navigator.mediaDevices?.getUserMedia) return say(NO_MIC)
    this.wake()
    try {
      recording.stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      })
      if (!this.hasWorklet) await this.context.audioWorklet.addModule("mic.js")
      this.hasWorklet = true
    } catch (error) {
      this.#hush(recording)
      if (this.recording !== recording) return
      this.recording = null
      return say(error.name === "NotAllowedError" ? FORBIDDEN : error.name === "NotFoundError" ? NO_MIC : MIC_FAILED)
    }
    // Given up while the browser was still asking.
    if (this.recording !== recording) return this.#hush(recording)
    const { engine, context } = this
    if (!engine.words.record_begin(crypto.getRandomValues(new Uint32Array(1))[0])) return say(MIC_FAILED)
    recording.isGoing = true
    recording.source = context.createMediaStreamSource(recording.stream)
    recording.node = new AudioWorkletNode(context, "mic", { numberOfOutputs: 0 })
    let samples = 0
    recording.node.port.onmessage = ({ data }) => {
      if (this.recording !== recording) return
      const sound = context.sampleRate === RATE ? data : atRate(data, context.sampleRate)
      const peak = engine.words.record_push(engine.give(new Uint8Array(sound.buffer, 0, sound.length * 4)))
      samples += sound.length
      const level = Math.max(0, Math.min(255, Math.round(((20 * Math.log10(Math.max(peak, 1e-5)) + 50) / 50) * 255)))
      this.batch.numbers(event.LEVEL, Math.round((samples * 1000) / RATE), level)
      this.kick()
    }
    recording.source.connect(recording.node)
    say(RECORDS)
  }

  #hush(recording) {
    recording?.source?.disconnect()
    recording?.node?.port.close()
    recording?.stream?.getTracks().forEach((track) => track.stop())
  }

  #tell(state) {
    const { player, key } = this
    const ms = (seconds) => (Number.isFinite(seconds) ? Math.round(seconds * 1000) : 0)
    this.batch.event(event.SOUND, (out) => out.u64(key).u32(state).u32(ms(player.currentTime)).u32(ms(player.duration)))
    this.kick()
  }
}

/// Sound of a device that has another rate, at that of the recording.
function atRate(sound, rate) {
  const out = new Float32Array(Math.floor((sound.length * RATE) / rate))
  for (let i = 0; i < out.length; i++) {
    const at = (i * rate) / RATE, from = Math.floor(at), part = at - from
    out[i] = sound[from] * (1 - part) + (sound[from + 1] ?? sound[from]) * part
  }
  return out
}
