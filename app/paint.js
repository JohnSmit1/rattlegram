// Drawing a frame of the core's on a usual canvas, where gl.js can't be: core/src/ui/frame.rs says what the shapes are. All of
// them are drawn each time.

import { css } from "./text.js"

const TURN = Math.PI * 2

/// Pictures of five by five pixels that the snow and the shards are made of, row by row, as host/src/signs.rs has them.
const SMALL = [0, 0, 4, 0, 0], PAIR = [0, 4, 4, 0, 0], BLOCK = [0, 12, 12, 0, 0]
const SIGNS = {
  ".'`": SMALL,
  ',:;"': [0, 0, 4, 4, 0],
  "i!1xo": BLOCK,
  "+": [0, 4, 14, 4, 0],
  "*": [0, 10, 4, 10, 0],
  "#@%&80O": [0, 14, 14, 14, 0],
  "|": [4, 4, 4, 4, 0],
  "/": [2, 2, 4, 8, 8],
  "\\": [8, 8, 4, 2, 2],
  "(": [4, 8, 8, 8, 4],
  ")": [4, 2, 2, 2, 4],
  "-~_": [0, 0, 14, 0, 0],
  "=": [0, 14, 0, 14, 0],
}
const RAMP = ".,:;i1tfLCG08@"
const LIGHTS = [72, 112, 150, 188, 222, 255]

/// The runs of pixels of each sign as column, row and length.
export const RUNS = new Array(256).fill(null)
/// How much of a whole cell shows, for a world where each cell is one pixel.
export const COVERS = new Uint8Array(256)
for (let sign = 33; sign < 256; sign++) {
  const letter = String.fromCharCode(sign)
  let rows = Object.entries(SIGNS).find(([signs]) => sign < 127 && signs.includes(letter))?.[1]
  if (!rows && (sign <= 126 || sign === 0xa8 || sign === 0xb8 || sign >= 0xc0)) {
    const kind = Math.imul(sign, 0x9e3779b1) >>> 29
    rows = kind <= 2 ? SMALL : kind === 3 ? PAIR : BLOCK
  }
  if (rows) {
    const runs = []
    rows.forEach((bits, row) => {
      for (let column = 0; column < 5; column++) {
        if (!(bits >> (4 - column) & 1)) continue
        let length = 1
        while (column + length < 5 && bits >> (4 - column - length) & 1) length += 1
        runs.push(column, row, length)
        column += length
      }
    })
    RUNS[sign] = runs
  }
  if (sign <= 126) {
    const at = RAMP.indexOf(letter)
    COVERS[sign] = LIGHTS[at < 0 ? 5 : Math.floor((at * 6) / RAMP.length)]
  }
}

const newCanvas = (width, height) => {
  if (globalThis.OffscreenCanvas) return new OffscreenCanvas(width, height)
  const canvas = document.createElement("canvas")
  canvas.width = width
  canvas.height = height
  return canvas
}

export const part = (color, cover) => (((color >>> 24) * cover / 255) << 24 | color & 0xffffff) >>> 0

export class Painter {
  constructor(canvas, texts, pictures) {
    this.canvas = canvas
    this.context = canvas.getContext("2d", { alpha: false, desynchronized: true })
    this.texts = texts
    this.pictures = pictures
    this.shadows = new Map()
    this.blocks = new Map()
    this.turn = 0
  }

