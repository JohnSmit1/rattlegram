// Measuring and drawing texts with the browser's own fonts, so that they look as the phone's texts do. What the core asks
// and is told is in core/src/bridge.rs, at `MEASURE` and `MEASURED`.

import { Reader } from "./wire.js"

const ONE_LINE = 1, CARETS = 2, ICON = 4, MONO = 8, MATH = 16

const FAMILIES = {
  words: 'system-ui, -apple-system, "Segoe UI Variable Text", "Segoe UI", Roboto, sans-serif',
  icons: "Rattlegram Signs",
  mono: 'ui-monospace, "SF Mono", "Cascadia Mono", "Roboto Mono", Menlo, Consolas, monospace',
  math: '"STIX Two Math", "Cambria Math", "Latin Modern Math", "Noto Sans Math", serif',
  serif: 'Cambria, "STIX Two Text", Georgia, "Noto Serif", serif',
  emoji: '"Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif',
}

/// How high a line is and where letters stand in it, in parts of the letters' size. The client is drawn for these.
const LINES = { words: [1.33, 1.079], icons: [1, 1], mono: [1.2, 0.95], math: [1.25, 0.95] }
const EMOJI_SIDE = 1.3
/// How large what is set low or high is, and how far it goes down and up.
const LIFTED = 0.72, DOWN = -0.2, UP = 0.52

/// Bits of how a part of a text looks.
const BOLD = 1, ITALIC = 2, FIXED = 4, UNDERLINED = 8, STRUCK = 16, LINK = 32, LOW = 64, HIGH = 128, SERIF = 256
const BIT_OF = { 1: BOLD, 2: ITALIC, 3: FIXED, 4: UNDERLINED, 5: STRUCK, 6: LINK, 9: FIXED, 11: LOW, 12: HIGH, 13: SERIF }
/// The spans whose places the core wants to know.
const PLACED = new Set([6, 7, 8, 9, 10, 13])
const CUSTOM = 8

