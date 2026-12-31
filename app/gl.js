// Drawing a frame of the core's with the graphics processor. Each shape is a rectangle that says what is within it, and all go
// there at once: a whole screen is a few dozen calls, whatever there is on it. Letters are drawn by the browser once, line by
// line, and kept in a large picture that all lines share. paint.js does the same with a usual canvas, for browsers that have
// nothing better, and web/compare.mjs holds the two to each other.

import { COVERS, RUNS, chance, grain, part } from "./paint.js"

const TURN = Math.PI * 2

/// What a rectangle is filled with.
const FILL = 0, IMAGE = 1, MASK = 2, SHADOW = 3, ARC = 4, CORNER = 5, CORNER_IMAGE = 6, LINE = 7, FACET = 8, BLOCKS = 9, BLUR = 10, HOLED = 11, TINT = 12

/// Numbers of one rectangle: where it is seen, its shape, its corners, the way from its pixels to the picture's, more of that and
/// two numbers of its own, two colours, and what it is.
const SIZE = 24
const MOST = 4096
/// So many pictures can be drawn from at once. One more is for what is brought there meanwhile.
const UNITS = 8
/// A letter that may have a colour of its own, as a sign of an emoji font has.
const MAY_BE_COLORED = /[\u203c\u2049\u2122\u2139\u2190-\u21ff\u2300-\u27bf\u2900-\u297f\u2b00-\u2bff\u3030\u303d\u3297\u3299\ud800-\udfff]/
/// How many numbers each shape of a frame has. Those that have lists are 0, and `lengthOf` counts them.
const SIZES = [0, 7, 6, 7, 5, 1, 8, 8, 2, 1, 7, 7, 15, 7, 0, 0, 11, 1, 5, 6, 9, 10, 0, 20, 3, 1]
/// How many numbers the shape has that begins there, or 0 if it is none that is known.
export function lengthOf(frame, i) {
  const kind = frame[i]
  return kind === 14 || kind === 15 ? 8 + frame[i + 7] * 2 : kind === 22 ? 4 + frame[i + 3] * 2 : (SIZES[kind] ?? 0)
}
const all = (say) => Array.from({ length: UNITS }, (_, i) => say(i)).join(" ")

const VERTEX = `#version 300 es
layout(location=0) in vec4 a_area; layout(location=1) in vec4 a_shape; layout(location=2) in vec4 a_radii; layout(location=3) in vec4 a_way;
layout(location=4) in vec4 a_more; layout(location=5) in vec4 a_top; layout(location=6) in vec4 a_bottom; layout(location=7) in vec2 a_kind;
uniform vec2 u_size;
out vec2 v_at; flat out vec4 v_shape; flat out vec4 v_radii; flat out vec4 v_way; flat out vec4 v_more; flat out vec4 v_top; flat out vec4 v_bottom; flat out int v_kind; flat out int v_unit;
void main() {
  vec2 corner = vec2(gl_VertexID & 1, gl_VertexID >> 1);
  v_at = mix(a_area.xy, a_area.zw, corner);
  gl_Position = vec4(v_at / u_size * vec2(2.0, -2.0) + vec2(-1.0, 1.0), 0.0, 1.0);
  v_shape = a_shape; v_radii = a_radii; v_way = a_way; v_more = a_more; v_top = a_top; v_bottom = a_bottom; v_kind = int(a_kind.x); v_unit = int(a_kind.y);
}`

const FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D u_pictures[${UNITS}];
in vec2 v_at; flat in vec4 v_shape; flat in vec4 v_radii; flat in vec4 v_way; flat in vec4 v_more; flat in vec4 v_top; flat in vec4 v_bottom; flat in int v_kind; flat in int v_unit;
out vec4 color;

vec4 look(vec2 at) {
  switch (v_unit) { ${all((i) => `case ${i}: return texture(u_pictures[${i}], at);`)} }
  return vec4(0.0);
}
vec4 look(vec2 at, float level) {
  switch (v_unit) { ${all((i) => `case ${i}: return textureLod(u_pictures[${i}], at, level);`)} }
  return vec4(0.0);
}
vec2 sizeOf(int level) {
  switch (v_unit) { ${all((i) => `case ${i}: return vec2(textureSize(u_pictures[${i}], level));`)} }
  return vec2(1.0);
}

// How far a place is outside of a rectangle with round corners.
float beyond(vec2 at) {
  vec2 middle = v_shape.zw * 0.5, from = at - v_shape.xy - middle;
  float turn = from.x < 0.0 ? (from.y < 0.0 ? v_radii.x : v_radii.w) : (from.y < 0.0 ? v_radii.y : v_radii.z);
  vec2 out_ = abs(from) - middle + turn;
  return length(max(out_, 0.0)) + min(max(out_.x, out_.y), 0.0) - turn;
}
float covers(float far) { return clamp(0.5 - far, 0.0, 1.0); }
vec4 paint(vec4 ink, float much) { return vec4(ink.rgb, 1.0) * ink.a * much; }
vec2 within(vec2 at) { vec2 from = at - v_shape.xy; return vec2(dot(v_way.xy, from), dot(v_way.zw, from)) + v_more.xy; }
float side(vec2 at, vec2 a, vec2 b) { vec2 along = b - a; float long_ = length(along); return long_ < 0.001 ? 1.0 : clamp((along.x * (at.y - a.y) - along.y * (at.x - a.x)) / long_ + 0.5, 0.0, 1.0); }