  /// Draws a frame. `ground` takes the place of its first list of loose signs, if there is one.
  draw(frame, ground, origin = [0, 0]) {
    const c = this.context
    const { texts, pictures } = this
    this.turn += 1
    c.setTransform(1, 0, 0, 1, ...origin)
    c.globalAlpha = 1
    c.textBaseline = "alphabetic"
    let alpha = 1
    const fades = [], kept = []
    /// How far what is drawn goes to the side: see `SHIFT`.
    const moved = [origin]
    let clips = 0
    let i = 0
    const n = frame.length
    while (i < n) {
      const kind = frame[i]
      const a = i + 1
      const x = frame[a] | 0, y = frame[a + 1] | 0, w = frame[a + 2] | 0, h = frame[a + 3] | 0
      switch (kind) {
        case 1: {
          c.fillStyle = css(frame[a + 5])
          this.#fill(x, y, w, h, frame[a + 4])
          i += 7
          break
        }
        case 2:
          texts.draw(c, frame[a + 2], x, y, frame[a + 3], frame[a + 4])
          i += 6
          break
        case 3:
          this.#picture(pictures.of(frame[a + 5]), x, y, w, h, frame[a + 4])
          i += 7
          break
        case 4:
          c.save()
          c.beginPath()
          c.rect(x, y, w, h)
          c.clip()
          clips += 1
          i += 5
          break
        case 5:
          if (clips > 0) {
            c.restore()
            clips -= 1
          }
          c.globalAlpha = alpha
          i += 1
          break
        case 6: {
          const shade = c.createLinearGradient(0, y, 0, y + h)
          shade.addColorStop(0, css(frame[a + 5]))
          shade.addColorStop(1, css(frame[a + 6]))
          c.fillStyle = shade
          this.#fill(x, y, w, h, frame[a + 4])
          i += 8
          break
        }
        case 7:
          this.#shadow(x, y, w, h, frame[a + 4], frame[a + 5], frame[a + 6])
          i += 8
          break
        case 8:
          fades.push(alpha)
          alpha *= frame[a] / 255
          c.globalAlpha = alpha
          i += 2
          break
        case 9:
          alpha = fades.pop() ?? 1
          c.globalAlpha = alpha
          i += 1
          break
        case 10: {
          if (frame[a + 4] === frame[a + 5]) {
            c.fillStyle = css(frame[a + 4])
          } else {
            const shade = c.createLinearGradient(0, y, 0, y + h)
            shade.addColorStop(0, css(frame[a + 4]))
            shade.addColorStop(1, css(frame[a + 5]))
            c.fillStyle = shade
          }
          c.fillRect(x, y, w, h)
          i += 7
          break
        }
        case 11:
          c.fillStyle = css(frame[a + 5])
          this.#outside(x, y, w, frame[a + 4])
          c.fill("evenodd")
          i += 7
          break
        case 12:
          this.#zoomed(frame, a)
          i += 15
          break
        case 13: {
          const shape = pictures.tinted(frame[a + 4], frame[a + 5], w, h)
          if (shape) c.drawImage(shape, x, y, w, h)
          i += 7
          break
        }
        case 14: {
          const count = frame[a + 6]
          this.#cells(frame, a + 7, count, x, y, frame[a + 4], frame[a + 5], alpha)
          i += 8 + count * 2
          break
        }
        case 15: {
          const count = frame[a + 6]
          if (ground) {
            if (ground[0] === 15) this.#grains(ground, 8, ground[7], ground[1] | 0, ground[2] | 0, ground[5], ground[6])
            ground = null
          } else {
            this.#grains(frame, a + 7, count, x, y, frame[a + 4], frame[a + 5])
          }
          i += 8 + count * 2
          break
        }
        case 16:
          this.#mosaic(x, y, w, h, frame, a)
          i += 11
          break
        case 17:
          i += 1
          break
        case 18:
          kept.push(this.#keep(x, y, w, h, moved))
          i += 5
          break
        case 19: {
          const at = kept.findIndex((one) => one && one.x === x && one.y === y)
          if (at >= 0) {
            c.save()
            this.#outside(x, y, w, frame[a + 4])
            c.clip("evenodd")
            c.globalAlpha = 1
            c.drawImage(kept[at].canvas, 0, 0, w, h, x, y, w, h)
            c.restore()
            this.spare = kept[at].canvas
            kept[at] = null
          }
          i += 6
          break
        }
        case 20: {
          const line = frame[a + 4] / 16
          const from = (frame[a + 5] / 65536 - 0.25) * TURN, sweep = (frame[a + 6] / 65536) * TURN
          c.strokeStyle = css(frame[a + 7])
          c.lineWidth = line
          c.lineCap = "round"
          c.beginPath()
          c.arc(x + w / 2, y + h / 2, Math.max(0, Math.min(w, h) / 2 - line / 2), from, from + sweep)
          c.stroke()
          i += 9
          break
        }
        case 21: {
          c.fillStyle = css(frame[a + 8])
          c.beginPath()
          for (let k = 0; k < 4; k++) c.lineTo((frame[a + k * 2] | 0) / 16, (frame[a + k * 2 + 1] | 0) / 16)
          c.closePath()
          c.fill()
          i += 10
          break
        }
        case 22: {
          const count = frame[a + 2]
          c.strokeStyle = css(frame[a + 1])
          c.lineWidth = frame[a] / 16
          c.lineCap = c.lineJoin = "round"
          c.beginPath()
          for (let k = 0; k < count; k++) {
            const px = (frame[a + 3 + k * 2] | 0) / 16, py = (frame[a + 4 + k * 2] | 0) / 16
            c.lineTo(px, py)
            // A line of one point is a dot, which needs somewhere to go.
            if (count === 1) c.lineTo(px + 0.01, py)
          }
          c.stroke()
          i += 4 + count * 2
          break
        }
        case 24:
          c.save()
          c.translate(x, y)
          moved.push([x, y])
          clips += 1
          i += 3
          break
        case 25:
          if (clips > 0) {
            c.restore()
            clips -= 1
            moved.pop()
          }
          c.globalAlpha = alpha
          i += 1
          break
        case 23:
          this.#haze(x, y, w, h, frame, a, alpha)
          i += 20
          break
        default:
          console.error("a frame has the unknown shape", kind)
          i = n
      }
    }
    while (clips-- > 0) c.restore()
    if (this.turn % 600 === 0) this.#forget()
  }

  /// What hasn't been drawn for a while isn't kept.
  #forget() {
    for (const kept of [this.shadows, this.blocks]) {
      for (const [key, one] of kept) if (one.used < this.turn - 600) kept.delete(key)
    }
  }

