// The core, compiled for the browser: web/engine.

const decoder = new TextDecoder()

/// The same answer, which says how much of it is here.
function watched(response, progress) {
  let here = 0
  const count = new TransformStream({
    transform(part, out) {
      progress((here += part.length))
      out.enqueue(part)
    },
  })
  return new Response(response.body.pipeThrough(count), { headers: { "content-type": "application/wasm" } })
}

export class Engine {
  /// `progress` is told how many bytes have come.
  static async load(response, progress) {
    if (progress && response.body) response = watched(response, progress)
    const engine = new Engine()
    const page = {
      clock: () => performance.now(),
      note: (at, length) => engine.failed(decoder.decode(new Uint8Array(engine.words.memory.buffer, at, length).slice())),
    }
    let made
    try {
      made = await WebAssembly.instantiateStreaming(response.clone(), { page })
    } catch {
      // A server that doesn't say what kind of file it is.
      made = await WebAssembly.instantiate(await response.arrayBuffer(), { page })
    }
    engine.words = made.instance.exports
    engine.words.begin()
    return engine
  }

  /// What the core has said before it ended for good.
  failed(text) {
    console.error(text)
    this.onfailed?.(text)
  }

  give(bytes) {
    const at = this.words.room(bytes.length)
    new Uint8Array(this.words.memory.buffer, at, bytes.length).set(bytes)
    return bytes.length
  }

  /// A copy of the last answer, which nothing overwrites.
  taken(at) {
    return new Uint8Array(this.words.memory.buffer, at, this.words.answer_length()).slice()
  }

  /// The answer of what gave something else.
  last() {
    return this.taken(this.words.answer_at())
  }

  step(batch) {
    // Without the length, which stands before both.
    return this.taken(this.words.step(this.give(batch))).subarray(4)
  }
}
