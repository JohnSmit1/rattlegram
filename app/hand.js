// Fingers, the mouse and the keyboard, as the core knows them.

import { event } from "./wire.js"

const MOVE = 0, DOWN = 1, UP = 2, LEAVE = 3, RIGHT_DOWN = 4, DOUBLE = 5, SLID_UP = 8, STOPPED = 9
const SHIFT = 1, CTRL = 2, ALT = 4
const KEY = { BACK: 8, ENTER: 13, ESCAPE: 27 }

/// In points: so far a finger may go before it isn't a tap.
const SLOP = 8
/// So far one that has held something goes before it is about what came of that.
const SLIDES = 12
/// In points in a millisecond.
const CREEPS = 0.06
/// Kinds of keyboards, as core/src/ui/phone.rs has them.
const NONE = 0, MESSAGE = 1, LINE = 2, NUMBER = 3, CODE = 4, SECRET = 5, MAIL = 6, FIND = 7, LINK = 8, DIGITS = 9, NAME = 10
/// Added to a kind, for what the return key says.
const NEXT = 0x100, DONE = 0x200
const HOLD_MS = 320, DOUBLE_MS = 300, DOUBLE_NEAR = 28
/// How much of its speed what was thrown keeps after each millisecond, as on an iPhone.
const KEEPS = 0.998
/// How what is under a finger moves: see `pan` in core/src/bridge.rs.
const HELD = 0, THROWN = 1, LEFT = 2
/// What is always before the caret in the hidden field, so that deleting is noticed in an empty one too.
const FILL = "\n\n\n\n"
/// So much of what stands before the caret has to be in it too, or the keyboard would know too little of it.
const ENOUGH = 24

const keysOf = (e) => (e.shiftKey ? SHIFT : 0) | (e.ctrlKey || e.metaKey ? CTRL : 0) | (e.altKey ? ALT : 0)

export class Hand {
  /// `say` has the core take the events at once, while the browser still knows that the user did something.
  constructor(canvas, batch, say) {
    Object.assign(this, { canvas, batch, say })
    this.touch = null
    this.fling = null
    this.tapped = null
    this.caret = null
    this.keys = NONE
    /// Whether the core says itself when the keyboard is wanted.
    this.isTold = false
    /// What the core says stands before the caret.
    this.before = ""
    /// Where the core's part of the canvas begins: see `RIMS`.
    this.origin = [0, 0]
    /// Between these heights a finger moves what is there every way, and nothing scrolls.
    this.grab = [0, 0]
    // A finger that comes down there presses what is there at once, and holds it: the left, the top, the width, the height.
    this.press = [0, 0, 0, 0]
    // Another such place, of what floats over the page.
    this.pressToo = [0, 0, 0, 0]
    // A ring where it does the same: its middle, and how far out and in it reaches.
    this.ring = [0, 0, 0, 0]
    this.#listenTouch()
    this.#listenMouse()
    this.#listenKeys()
  }

  /// Whether the keyboard of the phone is there, or could be.
  get isOpen() {
    return document.activeElement === this.field
  }

  /// Whether the user is at something that a new start would take away.
  get isBusy() {
    return this.touch !== null || this.fling !== null || this.isOpen || this.known !== FILL + this.before
  }

