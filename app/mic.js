// Runs beside the page and passes on what the microphone hears.

registerProcessor("mic", class extends AudioWorkletProcessor {
  constructor() {
    super()
    this.held = new Float32Array(2400)
    this.count = 0
  }

  process([[sound]]) {
    if (!sound) return true
    for (const value of sound) {
      this.held[this.count++] = value
      if (this.count === this.held.length) {
        this.port.postMessage(this.held, [this.held.buffer])
        this.held = new Float32Array(2400)
        this.count = 0
      }
    }
    return true
  }
})