void main() {
  if (v_kind == ${FILL}) {
    vec4 ink = mix(v_top, v_bottom, clamp((v_at.y - v_shape.y) / max(v_shape.w, 1.0), 0.0, 1.0));
    color = paint(ink, covers(beyond(v_at)));
  } else if (v_kind == ${MASK}) {
    color = paint(v_top, look(within(v_at)).r);
  } else if (v_kind == ${IMAGE}) {
    vec2 at = within(v_at);
    float much = covers(beyond(v_at)) * v_top.a;
    // Beyond the part of the picture that is shown there is nothing.
    if (v_more.z > 0.0) { vec2 edge = step(abs(at - 0.5), v_more.zw * 0.5); much *= edge.x * edge.y; }
    color = look(at) * much;
  } else if (v_kind == ${TINT}) {
    color = paint(v_top, look(within(v_at)).a);
  } else if (v_kind == ${SHADOW}) {
    float left = max(0.0, 1.0 - max(beyond(v_at), 0.0) / max(v_more.z, 1.0));
    color = paint(v_top, left * left);
  } else if (v_kind == ${ARC}) {
    float thick = v_more.z * 0.5, far = min(v_shape.z, v_shape.w) * 0.5 - thick;
    vec2 from = v_at - v_shape.xy - v_shape.zw * 0.5;
    float turn = mod(atan(from.y, from.x) - v_way.x, ${TURN.toFixed(8)});
    float near = abs(length(from) - far);
    if (turn > v_way.y) near = min(length(from - far * vec2(cos(v_way.x), sin(v_way.x))), length(from - far * vec2(cos(v_way.x + v_way.y), sin(v_way.x + v_way.y))));
    color = paint(v_top, covers(near - thick));
  } else if (v_kind == ${CORNER} || v_kind == ${CORNER_IMAGE}) {
    float much = clamp(length(v_at - v_radii.xy) - v_shape.z + 0.5, 0.0, 1.0);
    color = v_kind == ${CORNER} ? paint(v_top, much) : look(within(v_at)) * much;
  } else if (v_kind == ${LINE}) {
    vec2 along = v_way.zw - v_way.xy, from = v_at - v_way.xy;
    float at = clamp(dot(from, along) / max(dot(along, along), 0.0001), 0.0, 1.0);
    color = paint(v_top, covers(length(from - along * at) - v_more.z));
  } else if (v_kind == ${FACET}) {
    float much = min(min(side(v_at, v_way.xy, v_way.zw), side(v_at, v_way.zw, v_radii.xy)), min(side(v_at, v_radii.xy, v_radii.zw), side(v_at, v_radii.zw, v_way.xy)));
    color = paint(v_top, much);
  } else if (v_kind == ${BLOCKS}) {
    vec2 from = v_shape.xy + floor((v_at - v_shape.xy) / v_more.z) * v_more.z;
    vec4 sum = vec4(0.0);
    for (int i = 0; i < 16; i++) sum += look(clamp(within(from + (vec2(i & 3, i >> 2) + 0.5) * 0.25 * v_more.z), 0.0, 1.0), v_more.w);
    color = sum / 16.0 * covers(beyond(v_at)) * v_top.a;
  } else {
    // What is hidden: the picture as a few soft colours, or one colour, with a round hole that grows.
    float much = covers(beyond(v_at));
    if (v_more.z > 0.0) much *= clamp(length(v_at - v_way.yz) - v_more.z + 0.5, 0.0, 1.0);
    if (v_kind == ${HOLED}) { color = paint(v_top, much); return; }
    vec2 from = v_at - v_shape.xy, at = vec2(v_way.x * from.x, v_way.w * from.y) + v_more.xy;
    // Four places around, or the squares of the few colours would be seen.
    vec2 near = 0.7 / sizeOf(int(v_more.w));
    vec4 sum = vec4(0.0);
    for (int i = 0; i < 9; i++) sum += look(at + near * vec2(i % 3 - 1, i / 3 - 1), v_more.w);
    color = vec4(sum.rgb / 9.0 * 0.8, sum.a / 9.0) * much * v_top.a;
  }
}`

/// Pictures that many small ones share, in rows of nearly the same height. When all pages are full the oldest is begun anew.
class Atlas {
  constructor(gl, side, pages, internal, format) {
    Object.assign(this, { gl, side, internal, format, turn: 0 })
    this.pages = Array.from({ length: pages }, () => ({ texture: null, rows: [], top: 0, age: 0 }))
    this.at = 0
  }

  #begin(page) {
    const { gl, side } = this
    if (!page.texture) {
      page.texture = gl.createTexture()
      gl.bindTexture(gl.TEXTURE_2D, page.texture)
      gl.texStorage2D(gl.TEXTURE_2D, 1, this.internal, side, side)
      for (const [name, value] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) {
        gl.texParameteri(gl.TEXTURE_2D, name, value)
      }
    }
    page.rows = []
    page.top = 0
    // What was in it knows by this that it isn't any more.
    page.age += 1
  }

  /// Room for so many pixels: the page, and where in it. `flush` is called before anything that may still be drawn is lost.
  room(w, h, flush) {
    for (let tries = 0; tries < 2; tries++) {
      const page = this.pages[this.at]
      if (!page.texture) this.#begin(page)
      // A little higher than wanted, so that lines of nearly the same size share a row.
      const high = Math.ceil((h + 1) / 8) * 8
      let row = page.rows.find((one) => one.high === high && one.x + w + 1 <= this.side)
      if (!row && page.top + high <= this.side) page.rows.push((row = { y: page.top, high, x: 0 })), (page.top += high)
      if (row) {
        const place = { page, age: page.age, x: row.x, y: row.y, w, h }
        row.x += w + 1
        return place
      }
      flush()
      this.at = (this.at + 1) % this.pages.length
      this.#begin(this.pages[this.at])
    }
    return null
  }

  isHere(place) {
    return place && place.age === place.page.age
  }
}

/// The browser's hand for letters, in memory and not on the graphics processor, since what it writes is read at once.
class Writer {
  constructor() {
    this.canvas = globalThis.OffscreenCanvas ? new OffscreenCanvas(256, 64) : document.createElement("canvas")
    this.context = this.canvas.getContext("2d", { willReadFrequently: true })
  }

  begin(w, h) {
    const { canvas, context } = this
    if (canvas.width < w || canvas.height < h) {
      canvas.width = Math.max(canvas.width, Math.ceil(w / 256) * 256)
      canvas.height = Math.max(canvas.height, Math.ceil(h / 64) * 64)
    }
    context.setTransform(1, 0, 0, 1, 0, 0)
    context.clearRect(0, 0, w, h)
    context.textBaseline = "alphabetic"
    context.textAlign = "left"
    return context
  }

  pixels(w, h) {
    return new Uint32Array(this.context.getImageData(0, 0, w, h).data.buffer)
  }
}

const isDark = (color) => (color >>> 16 & 255) * 3 + (color >>> 8 & 255) * 6 + (color & 255) < 1280

export class GlPainter {
  /// Draws a little of each kind where nobody sees it, and looks whether it came out: a canvas that has begun with these
  /// graphics can't go back to the usual ones.
  static isGood(texts) {
    const canvas = document.createElement("canvas")
    canvas.width = canvas.height = 64
    const green = { sw: 2, sh: 2, moves: true, pixels: new Uint8Array(16).map((_, i) => [0, 200, 0, 255][i & 3]) }
    const piece = { kind: "text", bits: 0, font: "600 20px system-ui, sans-serif" }
    const words = { lines: [{ top: 0, runs: [{ piece, x: 0, width: 24, text: "██" }] }], own: { size: 20 }, base: 18 }
    const own = { stored: new Map([[1, words]]), write: (...all) => texts.write(...all) }
    const painter = GlPainter.over(canvas, own, { of: (id) => (id ? green : null) })
    if (!painter) return false
    const { gl } = painter
    painter.draw(new Uint32Array([1, 0, 0, 64, 64, 0, 0xff0000c8, 1, 4, 4, 20, 20, 0x04040404, 0xffc80000, 3, 32, 4, 20, 20, 0, 7, 2, 8, 34, 1, 0xffc8c8c8, 0]))
    const at = (x, y) => {
      const one = new Uint8Array(4)
      gl.readPixels(x, 63 - y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, one)
      return [...one.subarray(0, 3)]
    }
    const seen = [at(60, 60), at(14, 14), at(42, 14), at(16, 44)], wanted = [[0, 0, 200], [200, 0, 0], [0, 200, 0], [200, 200, 200]]
    const isRight = !gl.getError() && seen.every((one, i) => one.every((part, k) => Math.abs(part - wanted[i][k]) < 24))
    if (!isRight) console.warn("the graphics processor draws something else", JSON.stringify(seen))
    gl.getExtension("WEBGL_lose_context")?.loseContext()
    return isRight
  }

  /// `null` if the browser has no such graphics.
  static over(canvas, texts, pictures) {
    const gl = canvas.getContext("webgl2", {
      alpha: false, antialias: false, depth: false, stencil: false, preserveDrawingBuffer: false, powerPreference: "high-performance",
    })
    if (!gl) return null
    const painter = new GlPainter(canvas, gl, texts, pictures)
    return painter.begin() ? painter : null
  }

  constructor(canvas, gl, texts, pictures) {
    Object.assign(this, { canvas, gl, texts, pictures, isLost: false, age: 0, calls: 0 })
    this.writer = new Writer()
    canvas.addEventListener("webglcontextlost", (e) => {
      e.preventDefault()
      this.isLost = true
      this.onlost?.()
    })
    canvas.addEventListener("webglcontextrestored", () => {
      this.isLost = !this.begin()
      this.onrestored?.()
    })
  }

  begin() {
    const { gl } = this
    // Whatever was made before is of a context that isn't there any more.
    this.age += 1
    const program = gl.createProgram()
    for (const [kind, text] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]]) {
      const shader = gl.createShader(kind)
      gl.shaderSource(shader, text)
      gl.compileShader(shader)
      gl.attachShader(program, shader)
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS) && !gl.isContextLost()) {
        console.error(gl.getShaderInfoLog(shader))
        return false
      }
    }
    gl.linkProgram(program)
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return false
    gl.useProgram(program)
    this.sized = gl.getUniformLocation(program, "u_size")
    gl.uniform1iv(gl.getUniformLocation(program, "u_pictures"), Array.from({ length: UNITS }, (_, i) => i))
    gl.activeTexture(gl.TEXTURE0 + UNITS)
    gl.enable(gl.BLEND)
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1)
    this.floats = new Float32Array(MOST * SIZE)
    this.whole = new Uint32Array(this.floats.buffer)
    this.count = 0
    this.units = []
    this.unit = 0
    this.jobs = []
    // Several, so that none is written while the one before is still drawn from.
    this.buffers = Array.from({ length: 6 }, () => {
      const array = gl.createVertexArray(), buffer = gl.createBuffer()
      gl.bindVertexArray(array)
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
      gl.bufferData(gl.ARRAY_BUFFER, this.floats.byteLength, gl.DYNAMIC_DRAW)
      const parts = [[4, 0], [4, 4], [4, 8], [4, 12], [4, 16], [4, 20, true], [4, 21, true], [2, 22]]
      parts.forEach(([size, at, isColor], place) => {
        gl.enableVertexAttribArray(place)
        gl.vertexAttribPointer(place, size, isColor ? gl.UNSIGNED_BYTE : gl.FLOAT, Boolean(isColor), SIZE * 4, at * 4)
        gl.vertexAttribDivisor(place, 1)
      })
      return { array, buffer }
    })
    this.turn = 0
    const most = gl.getParameter(gl.MAX_TEXTURE_SIZE)
    this.masks = new Atlas(gl, Math.min(most, 2048), 3, gl.R8, gl.RED)
    this.colored = new Atlas(gl, 1024, 2, gl.RGBA8, gl.RGBA)
    this.emoji = new Map()
    this.spare = null
    this.blank = this.#texture()
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4))
    this.gone = this.taken = null
    // Nothing is drawn from a place without a picture.
    for (let i = 0; i < UNITS; i++) this.#bind(i, this.blank)
    gl.activeTexture(gl.TEXTURE0 + UNITS)
    return true
  }

  #texture(isLinked = false) {
    const { gl } = this
    const texture = gl.createTexture()
    gl.bindTexture(gl.TEXTURE_2D, texture)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, isLinked ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    return texture
  }

  // Rectangles.

  #bind(unit, texture) {
    const { gl } = this
    gl.activeTexture(gl.TEXTURE0 + unit)
    gl.bindTexture(gl.TEXTURE_2D, texture)
  }

  #flush() {
    if (this.jobs.length) this.#write()
    if (!this.count) return
    const { gl } = this
    const { array, buffer } = this.buffers[(this.turn = (this.turn + 1) % this.buffers.length)]
    gl.bindVertexArray(array)
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.floats, 0, this.count * SIZE)
    this.units.forEach((texture, unit) => this.#bind(unit, texture))
    gl.activeTexture(gl.TEXTURE0 + UNITS)
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.count)
    this.count = 0
    this.units = []
    this.unit = 0
    this.calls += 1
  }

  /// Begins a rectangle that reaches `room` beyond its shape. Gives where its numbers go, or -1 if nothing of it is seen.
  #add(kind, x, y, w, h, room = 0) {
    const { clip, move } = this
    x += move[0]
    y += move[1]
    const left = Math.max(x - room, clip[0]), top = Math.max(y - room, clip[1])
    const right = Math.min(x + w + room, clip[2]), bottom = Math.min(y + h + room, clip[3])
    if (left >= right || top >= bottom) return -1
    if (this.count === MOST) {
      const texture = this.units[this.unit]
      this.#flush()
      if (texture) this.#use(texture)
    }
    const f = this.floats, at = this.count++ * SIZE
    f[at] = left; f[at + 1] = top; f[at + 2] = right; f[at + 3] = bottom
    f[at + 4] = x; f[at + 5] = y; f[at + 6] = w; f[at + 7] = h
    f.fill(0, at + 8, at + 22)
    f[at + 22] = kind
    f[at + 23] = this.unit
    return at
  }

  /// `0xaarrggbb` with the frame's own alpha, as the bytes red, green, blue and alpha.
  #ink(color) {
    const alpha = Math.round((color >>> 24) * this.alpha)
    return (alpha << 24 | (color & 255) << 16 | color & 0xff00 | color >>> 16 & 255) >>> 0
  }

  #radii(at, radii, w, h) {
    if (!radii) return
    const most = Math.max(0, Math.min(w >> 1, h >> 1)), least = Math.min(w, h)
    for (let i = 0; i < 4; i++) {
      const one = Math.min(radii >>> i * 8 & 255, most)
      // A circle whose size is odd has half a pixel more, as on the usual canvas.
      this.floats[at + 8 + i] = one * 2 + 1 === least ? one + 0.5 : one
    }
  }

  #fill(x, y, w, h, radii, top, bottom = top) {
    const at = this.#add(FILL, x, y, w, h, 0)
    if (at < 0) return
    this.#radii(at, radii, w, h)
    this.whole[at + 20] = this.#ink(top)
    this.whole[at + 21] = this.#ink(bottom)
  }

  // Pictures.

  /// The picture on the graphics processor, brought there if it is new or looks different.
  #of(picture) {
    const { gl } = this
    let own = picture.gl
    if (!own || own.age !== this.age) {
      own = picture.gl = { age: this.age, texture: null, version: -1, levels: 0 }
      picture.free = () => own.age === this.age && own.texture && gl.deleteTexture(own.texture)
    }
    const version = picture.version ?? 0
    if (own.version !== version) {
      if (own.texture && this.units.includes(own.texture)) this.#flush()
      const isMoving = Boolean(picture.film ?? picture.moves ?? picture.isLive)
      if (!own.texture) own.texture = this.#texture(!isMoving)
      else gl.bindTexture(gl.TEXTURE_2D, own.texture)
      if (picture.pixels) {
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true)
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, picture.sw, picture.sh, 0, gl.RGBA, gl.UNSIGNED_BYTE, picture.pixels)
      } else {
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true)
        try {
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, picture.source)
        } catch {
          // A film that has nothing to show yet.
          return null
        }
      }
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false)
      if (!isMoving) gl.generateMipmap(gl.TEXTURE_2D)
      own.version = version
    }
    return own.texture
  }

  #use(texture) {
    let unit = this.units.indexOf(texture)
    if (unit < 0) {
      if (this.units.length === UNITS) this.#flush()
      unit = this.units.push(texture) - 1
    }
    this.unit = unit
  }

  /// The way from pixels of a shape to a picture whose middle covers it.
  #cover(at, picture, x, y, w, h, shape) {
    const { sw, sh } = picture, f = this.floats
    let pw = 1, ph = 1
    if (sw * h > sh * w) pw = (sh * w) / (h * sw)
    else ph = (sw * h) / (w * sh)
    f[at + 12] = pw / w
    f[at + 15] = ph / h
    f[at + 16] = (1 - pw) / 2 + ((shape ? shape[0] - x : 0) * pw) / w
    f[at + 17] = (1 - ph) / 2 + ((shape ? shape[1] - y : 0) * ph) / h
  }

  #white(at) {
    this.whole[at + 20] = this.#ink(0xffffffff)
  }

  #picture(picture, x, y, w, h, radii) {
    if (!picture || w <= 0 || h <= 0) return
    const texture = this.#of(picture)
    if (!texture) return
    this.#use(texture)
    const at = this.#add(IMAGE, x, y, w, h)
    if (at < 0) return
    this.#radii(at, radii, w, h)
    this.#cover(at, picture, x, y, w, h)
    this.#white(at)
  }

  #zoomed(frame, a) {
    const picture = this.pictures.of(frame[a + 5])
    const [x, y, w, h] = [frame[a] | 0, frame[a + 1] | 0, frame[a + 2] | 0, frame[a + 3] | 0]
    const cx = (frame[a + 8] | 0) / 16, cy = (frame[a + 9] | 0) / 16, pw = (frame[a + 10] | 0) / 16, ph = (frame[a + 11] | 0) / 16
    if (!picture?.sw || pw <= 0 || ph <= 0) return
    const texture = this.#of(picture)
    if (!texture) return
    this.#use(texture)
    const at = this.#add(IMAGE, x, y, w, h)
    if (at < 0) return
    this.#radii(at, frame[a + 4], w, h)
    const { sw, sh } = picture, f = this.floats
    let kw = 1, kh = 1
    if (sw * ph > sh * pw) kw = (sh * pw) / (ph * sw)
    else kh = (sw * ph) / (pw * sh)
    // From the screen back into the picture: around its middle, against its turn.
    const turn = ((frame[a + 12] | 0) / 36000) * TURN, cos = Math.cos(turn), sin = Math.sin(turn), flip = frame[a + 13] & 2 ? -1 : 1
    const ax = (flip * cos * kw) / pw, bx = (flip * sin * kw) / pw, ay = (-sin * kh) / ph, by = (cos * kh) / ph
    f[at + 12] = ax; f[at + 13] = bx; f[at + 14] = ay; f[at + 15] = by
    f[at + 16] = 0.5 + ax * (x - cx) + bx * (y - cy)
    f[at + 17] = 0.5 + ay * (x - cx) + by * (y - cy)
    f[at + 18] = kw
    f[at + 19] = kh
    this.#white(at)
  }

  /// A picture in large pixels, and how the real one comes out of them: see host/src/mosaic.rs.
  #mosaic(x, y, w, h, frame, a) {
    const rough = this.pictures.of(frame[a + 5]), real = this.pictures.of(frame[a + 6]), from = real ?? rough
    if (!from?.sw || w <= 0 || h <= 0) return
    const texture = this.#of(from)
    if (!texture) return
    const block = Math.max(1, frame[a + 8] | 0), passed = frame[a + 7] / 65536, radii = frame[a + 4]
    const scale = Math.min(from.sw / w, from.sh / h)
    const layer = (step, left, top, wide, high) => {
      this.#use(texture)
      const small = block / (1 << step)
      const clip = this.clip
      this.clip = [Math.max(clip[0], left + this.move[0]), Math.max(clip[1], top + this.move[1]), Math.min(clip[2], left + wide + this.move[0]), Math.min(clip[3], top + high + this.move[1])]
      const at = this.#add(step >= 3 ? IMAGE : BLOCKS, x, y, w, h)
      this.clip = clip
      if (at < 0) return
      this.#radii(at, radii, w, h)
      this.#cover(at, from, x, y, w, h)
      if (step < 3) {
        this.floats[at + 18] = small
        this.floats[at + 19] = Math.max(0, Math.log2(Math.max(small * scale, 1)) - 2)
      }
      this.#white(at)
    }
    if (!real || passed <= 0) return layer(0, x, y, w, h)
    const columns = Math.ceil(w / block), rows = Math.ceil(h / block)
    for (let row = 0; row < rows; row++) {
      let begun = 0, last = -1
      for (let column = 0; column <= columns; column++) {
        let step = -1
        if (column < columns) {
          const gone = passed * 1.62 - (column / columns + row / rows) * 0.5 - chance(column, row) * 0.26
          step = gone <= 0 ? 0 : Math.min(3, 1 + Math.trunc(gone / 0.12))
        }
        if (step === last) continue
        if (last >= 0) layer(last, x + begun * block, y + row * block, (column - begun) * block, block)
        begun = column
        last = step
      }
    }
  }

  /// Powder over what is hidden: see host/src/haze.rs.
  #haze(x, y, w, h, frame, a) {
    const picture = this.pictures.of(frame[a + 5])
    const fill = frame[a + 8], ink = frame[a + 9], tick = frame[a + 10], step = Math.max(1, frame[a + 11] | 0), count = Math.min(12, frame[a + 12])
    const wind = [frame[a + 13] | 0, frame[a + 14] | 0, frame[a + 15] | 0], hole = [frame[a + 16] | 0, frame[a + 17] | 0, frame[a + 18] | 0]
    const texture = picture?.sw ? this.#of(picture) : null
    if (texture) this.#use(texture)
    const at = this.#add(texture ? BLUR : HOLED, x, y, w, h)
    if (at >= 0) {
      this.#radii(at, frame[a + 4], w, h)
      if (texture) this.#cover(at, picture, x, y, w, h)
      const f = this.floats
      f[at + 13] = x + hole[0] + this.move[0]
      f[at + 14] = y + hole[1] + this.move[1]
      f[at + 18] = hole[2]
      f[at + 19] = texture && !picture.moves ? Math.max(0, Math.log2(Math.max(picture.sw, picture.sh) / 22)) : 0
      if (texture) this.#white(at)
      else this.whole[at + 20] = this.#ink(fill)
    }
    const clip = this.clip, [dx, dy] = this.move
    this.clip = [Math.max(clip[0], x + dx), Math.max(clip[1], y + dy), Math.min(clip[2], x + w + dx), Math.min(clip[3], y + h + dy)]
    const unit = step / 2, cell = step * 5, levels = Array.from({ length: 12 }, () => [])
    for (let row = -1; row <= h / cell + 1; row++) {
      for (let column = -1; column <= w / cell + 1; column++) {
        for (let one = 0; one < count; one++) grain(column, row, one, { tick, unit, step, cell, wind, hole }, levels)
      }
    }
    levels.forEach((all, level) => {
      const color = part(ink, ((level + 0.5) / 12) * 245)
      for (let k = 0; k < all.length; k += 3) this.#fill(x + all[k], y + all[k + 1], all[k + 2], all[k + 2], 0, color)
    })
    this.clip = clip
  }

  // Letters.

  /// A line's letters of one kind, those of links or the others, as light: drawn for dark or for light letters, since browsers
  /// make the two of different strength.
  #line(line, own, base, isLink, dark) {
    const key = (isLink ? 2 : 0) + (dark ? 1 : 0)
    line.drawn ??= []
    const known = line.drawn[key]
    if (known && known.age === this.age && known.parts.every(({ place }) => (known.isColored ? this.colored : this.masks).isHere(place))) return known
    const room = Math.ceil(own.size * 0.35) + 2
    const runs = line.runs.filter((run) => run.piece.kind === "text" && Boolean(run.piece.bits & 32) === isLink)
    let made = { age: this.age, parts: [], isColored: false }
    if (runs.length) {
      const left = Math.floor(Math.min(...runs.map((run) => run.x))) - room
      const right = Math.ceil(Math.max(...runs.map((run) => run.x + run.width))) + room
      // Where its letters stand is a whole number of pixels below the top of the text, as when it is drawn.
      const foot = Math.round(line.top + base), high = Math.ceil(own.size * 1.9) + 2, top = Math.ceil(own.size * 1.3) + 1
      const mayBeColored = runs.some((run) => MAY_BE_COLORED.test(run.text))
      const most = this.masks.side - 2
      for (let from = left; from < right; from += most) {
        const wide = Math.min(most, right - from)
        const write = (context, x, y) => {
          context.fillStyle = dark ? "#000" : "#fff"
          for (const run of runs) this.texts.write(context, own, run, x + run.x - from, y + top)
        }
        let place
        if (mayBeColored) {
          write(this.writer.begin(wide, high), 0, 0)
          const pixels = this.writer.pixels(wide, high)
          made.isColored ||= hasColor(pixels)
          place = this.#put(pixels, wide, high, made.isColored)
        } else {
          // Its place is known already. Its letters get there with those of the other new lines, before anything is drawn.
          place = this.masks.room(wide, high, () => this.#flush())
          if (place) this.jobs.push({ place, write, isWhole: wide === right - left })
        }
        if (place) made.parts.push({ place, x: from, y: foot - top })
      }
    }
    line.drawn[key] = made
    return made
  }

  /// Writes the letters of all new lines, one beside the other, and reads them once: each time costs the browser a wait.
  #write() {
    const jobs = this.jobs
    this.jobs = []
    while (jobs.length) {
      const { side } = this.masks, rows = []
      let x = 0, y = 0, high = 0, wide = 0, count = 0
      for (const { place } of jobs) {
        if (x + place.w > side) [x, y, high] = [0, y + high, 0]
        if (count && y + place.h > 1024) break
        rows.push([x, y])
        x += place.w
        high = Math.max(high, place.h)
        wide = Math.max(wide, x)
        count += 1
      }
      const some = jobs.splice(0, count), context = this.writer.begin(wide, y + high)
      some.forEach(({ write, place, isWhole }, i) => {
        const [left, top] = rows[i]
        if (isWhole) return write(context, left, top)
        // A part of a line that is wider than the picture ends where the next one begins.
        context.save()
        context.beginPath()
        context.rect(left, top, place.w, place.h)
        context.clip()
        write(context, left, top)
        context.restore()
      })
      const pixels = this.writer.pixels(wide, y + high)
      some.forEach(({ place, isColored }, i) => (isColored ? this.#colors(pixels, wide, ...rows[i], place) : this.#light(pixels, wide, ...rows[i], place)))
    }
  }

  /// An emoji of a larger picture into its place.
  #colors(pixels, wide, left, top, place) {
    const { gl } = this, { w, h } = place, own = new Uint32Array(w * h)
    for (let row = 0; row < h; row++) own.set(pixels.subarray((top + row) * wide + left, (top + row) * wide + left + w), row * w)
    gl.bindTexture(gl.TEXTURE_2D, place.page.texture)
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true)
    gl.texSubImage2D(gl.TEXTURE_2D, 0, place.x, place.y, w, h, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(own.buffer))
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false)
  }

  /// Letters of a larger picture into their place, as light alone.
  #light(pixels, wide, left, top, place) {
    const { gl } = this, { w, h } = place, count = w * h
    if (!this.light || this.light.length < count) this.light = new Uint8Array(Math.max(count, 1 << 16))
    const { light } = this
    for (let row = 0, to = 0; row < h; row++) {
      for (let from = (top + row) * wide + left, end = from + w; from < end; ) light[to++] = pixels[from++] >>> 24
    }
    gl.bindTexture(gl.TEXTURE_2D, place.page.texture)
    gl.texSubImage2D(gl.TEXTURE_2D, 0, place.x, place.y, w, h, gl.RED, gl.UNSIGNED_BYTE, light, 0)
  }

  /// Pixels into the picture that all share.
  #put(pixels, w, h, isColored) {
    const { gl } = this
    const atlas = isColored ? this.colored : this.masks
    const place = atlas.room(w, h, () => this.#flush())
    if (!place) return null
    // What is still to be drawn may be from the same page, but never from this place in it.
    if (isColored) this.#colors(pixels, w, 0, 0, place)
    else this.#light(pixels, w, 0, 0, place)
    return place
  }

  #placed(place, x, y, kind, color) {
    if (this.isAhead) return
    this.#use(place.page.texture)
    const at = this.#add(kind, x, y, place.w, place.h)
    if (at < 0) return
    const side = kind === MASK ? this.masks.side : this.colored.side, f = this.floats
    f[at + 12] = f[at + 15] = 1 / side
    f[at + 16] = place.x / side
    f[at + 17] = place.y / side
    this.whole[at + 20] = this.#ink(color)
  }

  #text(id, x, y, color, linkColor) {
    const text = this.texts.stored.get(id)
    if (!text) return
    const { lines, own, base } = text, reach = own.size * 2
    const low = this.clip[1] - this.move[1] - reach, high = this.clip[3] - this.move[1] + reach
    for (const line of lines) {
      const foot = y + Math.round(line.top + base)
      if (foot < low || foot > high) continue
      line.has ??= { link: line.runs.some((run) => run.piece.kind === "text" && run.piece.bits & 32), emoji: line.runs.some((run) => run.piece.kind === "emoji") }
      for (const isLink of line.has.link ? [false, true] : [false]) {
        const ink = isLink ? linkColor : color
        const drawn = this.#line(line, own, base, isLink, isDark(ink))
        for (const one of drawn.parts) this.#placed(one.place, x + one.x, y + one.y, drawn.isColored ? IMAGE : MASK, drawn.isColored ? ink | 0xffffff : ink)
      }
      if (!line.has.emoji) continue
      for (const run of line.runs) if (run.piece.kind === "emoji") this.#emojiOf(run, own, x, foot, color)
    }
  }

  /// An emoji, which stands on whole pixels, so that the same one serves wherever it is written.
  #emojiOf(run, own, x, foot, color) {
    const { side, left, top } = this.texts.boxOf(own, run, x, foot)
    const isHere = this.texts.hasPicture(run.piece.text, side)
    const key = `${run.piece.text} ${side} ${isHere}`
    let made = this.emoji.get(key)
    if (made?.age !== this.age || !this.colored.isHere(made.place)) {
      const room = 2 + (side >> 4), wide = side + room * 2
      const place = this.colored.room(wide, wide, () => this.#flush())
      if (!place) return
      const write = (context, x, y) => this.texts.writeEmoji(context, own, run, x + room, y + room, side, 0xffffffff)
      this.jobs.push({ place, write, isWhole: true, isColored: true })
      made = { age: this.age, place, room }
      if (this.emoji.size > 2000) this.emoji.clear()
      this.emoji.set(key, made)
    }
    this.#placed(made.place, Math.round(left) - made.room, top - made.room, IMAGE, color | 0xffffff)
  }

  // Frames.

  /// Has the letters and emoji of a frame drawn that is likely to come.
  warm(frame) {
    if (this.isLost) return
    this.isAhead = true
    this.move = [0, 0]
    this.clip = [0, 0, 1e6, 1e6]
    this.alpha = 1
    try {
      for (let i = 0, size; i < frame.length && (size = lengthOf(frame, i)); i += size) {
        if (frame[i] === 2) this.#text(frame[i + 3], frame[i + 1] | 0, frame[i + 2] | 0, frame[i + 4], frame[i + 5])
      }
      if (this.jobs.length) this.#write()
    } finally {
      this.isAhead = false
    }
  }

  /// Draws a frame, whose corner lies at `origin`. `ground` takes the place of its first list of loose signs, if there is one.
  draw(frame, ground, origin = [0, 0]) {
    if (this.isLost) return
    const { gl, canvas, pictures, floats } = this
    gl.viewport(0, 0, canvas.width, canvas.height)
    gl.uniform2f(this.sized, canvas.width, canvas.height)
    gl.clearColor(0, 0, 0, 1)
    gl.clear(gl.COLOR_BUFFER_BIT)
    this.count = this.calls = 0
    this.units = []
    this.unit = 0
    this.alpha = 1
    this.move = origin
    this.clip = [0, 0, canvas.width, canvas.height]
    const fades = [], kept = [], states = []
    let i = 0
    const n = frame.length
    while (i < n) {
      const kind = frame[i], a = i + 1
      const x = frame[a] | 0, y = frame[a + 1] | 0, w = frame[a + 2] | 0, h = frame[a + 3] | 0
      switch (kind) {
        case 1:
          this.#fill(x, y, w, h, frame[a + 4], frame[a + 5])
          i += 7
          break
        case 2:
          this.#text(frame[a + 2], x, y, frame[a + 3], frame[a + 4])
          i += 6
          break
        case 3:
          this.#picture(pictures.of(frame[a + 5]), x, y, w, h, frame[a + 4])
          i += 7
          break
        case 4: {
          states.push([this.clip, this.move])
          const [dx, dy] = this.move, clip = this.clip
          this.clip = [Math.max(clip[0], x + dx), Math.max(clip[1], y + dy), Math.min(clip[2], x + w + dx), Math.min(clip[3], y + h + dy)]
          i += 5
          break
        }
        case 5:
        case 25:
          if (states.length) [this.clip, this.move] = states.pop()
          i += 1
          break
        case 6:
          this.#fill(x, y, w, h, frame[a + 4], frame[a + 5], frame[a + 6])
          i += 8
          break
        case 7: {
          const at = this.#add(SHADOW, x, y, w, h, frame[a + 5])
          if (at >= 0) {
            floats.fill(frame[a + 4], at + 8, at + 12)
            floats[at + 18] = frame[a + 5]
            this.whole[at + 20] = this.#ink(frame[a + 6])
          }
          i += 8
          break
        }
        case 8:
          fades.push(this.alpha)
          this.alpha *= frame[a] / 255
          i += 2
          break
        case 9:
          this.alpha = fades.pop() ?? 1
          i += 1
          break
        case 10:
          this.#fill(x, y, w, h, 0, frame[a + 4], frame[a + 5])
          i += 7
          break
        case 11: {
          const at = this.#add(CORNER, x, y, w, w)
          if (at >= 0) {
            this.#turned(at, x, y, w, frame[a + 4])
            this.whole[at + 20] = this.#ink(frame[a + 5])
          }
          i += 7
          break
        }
        case 12:
          this.#zoomed(frame, a)
          i += 15
          break
        case 13: {
          const picture = pictures.of(frame[a + 4])
          const texture = picture && w > 0 && h > 0 ? this.#of(picture) : null
          if (texture) {
            this.#use(texture)
            const at = this.#add(TINT, x, y, w, h)
            if (at >= 0) {
              floats[at + 12] = 1 / w
              floats[at + 15] = 1 / h
              this.whole[at + 20] = this.#ink(frame[a + 5])
            }
          }
          i += 7
          break
        }
        case 14: {
          const count = frame[a + 6]
          this.#cells(frame, a + 7, count, x, y, frame[a + 4], frame[a + 5])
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
          kept.push(this.#keep(x, y, w, h))
          i += 5
          break
        case 19: {
          const place = kept.findIndex((one) => one && one.x === x && one.y === y)
          if (place >= 0) {
            const one = kept[place]
            this.#use(one.texture)
            const at = this.#add(CORNER_IMAGE, x, y, w, w)
            if (at >= 0) {
              this.#turned(at, x, y, w, frame[a + 4])
              // What was taken from the screen has its lowest row first.
              floats[at + 12] = 1 / one.w
              floats[at + 15] = -1 / one.h
              floats[at + 17] = 1
            }
            kept[place] = null
          }
          i += 6
          break
        }
        case 20: {
          const at = this.#add(ARC, x, y, w, h, 1)
          if (at >= 0) {
            floats[at + 12] = (frame[a + 5] / 65536 - 0.25) * TURN
            floats[at + 13] = (frame[a + 6] / 65536) * TURN
            floats[at + 18] = frame[a + 4] / 16
            this.whole[at + 20] = this.#ink(frame[a + 7])
          }
          i += 9
          break
        }
        case 21:
          this.#facet(frame, a)
          i += 10
          break
        case 22: {
          const count = frame[a + 2]
          this.#lines(frame, a + 3, count, frame[a] / 32, frame[a + 1])
          i += 4 + count * 2
          break
        }
        case 24:
          states.push([this.clip, this.move])
          this.move = [this.move[0] + x, this.move[1] + y]
          i += 3
          break
        case 23:
          this.#haze(x, y, w, h, frame, a)
          i += 20
          break
        default:
          console.error("a frame has the unknown shape", kind)
          i = n
      }
    }
    this.#flush()
    for (const one of this.gone ?? []) gl.deleteTexture(one)
    this.gone = kept.length ? this.taken : null
    this.taken = null
  }

  /// The middle of the round that a corner is cut by.
  #turned(at, x, y, side, turn) {
    this.floats[at + 8] = (turn === 1 || turn === 2 ? x : x + side) + this.move[0]
    this.floats[at + 9] = (turn >= 2 ? y : y + side) + this.move[1]
  }

  /// What is on the screen there now.
  #keep(x, y, w, h) {
    if (w <= 0 || h <= 0) return null
    this.#flush()
    const { gl, canvas } = this
    const texture = this.#texture()
    gl.copyTexImage2D(gl.TEXTURE_2D, 0, gl.RGB, x + this.move[0], canvas.height - (y + this.move[1]) - h, w, h, 0)
    ;(this.taken ??= []).push(texture)
    return { x, y, w, h, texture }
  }

  #cells(frame, from, count, x, y, cw, ch) {
    const last = new Map()
    // A later one takes the place of an earlier one.
    for (let k = 0; k < count; k++) last.set(frame[from + k * 2] & 0xffffff, from + k * 2)
    for (const at of last.values()) {
      const place = frame[at], cover = COVERS[place >>> 24]
      if (cover) this.#fill(x + (place & 0xfff) * cw, y + (place >>> 12 & 0xfff) * ch, cw, ch, 0, part(frame[at + 1] | 0xff000000, cover))
    }
  }

  #grains(frame, from, count, x, y, cw, ch) {
    const step = Math.max(1, Math.trunc(Math.min(cw, ch) / 5))
    const left = x + Math.trunc((cw - step * 5) / 2), top = y + Math.trunc((ch - step * 5) / 2)
    for (let k = 0; k < count; k++) {
      const place = frame[from + k * 2], runs = RUNS[place >>> 24]
      if (!runs) continue
      const px = left + (place & 0xfff), py = top + (place >>> 12 & 0xfff), color = frame[from + k * 2 + 1]
      for (let r = 0; r < runs.length; r += 3) this.#fill(px + runs[r] * step, py + runs[r + 1] * step, runs[r + 2] * step, step, 0, color)
    }
  }

  #facet(frame, a) {
    const p = Array.from({ length: 8 }, (_, k) => (frame[a + k] | 0) / 16)
    const turn = (k) => p[k * 2] * p[(k * 2 + 3) & 7] - p[(k * 2 + 2) & 7] * p[k * 2 + 1]
    // The shader takes them one way round.
    const order = turn(0) + turn(1) + turn(2) + turn(3) < 0 ? [0, 3, 2, 1] : [0, 1, 2, 3]
    const xs = [p[0], p[2], p[4], p[6]], ys = [p[1], p[3], p[5], p[7]]
    const x = Math.min(...xs), y = Math.min(...ys)
    const at = this.#add(FACET, x, y, Math.max(...xs) - x, Math.max(...ys) - y, 1)
    if (at < 0) return
    order.forEach((from, k) => {
      const to = k < 2 ? at + 12 + k * 2 : at + 8 + (k - 2) * 2
      this.floats[to] = xs[from] + this.move[0]
      this.floats[to + 1] = ys[from] + this.move[1]
    })
    this.whole[at + 20] = this.#ink(frame[a + 8])
  }

  #lines(frame, from, count, thick, color) {
    const at = (k) => [(frame[from + k * 2] | 0) / 16, (frame[from + k * 2 + 1] | 0) / 16]
    for (let k = 0; k < Math.max(count - 1, count === 1 ? 1 : 0); k++) {
      const [x0, y0] = at(k), [x1, y1] = count === 1 ? [x0, y0] : at(k + 1)
      const left = Math.min(x0, x1), top = Math.min(y0, y1)
      const to = this.#add(LINE, left, top, Math.abs(x1 - x0), Math.abs(y1 - y0), thick + 1)
      if (to < 0) continue
      const f = this.floats, [dx, dy] = this.move
      f[to + 12] = x0 + dx; f[to + 13] = y0 + dy; f[to + 14] = x1 + dx; f[to + 15] = y1 + dy
      f[to + 18] = thick
      this.whole[to + 20] = this.#ink(color)
    }
  }
}

/// Whether letters came out in colours of their own, as some signs do though nobody asked for an emoji.
function hasColor(pixels) {
  for (let i = 0; i < pixels.length; i++) {
    const one = pixels[i]
    if (one >>> 24 > 40 && Math.abs((one & 255) - (one >>> 16 & 255)) > 24) return true
  }
  return false
}
