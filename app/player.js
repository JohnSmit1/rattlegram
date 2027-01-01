// Draws the frames of moving stickers and emoji, opens photos and makes what lies behind the messages in a thread of its own,
// so that a finger never waits for them.
// It has an engine of its own too, of which it uses this part alone. pictures.js asks, a frame at a time for each.

import { Engine } from "./engine.js"
import { photoOf } from "./photo.js"

let engine = null
const waiting = []

const orders = {
  open({ id, bytes }) {
    const drawing = engine.words.drawing_open(engine.give(bytes))
    if (!drawing) return postMessage({ id, isBad: true })
    const [frames, rate] = new Float32Array(engine.last().buffer.slice(0, 8))
    postMessage({ id, drawing, frames, rate })
  },
  draw({ id, drawing, frame, w, h }) {
    const pixels = engine.taken(engine.words.drawing_draw(drawing, frame, w, h))
    postMessage({ id, drawing, frame, pixels }, [pixels.buffer])
  },
  close({ drawing }) {
    engine.words.drawing_close(drawing)
  },
  /// What lies behind the messages.
  wall({ asked, body }) {
    const pixels = engine.taken(engine.words.wall_make(engine.give(body)))
    postMessage({ asked, photo: pixels }, [pixels.buffer])
  },
}

onmessage = async ({ data }) => {
  if (data.order === "photo") {
    const photo = await photoOf(data.blob, data.width, data.height)
    return postMessage({ asked: data.asked, photo }, photo ? [photo] : [])
  }
  if (data.module) {
    engine = await Engine.of(data.module)
    for (const one of waiting.splice(0)) orders[one.order](one)
  } else if (engine) {
    orders[data.order](data)
  } else {
    waiting.push(data)
  }
}