  get #scale() {
    return this.canvas.width / this.canvas.clientWidth
  }

  #place(e) {
    const area = this.canvas.getBoundingClientRect()
    const [left, top] = this.origin
    return [Math.round((e.clientX - area.left) * this.#scale) - left, Math.round((e.clientY - area.top) * this.#scale) - top]
  }

  #pointer(action, [x, y], keys = 0) {
    this.batch.numbers(event.POINTER, action, x, y, keys)
  }

  // Fingers.

  #listenTouch() {
    const { canvas } = this
    const options = { passive: false }
    canvas.addEventListener("touchstart", (e) => {
      e.preventDefault()
      if (e.touches.length > 1) return this.#pinchStart(e)
      this.#touchStart(e.changedTouches[0])
    }, options)
    canvas.addEventListener("touchmove", (e) => {
      e.preventDefault()
      if (this.pinch) return this.#pinchMove(e)
      const touch = [...e.changedTouches].find((one) => one.identifier === this.touch?.id)
      if (touch) this.#touchMove(touch)
    }, options)
    const end = (isCancelled) => (e) => {
      e.preventDefault()
      if (this.pinch) {
        if (e.touches.length < 2) {
          if (this.pinch.last) {
            const [a, b] = this.pinch.last
            this.#twoFingers(2, a, b)
            // What they held is let go of where they were.
            const middle = this.#place({ clientX: (a.clientX + b.clientX) / 2, clientY: (a.clientY + b.clientY) / 2 })
            this.#pointer(UP, middle)
            this.#leave(middle)
          }
          this.pinch = null
        }
        this.touch = null
        return
      }
      const touch = [...e.changedTouches].find((one) => one.identifier === this.touch?.id)
      if (touch) this.#touchEnd(touch, isCancelled)
    }
    canvas.addEventListener("touchend", end(false), options)
    canvas.addEventListener("touchcancel", end(true), options)
  }

  #touchStart(e) {
    clearTimeout(this.leaving)
    const at = this.#place(e), now = performance.now()
    // What only creeps seems to rest already: a touch there presses what it touches.
    const wasFlying = this.fling !== null && Math.abs(this.fling.speed) > CREEPS * this.#scale
    this.fling = null
    this.touch = {
      id: e.identifier, start: at, at, kind: wasFlying ? "stopped" : "tap", begun: now,
      moves: [[now, at[1]]],
    }
    const touch = this.touch
    const isIn = ([left, top, wide, high]) => at[0] >= left && at[0] < left + wide && at[1] >= top && at[1] < top + high
    const isRound = ([x, y, out, inside]) => {
      const far = Math.hypot(at[0] - x, at[1] - y)
      return out > 0 && far <= out && far >= inside
    }
    if (!wasFlying && (isIn(this.press) || isIn(this.pressToo) || isRound(this.ring))) {
      touch.kind = "drag"
      this.#pointer(MOVE, at)
      this.#pointer(DOWN, at)
      this.say()
      return
    }
    // What is under the finger lights up, but not when it only begins to scroll.
    touch.light = setTimeout(() => {
      if (this.touch !== touch || touch.kind !== "tap") return
      this.#pointer(MOVE, touch.start)
      this.say()
    }, 60)
    const began = performance.now()
    const hold = (due) => {
      if (this.touch !== touch || (touch.kind !== "tap" && touch.kind !== "stopped")) return
      // While the page was busy the finger may have gone, and its event waits behind this one.
      const now = performance.now()
      if (now - began > due + 40) return void (touch.hold = setTimeout(() => hold(now - began + 60), 60))
      touch.kind = "held"
      navigator.vibrate?.(8)
      this.#pointer(MOVE, touch.start)
      this.#pointer(RIGHT_DOWN, touch.start)
      this.say()
    }
    touch.hold = setTimeout(() => hold(HOLD_MS), HOLD_MS)
  }

  #touchMove(e) {
    const { touch } = this
    const at = this.#place(e), now = performance.now(), scale = this.#scale
    const [dx, dy] = [at[0] - touch.start[0], at[1] - touch.start[1]]
    if (touch.kind === "tap" || touch.kind === "stopped") {
      const way = Math.hypot(dx, dy), aside = Math.abs(dx), along = Math.abs(dy)
      if (way < SLOP * scale) return
      clearTimeout(touch.light)
      clearTimeout(touch.hold)
      const isGrabbed = touch.start[1] >= this.grab[0] && touch.start[1] < this.grab[1]
      // Nobody can say yet whether it goes to the side or along what scrolls: see ios/src/hand.rs.
      const isClear = aside > along * 2 || along > aside * 2
      if (!isGrabbed && !isClear && way < SLOP * 2 * scale) return
      if (isGrabbed || aside > along * 1.4) {
        touch.kind = "drag"
      } else {
        touch.kind = "scroll"
        // The slop isn't made up for at once, or what is scrolled would jump.
        touch.at = at
      }
      if (touch.kind === "drag") {
        this.#pointer(MOVE, touch.start)
        this.#pointer(DOWN, touch.start)
      } else {
        this.#pointer(LEAVE, touch.start)
      }
    }
    // One that has held something goes on to what came of that.
    if (touch.kind === "held" && Math.hypot(dx, dy) >= SLIDES * scale) touch.kind = "slid"
    if (touch.kind === "scroll") {
      const by = at[1] - touch.at[1]
      touch.at = at
      touch.moves.push([now, at[1]])
      while (touch.moves.length > 2 && now - touch.moves[0][0] > 90) touch.moves.shift()
      if (by) this.#pan(touch.start, by)
    } else if (touch.kind === "drag" || touch.kind === "slid") {
      touch.at = at
      this.#pointer(MOVE, at)
      this.say(true)
    }
    touch.last = at
  }

  #touchEnd(e, isCancelled) {
    const { touch } = this
    this.touch = null
    clearTimeout(touch.light)
    clearTimeout(touch.hold)
    const at = this.#place(e), now = performance.now(), scale = this.#scale
    if (touch.kind === "drag") {
      this.#pointer(isCancelled ? LEAVE : UP, at)
      if (!isCancelled) this.#pointer(LEAVE, at)
    } else if (touch.kind === "slid") {
      this.#pointer(isCancelled ? LEAVE : SLID_UP, at)
    } else if (touch.kind === "scroll") {
      this.batch.numbers(event.PAN, ...touch.start, 0, LEFT)
      const [first, last] = [touch.moves[0], touch.moves[touch.moves.length - 1]]
      const passed = last[0] - first[0]
      const speed = passed > 0 && now - last[0] < 60 ? (last[1] - first[1]) / passed : 0
      if (!isCancelled && Math.abs(speed) > 0.12 * scale) this.fling = { place: touch.start, speed, last: now, rest: 0 }
    } else if (touch.kind === "tap" && !isCancelled) {
      const again = this.tapped && now - this.tapped.when < DOUBLE_MS && Math.hypot(at[0] - this.tapped.at[0], at[1] - this.tapped.at[1]) < DOUBLE_NEAR * scale
      this.tapped = again ? null : { when: now, at: touch.start }
      const place = again ? (this.lastTap ?? touch.start) : touch.start
      this.lastTap = place
      this.#pointer(MOVE, place)
      this.#pointer(again ? DOUBLE : DOWN, place)
      this.#pointer(UP, place)
      this.say()
      this.#followField(place)
      this.#leave(place)
      return
    } else {
      // It only stopped what was going, unless it is on what floats over that: the core knows.
      if (touch.kind === "stopped" && !isCancelled) this.#pointer(STOPPED, touch.start)
      this.#leave(at)
    }
    this.say()
    // Nothing else may ask for the frames in which it goes on.
    if (this.fling) this.say(true)
  }

  /// A finger that has gone is over nothing any more. What it lit fades a moment later.
  #leave(at) {
    clearTimeout(this.leaving)
    this.leaving = setTimeout(() => {
      this.#pointer(LEAVE, at)
      this.say()
    }, 90)
  }

  #pan([x, y], by) {
    this.batch.numbers(event.PAN, x, y, by, HELD)
    this.say(true)
  }

  /// What was thrown goes on by itself. Tells whether it still does.
  tick(now) {
    const { fling } = this
    this.thrown = 0
    if (!fling) return false
    const passed = Math.min(now - fling.last, 50)
    if (passed <= 0) return true
    fling.last = now
    const slowed = Math.pow(KEEPS, passed)
    // The way that it goes while its speed falls.
    const way = fling.rest + (fling.speed * (slowed - 1)) / Math.log(KEEPS)
    const by = Math.trunc(way)
    fling.rest = way - by
    fling.speed *= slowed
    if (Math.abs(fling.speed) < 0.018 * this.#scale) this.fling = null
    if (by) this.batch.numbers(event.PAN, ...fling.place, by, THROWN)
    this.thrown = by
    return true
  }

  /// The core has let go of what the finger pulled: it scrolls from where it is now.
  scrolls() {
    const { touch } = this
    if (touch?.kind !== "drag") return
    touch.kind = "scroll"
    touch.moves = [[performance.now(), touch.at[1]]]
  }

  #twoFingers(action, a, b) {
    this.batch.numbers(event.TWO, action, ...this.#place(a), ...this.#place(b))
    this.say(true)
  }

  #pinchStart(e) {
    // Beside one that scrolls a second finger means nothing.
    if (this.two && this.touch?.kind === "scroll") return
    clearTimeout(this.touch?.light)
    clearTimeout(this.touch?.hold)
    this.touch = null
    this.fling = null
    const [a, b] = e.touches
    if (this.two) {
      this.pinch = { last: [a, b] }
      return this.#twoFingers(0, a, b)
    }
    this.pinch = { apart: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) }
  }

  /// Two fingers do what the wheel does with Ctrl, which makes a photo larger.
  #pinchMove(e) {
    if (e.touches.length < 2) return
    const [a, b] = e.touches
    if (this.pinch.last) {
      this.pinch.last = [a, b]
      return this.#twoFingers(1, a, b)
    }
    const apart = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)
    const steps = Math.log(apart / this.pinch.apart) * 600
    if (Math.abs(steps) < 6) return
    this.pinch.apart = apart
    const [x, y] = this.#place({ clientX: (a.clientX + b.clientX) / 2, clientY: (a.clientY + b.clientY) / 2 })
    this.batch.numbers(event.WHEEL, x, y, Math.round(steps), CTRL)
    this.say(true)
  }

  // The mouse, for a computer's browser.

  #listenMouse() {
    const { canvas } = this
    canvas.addEventListener("mousemove", (e) => {
      this.#pointer(MOVE, this.#place(e), keysOf(e))
      this.say(true)
    })
    canvas.addEventListener("mousedown", (e) => {
      e.preventDefault()
      const at = this.#place(e)
      if (e.button === 0) {
        this.#pointer(e.detail % 2 === 0 ? DOUBLE : DOWN, at, keysOf(e))
        this.say()
        this.#followField(at)
      }
    })
    canvas.addEventListener("contextmenu", (e) => {
      e.preventDefault()
      this.#pointer(RIGHT_DOWN, this.#place(e), keysOf(e))
      this.say()
    })
    addEventListener("mouseup", (e) => {
      if (e.button !== 0) return
      this.#pointer(UP, this.#place(e), keysOf(e))
      this.say()
    })
    canvas.addEventListener("mouseleave", (e) => {
      this.#pointer(LEAVE, this.#place(e))
      this.say()
    })
    canvas.addEventListener("wheel", (e) => {
      e.preventDefault()
      const lines = e.deltaMode === 1 ? 40 : e.deltaMode === 2 ? 400 : 1
      const [x, y] = this.#place(e)
      this.batch.numbers(event.WHEEL, x, y, Math.round(-e.deltaY * lines * 1.2), keysOf(e))
      this.say(true)
    }, { passive: false })
  }

  // The keyboard.

  #listenKeys() {
    const field = (this.field = document.createElement("textarea"))
    field.id = "field"
    field.autocapitalize = "sentences"
    field.autocomplete = "off"
    field.setAttribute("autocorrect", "on")
    field.enterKeyHint = "enter"
    field.spellcheck = false
    field.tabIndex = -1
    field.setAttribute("aria-label", "Сообщение")
    document.body.append(field)
    this.#refill()
    field.addEventListener("input", (e) => this.#typed(e))
    // The system has a button of its own that puts the keyboard away.
    field.addEventListener("blur", () => {
      if (!this.isTold || this.keys === NONE || document.hidden) return
      this.keys = NONE
      this.batch.event(event.KEYS_GONE)
      this.say()
    })
    field.addEventListener("compositionend", () => {
      this.isComposing = false
      queueMicrotask(() => this.#tidy())
    })
    field.addEventListener("paste", (e) => {
      e.preventDefault()
      const files = [...e.clipboardData.files]
      if (files.length) return this.onfiles?.(files)
      const text = e.clipboardData.getData("text/plain")
      if (text) this.batch.event(event.TEXT, (out) => out.raw(new TextEncoder().encode(text)))
      this.say()
    })
    addEventListener("keydown", (e) => {
      // A composition is the field's own affair, and so are letters and deleting, which come as what was typed.
      if (e.isComposing || e.keyCode === 229) return
      const keys = keysOf(e)
      const isTyped = e.key.length === 1 && !(keys & CTRL)
      const isDeleting = e.keyCode === KEY.BACK && !keys
      if ((isTyped || isDeleting) && document.activeElement === field) return
      if (isTyped) {
        // Nobody has touched a field yet, so the letter goes there by itself.
        this.batch.event(event.TEXT, (out) => out.raw(new TextEncoder().encode(e.key)))
        this.say()
        field.focus({ preventScroll: true })
        return e.preventDefault()
      }
      if ([16, 17, 18, 91, 93].includes(e.keyCode)) return
      // The browser's own: pasting comes as an event, and reloading and its tools are the user's.
      if (keys & CTRL && (e.key === "v" || e.code === "KeyV" || e.code === "KeyR" || (keys & SHIFT && e.code === "KeyI"))) return
      if (e.keyCode >= 112 && e.keyCode <= 123) return
      e.preventDefault()
      this.#key(e.keyCode, keys)
    })
  }

  #key(code, keys = 0) {
    this.batch.numbers(event.KEY, code, keys)
    this.say()
  }

  /// The keyboard comes up when a field was touched, and goes when nothing is written in any more.
  #followField([x, y]) {
    if (this.isTold) return
    const { caret, field } = this
    const scale = this.#scale
    if (!caret) {
      if (this.isOpen) field.blur()
      return
    }
    const isNear = y > caret.y - 26 * scale && y < caret.y + caret.height + 26 * scale
    if (isNear) {
      this.#refill()
      field.focus({ preventScroll: true })
    }
  }

  /// The core wants the keyboard for a kind of field, or wants it gone. It says so while the finger is still known.
  setKeys(said) {
    const what = said & 0xff, ends = said & ~0xff
    this.isTold = true
    this.keys = what
    this.before = ""
    if (what === NONE) return this.field.blur()
    // What signs in is no text: nothing mends it, and the browser offers what it knows to be meant.
    const isText = what === MESSAGE || what === LINE, isFind = what === FIND
    this.field.inputMode = { [NUMBER]: "tel", [CODE]: "numeric", [MAIL]: "email", [LINK]: "url", [DIGITS]: "numeric" }[what] ?? "text"
    this.field.autocomplete = { [NUMBER]: "tel", [CODE]: "one-time-code", [SECRET]: "current-password", [MAIL]: "email" }[what] ?? "off"
    this.field.autocapitalize = isText ? "sentences" : what === NAME ? "words" : "none"
    this.field.setAttribute("autocorrect", isText ? "on" : "off")
    this.field.enterKeyHint = what === MESSAGE ? "enter" : isFind ? "search" : { [NEXT]: "next", [DONE]: "done" }[ends] ?? "go"
    this.#refill()
    this.field.focus({ preventScroll: true })
  }

  /// Where typing goes, or nowhere with no height.
  setCaret(x, y, height) {
    this.caret = height > 0 ? { x, y, height } : null
    if (!this.caret) {
      if (this.isOpen && !this.isTold) this.field.blur()
      return
    }
    const scale = this.#scale
    const area = this.canvas.getBoundingClientRect()
    x += this.origin[0]
    y += this.origin[1]
    // An iPhone pushes the page up to show a field that its keyboard would cover, so the hidden one stays above that.
    const top = matchMedia("(pointer: coarse)").matches ? Math.min(y / scale, 180) : y / scale
    this.field.style.transform = `translate(${area.left + x / scale}px, ${area.top + top}px)`
  }

  /// What stands before the core's caret. The keyboard goes by it: where a sentence begins, and which word it may mend.
  setBefore(text) {
    this.before = text
    const { known } = this
    const mine = known.slice(FILL.length)
    const both = Math.min(mine.length, text.length)
    const isSame = known.startsWith(FILL) && (!both || mine.slice(-both) === text.slice(-both))
    if (!isSame || both < Math.min(text.length, ENOUGH) || (!text && mine)) this.#refill()
  }

  /// The hidden field holds what stands before the caret, and nothing else. Letters that are still put together are left alone.
  #refill() {
    if (this.isComposing) return
    this.field.value = this.known = FILL + this.before
    this.field.setSelectionRange(this.known.length, this.known.length)
  }

  #tidy() {
    if (this.field.value.length > 600 || !this.field.value.startsWith(FILL)) this.#refill()
  }

  /// What a phone's keyboard has done is found by what the field holds now: it may have put another word in the place of one.
  #typed(e) {
    const { field, batch } = this
    const [old, now] = [this.known, field.value]
    let same = 0
    const most = Math.min(old.length, now.length)
    while (same < most && old[same] === now[same]) same += 1
    // Not within a letter of two units.
    if (same && same < old.length && /[\ud800-\udbff]/.test(old[same - 1])) same -= 1
    // A letter to the eye may have several units, so these are counted, and not keys.
    if (same < old.length) batch.numbers(event.ERASE, old.length - same)
    const lines = now.slice(same).split("\n")
    lines.forEach((line, i) => {
      // In a message it begins a line, which the button sends. In another field it says that this is all.
      if (i) batch.numbers(event.KEY, KEY.ENTER, this.keys === MESSAGE || !this.isTold ? SHIFT : 0)
      if (line) batch.event(event.TEXT, (out) => out.raw(new TextEncoder().encode(line)))
    })
    this.known = now
    this.isComposing = e.isComposing
    this.say()
    if (!e.isComposing) this.#tidy()
  }
}
