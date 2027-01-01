// «Прочитать вслух»: the browser reads the words that the core gives in the voice of their language, and says which word is heard. Only
// voices of the device itself read: those of a network would send the words to whoever has made them.

const DONE = 0, SAYING = 1, FAILED = 2
/// How long the browser may take to find its voices.
const VOICES_MS = 1500
/// Whose letters are of one language, or nearly so.
const LETTERS = [
  ["ja", /[\p{sc=Hiragana}\p{sc=Katakana}]/gu], ["zh", /\p{sc=Han}/gu], ["ko", /\p{sc=Hangul}/gu], ["ar", /\p{sc=Arabic}/gu],
  ["he", /\p{sc=Hebrew}/gu], ["el", /\p{sc=Greek}/gu], ["ka", /\p{sc=Georgian}/gu], ["hy", /\p{sc=Armenian}/gu],
  ["hi", /\p{sc=Devanagari}/gu], ["th", /\p{sc=Thai}/gu], ["ru", /\p{sc=Cyrillic}/gu], ["", /\p{sc=Latin}/gu],
]

/// The language of the words by their letters. Those of Latin ones are taken for the reader's own, or for English.
export function languageOf(text, languages = navigator.languages ?? [navigator.language]) {
  const start = text.slice(0, 400)
  const counts = LETTERS.map(([language, letters]) => [language, start.match(letters)?.length ?? 0])
  const [language, count] = counts.reduce((most, one) => (one[1] > most[1] ? one : most))
  if (language === "ru") return /[іїєґ]/i.test(start) ? "uk" : /ў/i.test(start) ? "be" : "ru"
  if (language && count) return language
  const isLatin = (one) => !LETTERS.some(([other]) => other && one.startsWith(other)) && !/^(uk|be|bg|sr|mk|kk|ky|mn|tg|fa|ur)\b/i.test(one)
  return (count && languages.find(isLatin)) || "en"
}

/// The end of the word that begins there, for a browser that says only where it does.
function wordAt(text, start) {
  return text.slice(start).match(/^\S+/)?.[0].length ?? 0
}

export class Speech {
  static get isThere() {
    return "speechSynthesis" in globalThis && typeof SpeechSynthesisUtterance === "function"
  }

  /// `tell(number, state, start, length)` says how it stands.
  constructor(tell) {
    this.tell = tell
    this.now = null
    // Some browsers look for them only once they are asked.
    speechSynthesis.getVoices()
  }

  #voices() {
    const all = speechSynthesis.getVoices()
    if (all.length) return Promise.resolve(all)
    return new Promise((done) => {
      const finish = () => done(speechSynthesis.getVoices())
      speechSynthesis.addEventListener("voiceschanged", finish, { once: true })
      setTimeout(finish, VOICES_MS)
    })
  }

  /// No words stop what is read.
  async read(number, text) {
    // The one before says nothing more.
    this.now = null
    speechSynthesis.cancel()
    if (!text) return
    const now = (this.now = { number, utterance: new SpeechSynthesisUtterance(text) })
    const over = (state) => {
      if (this.now !== now) return
      this.now = null
      this.tell(number, state, 0, 0)
    }
    const language = languageOf(text)
    const isOf = (voice) => voice.localService && voice.lang.toLowerCase().replace("_", "-").startsWith(language.toLowerCase().split("-")[0])
    const voices = (await this.#voices()).filter(isOf)
    if (this.now !== now) return
    const voice = voices.find((one) => one.lang.toLowerCase() === language.toLowerCase()) ?? voices.find((one) => one.default) ?? voices[0]
    if (!voice) return over(FAILED)
    const { utterance } = now
    Object.assign(utterance, { voice, lang: voice.lang })
    utterance.onboundary = ({ name, charIndex, charLength }) => {
      if (this.now === now && (!name || name === "word")) this.tell(number, SAYING, charIndex, charLength || wordAt(text, charIndex))
    }
    utterance.onend = () => over(DONE)
    utterance.onerror = ({ error }) => over(error === "canceled" || error === "interrupted" ? DONE : FAILED)
    speechSynthesis.speak(utterance)
  }
}
