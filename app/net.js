// The connections to Telegram's data centres, by its WebSockets, which take a page of any site.

import { event } from "./wire.js"

const NAMES = ["pluto", "venus", "aurora", "vesta", "flora"]

/// `batch` gets the events, and `kick` has them taken soon.
export class Net {
  constructor(engine, batch, kick, isTest) {
    Object.assign(this, { engine, batch, kick, isTest })
    this.lines = new Map()
  }

  connect(connection) {
    this.disconnect(connection)
    const dc = connection & 0xff
    const name = NAMES[dc - 1]
    if (!name) return this.#gone(connection)
    const { engine } = this
    const random = new Uint8Array(1024)
    crypto.getRandomValues(random)
    const number = engine.words.stream_open(engine.give(random), dc, this.isTest ? 1 : 0)
    const head = engine.last()
    const socket = new WebSocket(`wss://${name}.web.telegram.org/apiws${this.isTest ? "_test" : ""}`, "binary")
    socket.binaryType = "arraybuffer"
    const line = { socket, number, head }
    this.lines.set(connection, line)
    socket.onopen = () => {
      if (this.lines.get(connection) !== line) return
      socket.send(line.head)
      this.batch.numbers(event.CONNECTED, connection)
      this.kick()
    }
    socket.onmessage = ({ data }) => {
      if (this.lines.get(connection) !== line) return
      const plain = engine.taken(engine.words.stream_receive(engine.give(new Uint8Array(data)), number))
      this.batch.event(event.RECEIVED, (out) => out.u32(connection).raw(plain))
      this.kick()
    }
    socket.onclose = () => {
      if (this.lines.get(connection) !== line) return
      this.#forget(connection, line)
      this.#gone(connection)
    }
  }

  send(connection, bytes) {
    const line = this.lines.get(connection)
    if (line?.socket.readyState !== WebSocket.OPEN) return this.#gone(connection)
    const { engine } = this
    line.socket.send(engine.taken(engine.words.stream_send(engine.give(bytes), line.number)))
  }

  disconnect(connection) {
    const line = this.lines.get(connection)
    if (!line) return
    this.#forget(connection, line)
    line.socket.close()
  }

  #forget(connection, line) {
    this.lines.delete(connection)
    this.engine.words.stream_close(line.number)
  }

  #gone(connection) {
    this.batch.numbers(event.DISCONNECTED, connection)
    this.kick()
  }
}

/// The made-up server within the page, which answers after a while, as a real one does.
export class Pretend {
  constructor(engine, batch, kick) {
    Object.assign(this, { engine, batch, kick })
    this.lines = new Map()
    this.last = 0
    this.isScanned = false
  }

  /// Makes the server. Gives its key, which the core has to know.
  async begin(pictures) {
    const files = await Promise.all(pictures.map(async (path) => new Uint8Array(await (await fetch(path)).arrayBuffer())))
    const all = new Uint8Array(files.reduce((sum, file) => sum + file.length + 4, 0))
    let at = 0
    for (const file of files) {
      new DataView(all.buffer).setUint32(at, file.length, true)
      all.set(file, at + 4)
      at += file.length + 4
    }
    const { engine } = this
    return engine.taken(engine.words.demo_begin(engine.give(all), Date.now()))
  }

  connect(connection) {
    this.disconnect(connection)
    const number = ++this.last
    this.lines.set(connection, number)
    this.engine.words.demo_connect(number)
    this.#later(30, () => {
      if (this.lines.get(connection) !== number) return
      this.batch.numbers(event.CONNECTED, connection)
    })
  }

  send(connection, bytes) {
    const number = this.lines.get(connection)
    if (!number) return
    const { engine } = this
    this.deliver(engine.taken(engine.words.demo_receive(engine.give(bytes), number, Date.now())))
  }

  deliver(outputs) {
    const view = new DataView(outputs.buffer)
    let at = 0
    while (at < outputs.length) {
      const [number, goesOn, length] = [0, 4, 8].map((by) => view.getUint32(at + by, true))
      const bytes = outputs.subarray(at + 12, at + 12 + length)
      at += 12 + length
      this.#later(45, () => {
        const connection = [...this.lines].find((line) => line[1] === number)?.[0]
        if (connection === undefined) return
        if (goesOn) this.batch.event(event.RECEIVED, (out) => out.u32(connection).raw(bytes))
        else this.batch.numbers(event.DISCONNECTED, connection)
      })
    }
  }

  /// The code on the screen counts as scanned.
  scan() {
    this.deliver(this.engine.taken(this.engine.words.demo_scan(Date.now())))
  }

  say(chat, from, text) {
    const { engine } = this
    const length = engine.give(new TextEncoder().encode(text))
    this.deliver(engine.taken(engine.words.demo_say(length, BigInt(chat), BigInt(from), Date.now())))
  }

  talk() {
    this.deliver(this.engine.taken(this.engine.words.demo_talk(Date.now())))
  }

  /// The other side of a secret chat: see `demo_secret`.
  secret(what) {
    this.deliver(this.engine.taken(this.engine.words.demo_secret(what, Date.now())))
  }

  /// The other side of a call: see `demo_phone`.
  phone(what) {
    this.deliver(this.engine.taken(this.engine.words.demo_phone(what, Date.now())))
  }

  disconnect(connection) {
    const number = this.lines.get(connection)
    if (!number) return
    this.lines.delete(connection)
    this.engine.words.demo_disconnect(number)
  }

  #later(ms, work) {
    setTimeout(() => {
      work()
      this.kick()
    }, ms)
  }
}