  #corners(radii, w, h) {
    const most = Math.max(0, Math.min(w >> 1, h >> 1))
    return [0, 8, 16, 24].map((by) => Math.min(radii >>> by & 255, most))
  }

  #fill(x, y, w, h, radii) {
    const c = this.context
    if (!radii) {
      c.fillRect(x, y, w, h)
      return
    }
    const corners = this.#corners(radii, w, h)
    // A circle whose size is odd has half a pixel more, or it would look like a square with its corners cut off.
    const least = Math.min(w, h)
    c.beginPath()
    c.roundRect(x, y, w, h, corners.map((one) => (one * 2 + 1 === least ? one + 0.5 : one)))
    c.fill()
  }

  /// What a round corner leaves of a square.
  #outside(x, y, side, turn) {
    const c = this.context
    const cx = turn === 1 || turn === 2 ? x : x + side, cy = turn >= 2 ? y : y + side
    c.beginPath()
    c.rect(x, y, side, side)
    c.moveTo(cx, cy)
    c.arc(cx, cy, side, Math.PI + (turn * Math.PI) / 2, Math.PI * 1.5 + (turn * Math.PI) / 2)
    c.closePath()
  }

  #keep(x, y, w, h, moved) {
    if (w <= 0 || h <= 0) return null
    let canvas = this.spare
    this.spare = null
    if (!canvas || canvas.width < w || canvas.height < h) canvas = newCanvas(w, h)
    const to = canvas.getContext("2d")
    to.globalCompositeOperation = "copy"
    const [dx, dy] = moved.reduce((sum, one) => [sum[0] + one[0], sum[1] + one[1]], [0, 0])
    to.drawImage(this.canvas, x + dx, y + dy, w, h, 0, 0, w, h)
    return { x, y, canvas }
  }

  /// The middle of a picture with the shape of that size.
  #cover(picture, x, y, w, h) {
    const { source, sw, sh } = picture
    if (!sw || !sh) return
    let pw = sw, ph = sh
    if (sw * h > sh * w) pw = (sh * w) / h
    else ph = (sw * h) / w
    this.context.drawImage(source, (sw - pw) / 2, (sh - ph) / 2, pw, ph, x, y, w, h)
  }

  #picture(picture, x, y, w, h, radii) {
    if (!picture || w <= 0 || h <= 0) return
    if (!radii) return this.#cover(picture, x, y, w, h)
    const c = this.context
    c.save()
    c.beginPath()
    c.roundRect(x, y, w, h, this.#corners(radii, w, h))
    c.clip()
    this.#cover(picture, x, y, w, h)
    c.restore()
  }

  #zoomed(frame, a) {
    const c = this.context
    const picture = this.pictures.of(frame[a + 5])
    const [x, y, w, h] = [frame[a] | 0, frame[a + 1] | 0, frame[a + 2] | 0, frame[a + 3] | 0]
    if (!picture || !picture.sw) return
    const cx = (frame[a + 8] | 0) / 16, cy = (frame[a + 9] | 0) / 16
    const pw = (frame[a + 10] | 0) / 16, ph = (frame[a + 11] | 0) / 16
    c.save()
    c.beginPath()
    if (frame[a + 4]) c.roundRect(x, y, w, h, this.#corners(frame[a + 4], w, h))
    else c.rect(x, y, w, h)
    c.clip()
    c.imageSmoothingQuality = "high"
    c.translate(cx, cy)
    c.rotate(((frame[a + 12] | 0) / 36000) * TURN)
    if (frame[a + 13] & 2) c.scale(-1, 1)
    this.#cover(picture, -pw / 2, -ph / 2, pw, ph)
    c.restore()
  }

  /// What a rectangle throws around itself, made once for each radius and stretched.
  #shadow(x, y, w, h, radius, blur, color) {
    const c = this.context
    const key = `${radius} ${blur} ${color}`
    let made = this.shadows.get(key)
    const edge = radius + blur
    if (!made) {
      const side = edge * 2 + 1
      const canvas = newCanvas(side, side)
      const to = canvas.getContext("2d")
      const image = to.createImageData(side, side)
      const strength = color >>> 24
      for (let py = 0; py < side; py++) {
        for (let px = 0; px < side; px++) {
          const dx = Math.max(edge - (px + 0.5), px + 0.5 - (side - edge)), dy = Math.max(edge - (py + 0.5), py + 0.5 - (side - edge))
          const distance = (dx > 0 && dy > 0 ? Math.hypot(dx, dy) : Math.max(dx, dy)) - radius
          const left = Math.max(0, 1 - Math.max(distance, 0) / Math.max(blur, 1))
          const at = (py * side + px) * 4
          image.data[at] = color >>> 16 & 255
          image.data[at + 1] = color >>> 8 & 255
          image.data[at + 2] = color & 255
          image.data[at + 3] = left * left * strength
        }
      }
      to.putImageData(image, 0, 0)
      made = { canvas, side }
      this.shadows.set(key, made)
    }
    made.used = this.turn
    const { canvas, side } = made
    const xs = [x - blur, x + radius, x + w - radius], ws = [edge, w - radius * 2, edge], us = [0, edge, side - edge], uw = [edge, 1, edge]
    const ys = [y - blur, y + radius, y + h - radius], hs = [edge, h - radius * 2, edge]
    for (let row = 0; row < 3; row++) {
      for (let column = 0; column < 3; column++) {
        if (ws[column] <= 0 || hs[row] <= 0 || !uw[row] || !uw[column]) continue
        c.drawImage(canvas, us[column], us[row], uw[column], uw[row], xs[column], ys[row], ws[column], hs[row])
      }
    }
  }

  /// Signs in a grid, each a whole cell.
  #cells(frame, from, count, x, y, cw, ch, alpha) {
    const c = this.context
    const last = new Map()
    // A later one takes the place of an earlier one.
    for (let k = 0; k < count; k++) last.set(frame[from + k * 2] & 0xffffff, from + k * 2)
    for (const at of last.values()) {
      const place = frame[at], cover = COVERS[place >>> 24]
      if (!cover) continue
      c.fillStyle = css(part(frame[at + 1] | 0xff000000, cover))
      c.fillRect(x + (place & 0xfff) * cw, y + (place >>> 12 & 0xfff) * ch, cw, ch)
    }
    c.globalAlpha = alpha
  }

  /// Loose signs, each a few pixels of its own.
  #grains(frame, from, count, x, y, cw, ch) {
    const c = this.context
    const step = Math.max(1, Math.trunc(Math.min(cw, ch) / 5))
    const left = x + Math.trunc((cw - step * 5) / 2), top = y + Math.trunc((ch - step * 5) / 2)
    let color = -1
    for (let k = 0; k < count; k++) {
      const place = frame[from + k * 2], own = frame[from + k * 2 + 1]
      const runs = RUNS[place >>> 24]
      if (!runs) continue
      if (own !== color) c.fillStyle = css((color = own))
      const px = left + (place & 0xfff), py = top + (place >>> 12 & 0xfff)
      for (let r = 0; r < runs.length; r += 3) c.fillRect(px + runs[r] * step, py + runs[r + 1] * step, runs[r + 2] * step, step)
    }
  }

  /// A picture in large pixels of a side.
  #blocky(picture, w, h, side) {
    const key = `${picture.key} ${w} ${h} ${side}`
    let made = this.blocks.get(key)
    if (!made) {
      const columns = Math.max(1, Math.ceil(w / side)), rows = Math.max(1, Math.ceil(h / side))
      const canvas = newCanvas(columns, rows)
      const to = canvas.getContext("2d")
      const { source, sw, sh } = picture
      let pw = sw, ph = sh
      if (sw * h > sh * w) pw = (sh * w) / h
      else ph = (sw * h) / w
      to.imageSmoothingQuality = "high"
      // The last cells reach beyond the picture, as those of the picture itself do.
      to.drawImage(source, (sw - pw) / 2, (sh - ph) / 2, pw, ph, 0, 0, w / side, h / side)
      made = { canvas }
      this.blocks.set(key, made)
    }
    made.used = this.turn
    return made.canvas
  }

  /// A picture in large pixels, and how the real one comes out of them: see host/src/mosaic.rs.
  #mosaic(x, y, w, h, frame, a) {
    const rough = this.pictures.of(frame[a + 5]), real = this.pictures.of(frame[a + 6])
    const from = real ?? rough
    if (!from || !from.sw || w <= 0 || h <= 0) return
    const c = this.context
    const side = Math.max(1, frame[a + 8] | 0), passed = frame[a + 7] / 65536
    c.save()
    c.beginPath()
    if (frame[a + 4]) c.roundRect(x, y, w, h, this.#corners(frame[a + 4], w, h))
    else c.rect(x, y, w, h)
    c.clip()
    const columns = Math.ceil(w / side), rows = Math.ceil(h / side)
    const layer = (step) => {
      if (step >= 3) return this.#cover(real, x, y, w, h)
      const small = side / (1 << step)
      const canvas = this.#blocky(from, w, h, small)
      c.imageSmoothingEnabled = false
      c.drawImage(canvas, x, y, canvas.width * small, canvas.height * small)
      c.imageSmoothingEnabled = true
    }
    if (!real || passed <= 0) {
      layer(0)
      c.restore()
      return
    }
    const steps = [[], [], [], []]
    for (let row = 0; row < rows; row++) {
      let begun = 0, last = -1
      for (let column = 0; column <= columns; column++) {
        let step = -1
        if (column < columns) {
          const along = (column / columns + row / rows) * 0.5
          const gone = passed * 1.62 - along - chance(column, row) * 0.26
          step = gone <= 0 ? 0 : Math.min(3, 1 + Math.trunc(gone / 0.12))
        }
        if (step !== last) {
          if (last >= 0) steps[last].push(begun, row, column - begun)
          begun = column
          last = step
        }
      }
    }
    steps.forEach((runs, step) => {
      if (!runs.length) return
      c.save()
      c.beginPath()
      for (let k = 0; k < runs.length; k += 3) c.rect(x + runs[k] * side, y + runs[k + 1] * side, runs[k + 2] * side, side)
      c.clip()
      layer(step)
      c.restore()
    })
    c.restore()
  }

  /// Powder over what is hidden: see host/src/haze.rs, whose numbers these are.
  #haze(x, y, w, h, frame, a, alpha) {
    const c = this.context
    const picture = this.pictures.of(frame[a + 5])
    const fill = frame[a + 8], ink = frame[a + 9], tick = frame[a + 10]
    const step = Math.max(1, frame[a + 11] | 0), count = Math.min(12, frame[a + 12])
    const wind = [frame[a + 13] | 0, frame[a + 14] | 0, frame[a + 15] | 0], hole = [frame[a + 16] | 0, frame[a + 17] | 0, frame[a + 18] | 0]
    c.save()
    c.beginPath()
    if (frame[a + 4]) c.roundRect(x, y, w, h, this.#corners(frame[a + 4], w, h))
    else c.rect(x, y, w, h)
    if (hole[2] > 0) c.arc(x + hole[0], y + hole[1], hole[2], 0, TURN, true)
    c.clip("evenodd")
    if (picture?.sw) {
      c.imageSmoothingQuality = "high"
      c.drawImage(this.#blurred(picture, w, h), x, y, w, h)
    } else {
      c.fillStyle = css(fill)
      c.fillRect(x, y, w, h)
    }
    c.restore()
    c.save()
    c.beginPath()
    c.rect(x, y, w, h)
    c.clip()
    const unit = step / 2, cell = step * 5
    // The same strengths go together, which is far quicker than each for itself.
    const levels = Array.from({ length: 12 }, () => [])
    for (let row = -1; row <= h / cell + 1; row++) {
      for (let column = -1; column <= w / cell + 1; column++) {
        for (let one = 0; one < count; one++) grain(column, row, one, { tick, unit, step, cell, wind, hole }, levels)
      }
    }
    levels.forEach((all, level) => {
      if (!all.length) return
      c.fillStyle = css(part(ink, ((level + 0.5) / 12) * 245))
      c.globalAlpha = alpha
      c.beginPath()
      for (let k = 0; k < all.length; k += 3) c.rect(x + all[k], y + all[k + 1], all[k + 2], all[k + 2])
      c.fill()
    })
    c.restore()
  }

  #blurred(picture, w, h) {
    const key = `${picture.key} haze`
    let made = this.blocks.get(key)
    if (!made) {
      const times = Math.min(1, 22 / Math.max(w, h))
      const small = (side) => Math.max(2, Math.round(side * times))
      const tiny = newCanvas(small(w), small(h))
      const to = tiny.getContext("2d")
      to.imageSmoothingQuality = "high"
      to.filter = "brightness(0.8)"
      to.drawImage(picture.source, 0, 0, tiny.width, tiny.height)
      // Made larger in two steps, so that no edges of the few colours are seen.
      const canvas = newCanvas(tiny.width * 6, tiny.height * 6)
      const wide = canvas.getContext("2d")
      wide.imageSmoothingQuality = "high"
      wide.drawImage(tiny, 0, 0, canvas.width, canvas.height)
      made = { canvas }
      this.blocks.set(key, made)
    }
    made.used = this.turn
    return made.canvas
  }
}

