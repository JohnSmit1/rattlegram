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
    const engine = new Engine(), page = engine.#page()
    let made
    try {
      made = await WebAssembly.instantiateStreaming(response.clone(), { page })
    } catch {
      // A server that doesn't say what kind of file it is.
      made = await WebAssembly.instantiate(await response.arrayBuffer(), { page })
    }
    engine.module = made.module
    return engine.#begin(made.instance)
  }

  /// Another one of the same, for another thread.
  static async of(module) {
    const engine = new Engine()
    return engine.#begin(await WebAssembly.instantiate(module, { page: engine.#page() }))
  }

  #page() {
    return {
      clock: () => performance.now(),
      note: (at, length) => this.failed(decoder.decode(new Uint8Array(this.words.memory.buffer, at, length).slice())),
    }
  }

  #begin(instance) {
    this.words = instance.exports
    this.words.begin()
    return this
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