const EMOJI =
  /\p{RI}{2}|[#*0-9]\uFE0F?\u20E3|\p{Extended_Pictographic}(?:\uFE0F|\p{Emoji_Modifier})?(?:\u200D\p{Extended_Pictographic}(?:\uFE0F|\p{Emoji_Modifier})?)*(?:[\u{E0020}-\u{E007E}]+\u{E007F})?/gu

/// Whether a sign is an emoji only with the mark after it: arrows, letters in circles and the like.
function isLetter(code) {
  if ([0x231a, 0x231b, 0x23e9, 0x23ea, 0x23eb, 0x23ec, 0x23f0, 0x23f3, 0x25fd, 0x25fe].includes(code)) return false
  if (code < 0x2600) return true
  return [0x2640, 0x2642, 0x265f, 0x267e, 0x27a1, 0x2934, 0x2935, 0x2b05, 0x2b06, 0x2b07, 0x3030, 0x303d, 0x3297, 0x3299]
    .includes(code)
}

function emojiIn(text) {
  const found = []
  // Nearly all texts stop here.
  if (!/[\u00a9\u00ae\u203c-\u3299\ud83c-\ud83e]|\u20e3/.test(text)) return found
  for (const match of text.matchAll(EMOJI)) {
    const code = match[0].codePointAt(0)
    if (match[0].length <= 2 && isLetter(code)) continue
    found.push([match.index, match.index + match[0].length])
  }
  return found
}

/// The pictures of emoji are Apple's, as in Telegram's own clients. They may not be passed on with the page, so a phone of
/// another make takes them one by one from Telegram, as host/src/emoji/shelf.rs does. Until one is here its own stands there.
const SHELF = "https://web.telegram.org/a/"
const MOST_SHELVED = 600

class Shelf {
  constructor(changed) {
    this.changed = changed
    this.all = new Map()
    this.isNeeded = !/iPhone|iPad|Macintosh/.test(globalThis.navigator?.userAgent ?? "Macintosh")
  }

  of(emoji, side) {
    if (!this.isNeeded) return null
    const key = `${side > 72 ? "img-apple-160" : "img-apple-64"}/${nameOf(emoji)}.png`
    let picture = this.all.get(key)
    if (!picture) {
      if (this.all.size > MOST_SHELVED) this.all.clear()
      picture = new Image()
      picture.onload = this.changed
      picture.src = SHELF + key
      this.all.set(key, picture)
    }
    return picture.complete && picture.naturalWidth ? picture : null
  }
}

/// An emoji's letters in hexadecimal, with the mark that asks for its colours where the full name has it.
function nameOf(emoji) {
  const letters = [...emoji].map((letter) => letter.codePointAt(0).toString(16).padStart(4, "0"))
  if (letters.length === 1 && !/\p{Emoji_Presentation}/u.test(emoji)) letters.push("fe0f")
  return letters.join("-")
}

const graphemes = globalThis.Intl?.Segmenter ? new Intl.Segmenter(undefined, { granularity: "grapheme" }) : null

/// Where each letter with its marks begins, and the end.
function stopsOf(text) {
  const stops = []
  if (/^[\x20-\x7e\u00a0-\u02ff\u0400-\u0482\u048a-\u052f\u2010-\u2027]*$/.test(text)) {
    for (let i = 0; i <= text.length; i++) stops.push(i)
    return stops
  }
  if (graphemes) {
    for (const part of graphemes.segment(text)) stops.push(part.index)
  } else {
    let at = 0
    for (const letter of text) {
      stops.push(at)
      at += letter.length
    }
  }
  stops.push(text.length)
  return stops
}

const isWide = (code) => (code >= 0x2e80 && code < 0xd7b0) || (code >= 0xf900 && code < 0xfb00) || (code >= 0xff00 && code < 0xff61)
const isSpace = (letter) => letter === " " || letter === "\t" || letter === "\u3000" || letter === "\u200b"

/// The parts of a text that a line may not break within, each with the spaces after it apart.
function wordsOf(text, start, end, out) {
  let at = start
  while (at < end) {
    const from = at
    const letter = text[at]
    if (letter === "\n") {
      at += 1
      out.push({ start: from, end: at, kind: "\n" })
      continue
    }
    if (isSpace(letter)) {
      while (at < end && isSpace(text[at])) at += 1
      out.push({ start: from, end: at, kind: " " })
      continue
    }
    while (at < end && !isSpace(text[at]) && text[at] !== "\n") {
      const code = text.charCodeAt(at)
      if (isWide(code) && at > from) break
      at += 1
      if (isWide(code) || ((code === 0x2d || code === 0x2014 || code === 0x2013 || code === 0x2026) && at < end)) break
    }
    // Marks that close go with what is before them.
    while (at < end && /[.,:;!?)\]}»”’、。，！？）」]/.test(text[at])) at += 1
    out.push({ start: from, end: at, kind: "w" })
  }
}

const colors = new Map()
/// `0xaarrggbb` as the canvas takes it.
export function css(color) {
  let text = colors.get(color)
  if (text === undefined) {
    if (colors.size > 4000) colors.clear()
    text = `rgb(${color >>> 16 & 255} ${color >>> 8 & 255} ${color & 255} / ${((color >>> 24) / 255).toFixed(3)})`
    colors.set(color, text)
  }
  return text
}

export class Texts {
  /// `changed` is called when a picture of an emoji has come.
  constructor(changed = () => {}) {
    this.shelf = new Shelf(changed)
    this.stored = new Map()
    this.widths = new Map()
    this.known = 0
    const canvas = globalThis.OffscreenCanvas ? new OffscreenCanvas(1, 1) : document.createElement("canvas")
    this.ruler = canvas.getContext("2d")
    this.font = ""
    this.emoji = null
  }

  /// The fonts have changed, so that nothing that was measured holds.
  reset() {
    this.widths.clear()
    this.font = ""
    this.emoji = null
  }