/// The same number from 0 to 1 for the same cell.
export function chance(column, row) {
  let mixed = Math.imul(column, 0x9e3779b1) ^ Math.imul(row, 0x85ebca77)
  mixed = Math.imul(mixed ^ mixed >>> 15, 0x2c1b3c6d)
  return ((mixed ^ mixed >>> 12) >>> 8) / 16777216
}

function mixed(a, b) {
  const other = Math.imul(b, 0x85ebca77)
  let mixed = Math.imul(a, 0x9e3779b1) ^ (other << 13 | other >>> 19)
  mixed = Math.imul(mixed ^ mixed >>> 15, 0x2c1b3c6d)
  mixed = Math.imul(mixed ^ mixed >>> 12, 0x297a2d39)
  return (mixed ^ mixed >>> 15) >>> 0
}

const tenth = (number, at) => (number >>> at & 1023) / 1024

/// Where a grain is now, how large, and how much of it shows. It comes up and goes out again, each time elsewhere.
export function grain(column, row, one, { tick, unit, step, cell, wind, hole }, levels) {
  const number = mixed(mixed(column, row), one)
  const lives = 850 + (number & 1023), time = tick + (number >>> 10 & 4095)
  const turn = Math.floor(time / lives), age = (time % lives) / lives
  const own = mixed(number, turn)
  let x = (column + tenth(own, 0)) * cell, y = (row + tenth(own, 10)) * cell
  const angle = tenth(own, 20) * TURN, gone = age * 13 * unit
  x += Math.cos(angle) * gone
  y += Math.sin(angle) * gone * 0.6 - gone * 0.3
  const wave = Math.max(0, Math.sin((x + y * 0.6) / (88 * unit) - (tick / 640) % TURN))
  const other = mixed(own, 7)
  let much = 4 * age * (1 - age) * (0.42 + 0.58 * wave) * (0.5 + 0.5 * tenth(other, 0))
  if (wind[2] > 0) {
    const dx = x - wind[0], dy = y - wind[1], far = Math.max(1, Math.hypot(dx, dy)), near = 1 - far / (58 * unit)
    if (near > 0) {
      const force = wind[2] / 255, by = (near * near * 58 * unit * 0.62 * force) / far
      x += dx * by
      y += dy * by
      much *= 1 + 0.7 * near * force
    }
  }
  if (hole[2] > 0) {
    const dx = x - hole[0], dy = y - hole[1], far = Math.max(1, Math.hypot(dx, dy)), behind = (hole[2] - far) / (64 * unit)
    if (behind >= 1) return
    if (behind > 0) {
      const by = (behind * 64 * unit * 0.8) / far
      x += dx * by
      y += dy * by
      much *= (1 - behind) * 1.3
    } else {
      much *= 1 + 0.9 * Math.max(0, 1 + behind * 2)
    }
  }
  much = Math.min(much, 1)
  if (much < 0.025) return
  const side = tenth(other, 10) > 0.92 ? step * 2 : step
  levels[Math.min(11, Math.floor(much * 12))].push(Math.floor(x / step) * step, Math.floor(y / step) * step, side)
}
