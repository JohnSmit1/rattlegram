// What stays on the phone: the sign-in, sealed with a key that no script can read out, the choices, and files from
// Telegram that would else be loaded again.

import { event } from "./wire.js"

/// Files take up no more than this unless the user says otherwise. The oldest go first.
const LIMIT = 256 << 20

const wait = (request) =>
  new Promise((done, failed) => {
    request.onsuccess = () => done(request.result)
    request.onerror = () => failed(request.error)
  })

const hex = (bytes) => Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("")

export class Store {
  static async open(name) {
    const store = new Store()
    store.last = Promise.resolve()
    const request = indexedDB.open(name, 1)
    request.onupgradeneeded = () => {
      request.result.createObjectStore("kept")
      const files = request.result.createObjectStore("files")
      files.createIndex("used", "used")
    }
    store.base = await wait(request)
    await store.#findKey()
    return store
  }

  async #findKey() {
    // Only a page that came by a safe way has these ciphers. Without them nothing that is secret is kept.
    if (!crypto.subtle) return
    this.key = await this.#read("key")
    if (this.key) return
    this.key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"])
    await this.#write("key", this.key)
  }

  #read(name) {
    return wait(this.base.transaction("kept").objectStore("kept").get(name))
  }

  #write(name, value) {
    return wait(this.base.transaction("kept", "readwrite").objectStore("kept").put(value, name))
  }

  async secret(name) {
    const kept = this.key && (await this.#read(name))
    if (!kept) return new Uint8Array()
    try {
      return new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: kept.iv }, this.key, kept.bytes))
    } catch {
      return new Uint8Array()
    }
  }

  /// Each waits for the one before, so that the newest is what stays.
  keepSecret(name, bytes) {
    if (!this.key) return
    this.last = this.last
      .then(async () => {
        const iv = crypto.getRandomValues(new Uint8Array(12))
        const sealed = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, this.key, bytes)
        await this.#write(name, { iv, bytes: new Uint8Array(sealed) })
      })
      .catch((error) => console.error("something wasn't kept", error))
  }

  // The files of secret chats, which the core has sealed itself.

  /// All of them, as `[name, bytes]`.
  async secretFiles() {
    const kept = this.base.transaction("kept").objectStore("kept")
    const range = IDBKeyRange.bound("secret/", "secret0", false, true)
    const [names, all] = await Promise.all([wait(kept.getAllKeys(range)), wait(kept.getAll(range))])
    return names.map((name, at) => [name.slice(7), all[at]])
  }

  /// Keeps one, or removes it if there is nothing in it. Done once it is on the disk.
  keepSecretFile(name, bytes) {
    const changed = this.base.transaction("kept", "readwrite", { durability: "strict" })
    const kept = changed.objectStore("kept")
    if (bytes.length) kept.put(bytes, "secret/" + name)
    else kept.delete("secret/" + name)
    return new Promise((done, failed) => {
      changed.oncomplete = done
      changed.onabort = () => failed(changed.error)
    })
  }

  /// Removes those whose names begin so, all of them with nothing.
  forgetSecretFiles(prefix) {
    const from = "secret/" + prefix
    const range = IDBKeyRange.bound(from, from + "\uffff")
    return wait(this.base.transaction("kept", "readwrite").objectStore("kept").delete(range))
  }

  async plain(name) {
    return (await this.#read(name)) ?? new Uint8Array()
  }

  keepPlain(name, bytes) {
    this.#write(name, bytes).catch((error) => console.error("a choice wasn't kept", error))
  }

  // Files from Telegram.

  async file(identity) {
    const key = hex(identity)
    const files = this.base.transaction("files", "readwrite").objectStore("files")
    const kept = await wait(files.get(key))
    if (!kept) return null
    // When it was used last says which go first. A day more or less is all the same.
    if (kept.used < Date.now() - 864e5) files.put({ ...kept, used: Date.now() }, key)
    return kept.bytes
  }

  keepFile(identity, bytes) {
    const files = this.base.transaction("files", "readwrite").objectStore("files")
    files.put({ bytes, used: Date.now() }, hex(identity))
    this.since = (this.since ?? 0) + bytes.length
    if (this.since > 16 << 20) {
      this.since = 0
      this.trim().catch(() => {})
    }
  }

  /// How much there is, after the oldest have gone if it was too much.
  async trim(limit = LIMIT) {
    const files = this.base.transaction("files", "readwrite").objectStore("files")
    let size = 0, count = 0
    const all = []
    await new Promise((done, failed) => {
      const walk = files.index("used").openCursor(null, "prev")
      walk.onerror = () => failed(walk.error)
      walk.onsuccess = () => {
        const cursor = walk.result
        if (!cursor) return done()
        size += cursor.value.bytes.length
        if (size > limit) {
          size -= cursor.value.bytes.length
          all.push(cursor.primaryKey)
        } else {
          count += 1
        }
        cursor.continue()
      }
    })
    all.forEach((key) => files.delete(key))
    return { size, count }
  }

  async settings(what, value, batch) {
    if (what === 2 || what === 3) {
      await wait(this.base.transaction("files", "readwrite").objectStore("files").clear())
      if (what === 3) return
    }
    const { size, count } = await this.trim()
    batch.event(event.CACHE_STATE, (out) => out.u64(size).u64(LIMIT).u32(count))
  }
}