  /// The font of a part, as the canvas takes it.
  #font(own, bits) {
    const { size, weight, base } = own
    let family = base
    if (bits & FIXED) family = "mono"
    if (bits & SERIF) family = "serif"
    const small = bits & (LOW | HIGH) ? LIFTED : 1
    const style = bits & ITALIC ? "italic " : ""
    return `${style}${bits & BOLD ? Math.max(weight, 600) : weight} ${(size * small).toFixed(2)}px ${FAMILIES[family]}`
  }

  #width(font, text) {
    let known = this.widths.get(font)
    if (!known) this.widths.set(font, (known = new Map()))
    let width = known.get(text)
    if (width === undefined) {
      if (this.font !== font) this.ruler.font = this.font = font
      width = this.ruler.measureText(text).width
      if (++this.known > 40_000) {
        this.widths.clear()
        this.known = 0
      }
      known.set(text, width)
    }
    return width
  }

  /// Lays out a text as the core asks, and writes its size.
  measure(body, answer) {
    const fields = new Reader(body)
    const id = fields.u32()
    const own = { size: Math.max(fields.u32(), 64) / 64, weight: fields.u32(), base: "words" }
    const flags = fields.u32()
    const width = fields.u32(), mostLines = fields.u32()
    let text = fields.text()
    if (flags & ONE_LINE) text = text.replace(/[\n\v\f\r\u0085\u2028\u2029]/g, " ")
    else text = text.replace(/\r\n/g, "\u200b\n").replace(/[\r\v\f\u0085\u2028\u2029]/g, "\n")
    const spans = []
    for (let left = fields.u32(); left > 0; left--) {
      const [start, count, style] = [fields.u32(), fields.u32(), fields.u32()]
      spans.push([Math.min(start, text.length), Math.min(start + count, text.length), style])
    }
    if (flags & ICON) own.base = "icons"
    else if (flags & MONO) own.base = "mono"
    else if (flags & MATH) own.base = "math"
    const isPlain = own.base === "words"

    const pieces = this.#pieces(text, spans, isPlain, own)
    const [high, base] = LINES[own.base]
    const lineHeight = flags & MATH ? Math.round(own.size * high) : own.size * high
    const wraps = !(flags & ONE_LINE)
    let lines = this.#lines(text, pieces, wraps ? Math.max(width, 1) : Infinity, own)
    const isCut = wraps ? mostLines !== 0 && lines.length > mostLines : lines[0].width > width
    if (isCut) {
      if (wraps) lines = lines.slice(0, mostLines)
      this.#end(text, lines[lines.length - 1], width, own)
    }
    lines.forEach((line, i) => (line.top = i * lineHeight))

    const last = lines[lines.length - 1]
    const w = Math.min(Math.ceil(Math.max(...lines.map((line) => line.width)) - 0.01), width)
    const h = Math.round(lines.length * lineHeight)
    const kept = { lines, own, base: own.size * base, lineHeight, w, h }
    this.stored.set(id, kept)
    answer.u32(id).u32(w).u32(h).u32(Math.min(Math.ceil(last.full - 0.01), width)).u32(lines.length).u32(Math.round(lineHeight))

    const areas = this.#areas(text, spans, kept)
    answer.u32(areas.length)
    const hasCarets = flags & CARETS
    answer.u32(hasCarets ? text.length + 1 : 0)
    for (const area of areas) area.forEach((value) => answer.u32(value))
    if (hasCarets) this.#carets(text, kept, answer)
  }

  /// The parts of a text that look alike, with emoji and what the core draws itself apart.
  #pieces(text, spans, isPlain, own) {
    if (!text.length) return []
    const cuts = new Set([0, text.length])
    const boxes = []
    if (isPlain) {
      for (const [start, end, style] of spans) {
        if (style !== CUSTOM || end <= start) continue
        // The marks that a usual emoji leaves behind the one in its place are nothing of their own.
        let to = end
        while (to < text.length && "\ufe0e\ufe0f\u200d\u20e3".includes(text[to])) to += 1
        boxes.push([start, end, "room"])
        if (to > end) boxes.push([end, to, "nothing"])
      }
      for (const [start, end] of emojiIn(text)) {
        if (!boxes.some((box) => box[0] < end && start < box[1])) boxes.push([start, end, "emoji"])
      }
      boxes.sort((a, b) => a[0] - b[0])
    }
    for (const [start, end, style] of spans) {
      if (BIT_OF[style]) cuts.add(start).add(end)
    }
    for (const [start, end] of boxes) cuts.add(start).add(end)
    const at = [...cuts].sort((a, b) => a - b)
    const pieces = []
    let box = 0
    for (let i = 0; i + 1 < at.length; i++) {
      const [start, end] = [at[i], at[i + 1]]
      while (box < boxes.length && boxes[box][1] <= start) box += 1
      const inside = box < boxes.length && boxes[box][0] <= start ? boxes[box] : null
      // A box is whole, whatever begins within it.
      if (inside && inside[0] < start) continue
      let bits = 0
      for (const span of spans) if (span[0] <= start && start < span[1]) bits |= BIT_OF[span[2]] ?? 0
      if (inside) {
        const side = inside[2] === "nothing" ? 0 : own.size * EMOJI_SIDE
        pieces.push({ start, end: inside[1], bits, kind: inside[2], width: side, text: text.slice(start, inside[1]) })
      } else {
        pieces.push({ start, end, bits, kind: "text", font: this.#font(own, bits) })
      }
    }
    return pieces
  }

  #lines(text, pieces, most, own) {
    const lines = []
    let line = { start: 0, runs: [], width: 0, full: 0 }
    const finish = (end) => {
      line.end = end
      lines.push(line)
      line = { start: end, runs: [], width: 0, full: 0 }
    }
    const put = (piece, start, end, width, isBlank) => {
      const last = line.runs[line.runs.length - 1]
      if (last && last.piece === piece && piece.kind === "text" && last.end === start) {
        last.end = end
        last.width += width
      } else {
        line.runs.push({ piece, start, end, x: line.full, width })
      }
      line.full += width
      if (!isBlank) line.width = line.full
    }
    // What can't be broken may go over several pieces, as a word with a bold letter does.
    let held = [], heldWidth = 0
    const release = () => {
      if (!held.length) return
      if (line.full + heldWidth > most + 0.01 && line.runs.length) finish(held[0][1])
      if (heldWidth > most + 0.01) {
        for (const [piece, start, end, width] of held) this.#force(text, piece, start, end, width, most, put, finish, () => line)
      } else {
        for (const [piece, start, end, width] of held) put(piece, start, end, width, false)
      }
      held = []
      heldWidth = 0
    }
    for (const piece of pieces) {
      if (piece.kind !== "text") {
        if (piece.kind !== "nothing") release()
        held.push([piece, piece.start, piece.end, piece.width])
        heldWidth += piece.width
        if (piece.kind !== "nothing") release()
        continue
      }
      const words = []
      wordsOf(text, piece.start, piece.end, words)
      for (const word of words) {
        if (word.kind === "\n") {
          release()
          finish(word.end)
          line.follows = true
          continue
        }
        const width = this.#width(piece.font, text.slice(word.start, word.end))
        if (word.kind === " ") {
          release()
          put(piece, word.start, word.end, width, true)
          continue
        }
        held.push([piece, word.start, word.end, width])
        heldWidth += width
        // Within a piece each word stands alone, but the last may go on in the next.
        if (word.end < piece.end) release()
      }
    }
    release()
    if (line.runs.length || !lines.length || line.follows) finish(text.length)
    for (const one of lines) this.#settle(text, one)
    return lines
  }

  /// A word that is longer than a line is broken wherever it has to be.
  #force(text, piece, start, end, width, most, put, finish, now) {
    if (piece.kind !== "text" || now().full + width <= most + 0.01) {
      if (now().runs.length && now().full + width > most + 0.01) finish(start)
      return put(piece, start, end, width, false)
    }
    const word = text.slice(start, end)
    const stops = stopsOf(word)
    let from = 0
    while (from < stops.length - 1) {
      const room = most - now().full
      let low = from, high = stops.length - 1
      while (low < high) {
        const middle = (low + high + 1) >> 1
        if (this.#width(piece.font, word.slice(stops[from], stops[middle])) <= room + 0.01) low = middle
        else high = middle - 1
      }
      if (low === from) {
        if (now().runs.length) {
          finish(start + stops[from])
          continue
        }
        // Not even one letter has room.
        low = from + 1
      }
      const part = word.slice(stops[from], stops[low])
      put(piece, start + stops[from], start + stops[low], this.#width(piece.font, part), false)
      from = low
      if (from < stops.length - 1) finish(start + stops[from])
    }
  }

  /// Puts runs where their letters really are: a run as a whole is a little narrower than its words.
  #settle(text, line) {
    let x = 0, seen = 0
    for (const run of line.runs) {
      run.x = x
      if (run.piece.kind === "text") {
        run.text = text.slice(run.start, run.end)
        run.width = this.#width(run.piece.font, run.text)
      }
      x += run.width
      const bare = run.text === undefined ? null : run.text.trimEnd()
      if (bare === null) seen = run.piece.kind === "nothing" ? seen : x
      else if (bare.length) seen = bare.length === run.text.length ? x : run.x + this.#width(run.piece.font, bare)
    }
    line.width = seen
    line.full = x
  }

  /// Cuts a line so that three dots have room behind what is left of it.
  #end(text, line, width, own) {
    const font = this.#font(own, 0)
    const dots = this.#width(font, "…")
    const room = Math.max(width - dots, 0)
    while (line.runs.length) {
      const run = line.runs[line.runs.length - 1]
      if (run.x + run.width <= room + 0.01) break
      if (run.piece.kind !== "text" || run.x > room) {
        line.runs.pop()
        continue
      }
      const stops = stopsOf(run.text)
      let low = 0, high = stops.length - 1
      while (low < high) {
        const middle = (low + high + 1) >> 1
        if (run.x + this.#width(run.piece.font, run.text.slice(0, stops[middle])) <= room + 0.01) low = middle
        else high = middle - 1
      }
      if (low === 0) {
        line.runs.pop()
        continue
      }
      run.text = run.text.slice(0, stops[low]).trimEnd()
      run.end = run.start + run.text.length
      run.width = this.#width(run.piece.font, run.text)
      break
    }
    const last = line.runs[line.runs.length - 1]
    const x = last ? last.x + last.width : 0
    const at = last ? last.end : line.start
    line.runs.push({ piece: { kind: "text", font, bits: last?.piece.bits & LINK }, start: at, end: at, text: "…", x, width: dots })
    line.width = line.full = Math.min(x + dots, Math.max(width, dots))
  }

  /// Where a letter begins within its line.
  #before(run, at) {
    if (at <= run.start) return run.x
    if (at >= run.end || run.piece.kind !== "text") return run.x + run.width
    return run.x + this.#width(run.piece.font, run.text.slice(0, at - run.start))
  }

  #areas(text, spans, { lines, own, lineHeight }) {
    const areas = []
    spans.forEach(([start, end, style], i) => {
      if (!PLACED.has(style) || end <= start) return
      for (const line of lines) {
        let left = Infinity, right = -Infinity
        for (const run of line.runs) {
          if (run.end <= start || run.start >= end) continue
          left = Math.min(left, this.#before(run, start))
          right = Math.max(right, this.#before(run, end))
        }
        // The blanks at the end of a line are nothing to click on.
        right = Math.min(right, Math.max(line.width, left))
        if (right <= left) continue
        if (style === CUSTOM) {
          const side = Math.round(own.size * EMOJI_SIDE)
          const x = Math.round(left + (right - left - side) / 2)
          areas.push([i, x, Math.round(line.top + (lineHeight - side) / 2), side, side])
        } else {
          areas.push([i, Math.trunc(left), Math.trunc(line.top), Math.ceil(right - left), Math.ceil(lineHeight)])
        }
      }
    })
    return areas
  }

  #carets(text, { lines }, answer) {
    const stops = new Set(stopsOf(text))
    let row = 0
    for (let at = 0; at <= text.length; at++) {
      while (row + 1 < lines.length && at >= lines[row + 1].start) row += 1
      const line = lines[row]
      let x = line.full
      for (const run of line.runs) {
        if (at < run.end) {
          x = this.#before(run, at)
          break
        }
      }
      answer.u32(stops.has(at) ? Math.round(x) : -1).u32(Math.round(line.top))
    }
  }

  forget(body) {
    const ids = new Reader(body)
    while (!ids.isDone) this.stored.delete(ids.u32())
  }

  /// How large the letters of the emoji font are to be for a square of one pixel, and where they stand in it.
  #emojiShape() {
    if (!this.emoji) {
      this.ruler.font = `100px ${FAMILIES.emoji}`
      this.font = ""
      const seen = this.ruler.measureText("😀")
      const width = seen.actualBoundingBoxRight + seen.actualBoundingBoxLeft
      const height = seen.actualBoundingBoxAscent + seen.actualBoundingBoxDescent
      const scale = 0.94 / Math.max(width, height, 1)
      const middle = (seen.actualBoundingBoxAscent - seen.actualBoundingBoxDescent) / 2
      this.emoji = { size: scale * 100, down: 0.5 + middle * scale }
    }
    return this.emoji
  }

  /// Draws a text with its upper left corner at a place. The canvas has its alpha set already.
  draw(context, id, x, y, color, linkColor) {
    const text = this.stored.get(id)
    if (!text) return
    const { lines, own, base } = text
    for (const line of lines) {
      const foot = y + Math.round(line.top + base)
      for (const run of line.runs) {
        const { kind } = run.piece
        if (kind === "emoji") {
          this.#drawEmoji(context, own, run, x, foot, color)
          continue
        }
        if (kind !== "text") continue
        context.fillStyle = css(run.piece.bits & LINK ? linkColor : color)
        this.write(context, own, run, x + run.x, foot)
      }
    }
  }

  /// The letters of a run in the canvas's own colour.
  write(context, own, run, x, foot) {
    const { bits, font } = run.piece
    context.font = font
    const lift = bits & HIGH ? UP : bits & LOW ? DOWN : 0
    context.fillText(run.text, x, foot - own.size * LIFTED * lift)
    const thick = Math.max(1, Math.round(own.size / 14))
    if (bits & UNDERLINED) context.fillRect(x, foot + thick * 2, run.width, thick)
    if (bits & STRUCK) context.fillRect(x, foot - Math.round(own.size * 0.28), run.width, thick)
  }

  #drawEmoji(context, own, run, x, foot, color) {
    const { side, left, top } = this.boxOf(own, run, x, foot)
    this.writeEmoji(context, own, run, left, top, side, color)
  }

  /// Where an emoji of a line stands, and how large it is.
  boxOf(own, run, x, foot) {
    return { side: Math.round(own.size * EMOJI_SIDE), left: x + run.x, top: foot - Math.round(own.size * EMOJI_SIDE * 0.8) }
  }

  /// Whether an emoji is drawn by a picture that has come, and not by the phone's own.
  hasPicture(emoji, side) {
    return this.shelf.of(emoji, side) !== null
  }

  writeEmoji(context, own, run, left, top, side, color) {
    const picture = this.shelf.of(run.piece.text, side)
    if (picture) return context.drawImage(picture, Math.round(left), top, side, side)
    const { size, down } = this.#emojiShape()
    context.font = `${(size * side).toFixed(1)}px ${FAMILIES.emoji}`
    context.fillStyle = css((color | 0xff000000) >>> 0)
    context.textAlign = "center"
    context.fillText(run.piece.text, left + side / 2, top + down * side)
    context.textAlign = "left"
  }
}
