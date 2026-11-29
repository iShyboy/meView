/**
 * Opens archives and hands out their files on demand, with a memory cache.
 *
 * - Only the file list is read when an archive is opened.
 * - Files are extracted when the viewer (or the thumbnail panel) asks for them.
 * - Recently used files stay in an LRU memory cache (size set by the user).
 * - Files too big for the cache are extracted to a temp folder and streamed.
 * - Solid archives (common for CBR/CB7) are unpacked once in the background,
 *   because pulling single files out of them means decompressing everything
 *   before that file each time.
 */
import { app } from "electron"
import { join, basename } from "path"
import { promises as fsp, statSync, readdirSync, rmSync, mkdirSync } from "fs"

import * as SevenZip from "./SevenZip.js"
import { ZipReader } from "./ZipReader.js"

const MB = 1024 * 1024
const ZIP_EXT = /\.(zip|cbz)$/i
export const ARCHIVE_EXT = /\.(zip|cbz|rar|cbr|7z|cb7|tar|cbt)$/i

class LruCache {
  constructor(limit) {
    this.limit = limit
    this.size = 0
    this.map = new Map()
  }

  get(key) {
    let buf = this.map.get(key)
    if (buf) {
      // re-insert to mark as most recently used
      this.map.delete(key)
      this.map.set(key, buf)
    }
    return buf
  }

  /** Like get(), but without marking it as recently used */
  peek(key) {
    return this.map.get(key)
  }

  has(key) {
    return this.map.has(key)
  }

  set(key, buf) {
    if (buf.length > this.limit) {
      return
    }
    this.delete(key)
    this.map.set(key, buf)
    this.size += buf.length
    this._evict()
  }

  delete(key) {
    let old = this.map.get(key)
    if (old) {
      this.size -= old.length
      this.map.delete(key)
    }
  }

  deleteWhere(fn) {
    for (let key of [...this.map.keys()]) {
      if (fn(key)) {
        this.delete(key)
      }
    }
  }

  setLimit(limit) {
    this.limit = limit
    this._evict()
  }

  _evict() {
    for (let key of this.map.keys()) {
      if (this.size <= this.limit) {
        break
      }
      this.delete(key)
    }
  }
}

/** Runs at most `max` extraction jobs at once; viewer requests go before thumbnails. */
class JobQueue {
  constructor(max) {
    this.max = max
    this.running = 0
    this.high = []
    this.low = []
  }

  run(fn, priority = "high") {
    return new Promise((resolve, reject) => {
      ;(priority === "low" ? this.low : this.high).push({ fn, resolve, reject })
      this._next()
    })
  }

  _next() {
    while (this.running < this.max) {
      let job = this.high.shift() || this.low.shift()
      if (!job) {
        return
      }
      this.running++
      Promise.resolve()
        .then(job.fn)
        .then(job.resolve, job.reject)
        .finally(() => {
          this.running--
          this._next()
        })
    }
  }
}

function tempRoot() {
  return app.getPath("temp")
}

function processAlive(pid) {
  try {
    process.kill(pid, 0)
    return true
  } catch (err) {
    return err.code === "EPERM"
  }
}

/** Removes temp folders left behind by meView instances that crashed. */
export function cleanupStaleTempDirs() {
  let root = tempRoot()
  let dirs
  try {
    dirs = readdirSync(root)
  } catch (err) {
    return
  }
  for (let dir of dirs) {
    let m = /^meview-(\d+)-\d+$/.exec(dir)
    if (m && parseInt(m[1], 10) !== process.pid && !processAlive(parseInt(m[1], 10))) {
      try {
        rmSync(join(root, dir), { recursive: true, force: true })
      } catch (err) {
        // in use or already gone
      }
    }
  }
}

class ArchiveSession {
  constructor(service, id, file) {
    this.service = service
    this.id = id
    this.file = file
    this.zip = null
    this.entries = new Map()
    this.solid = false
    this.type = ""
    this.tempDir = null
    this.onDisk = new Map() // name -> file path of fully extracted files
    this.inflight = new Map()
    this.background = null
    this.closed = false
  }

  async open() {
    let listing = null
    if (ZIP_EXT.test(this.file)) {
      let reader = new ZipReader(this.file)
      try {
        listing = await reader.list()
        this.zip = reader
      } catch (err) {
        reader.close()
        if (err.code === "ENCRYPTED") {
          throw err
        }
        // not a valid zip (e.g. a renamed RAR): let 7-Zip try
        listing = null
      }
    }
    if (!listing) {
      listing = await SevenZip.list(this.file)
    }
    this.type = listing.type
    this.solid = !this.zip && listing.solid
    for (let entry of listing.entries) {
      this.entries.set(entry.name, entry)
    }
    if (this.solid && this.entries.size) {
      this._startBackgroundExtraction()
    }
    return {
      id: this.id,
      type: this.type,
      solid: this.solid,
      entries: listing.entries.map((e) => ({ name: e.name, size: e.size }))
    }
  }

  _ensureTempDir() {
    if (!this.tempDir) {
      this.tempDir = join(tempRoot(), `meview-${process.pid}-${this.id}`)
      mkdirSync(this.tempDir, { recursive: true })
    }
    return this.tempDir
  }

  _startBackgroundExtraction() {
    let dir = join(this._ensureTempDir(), "all")
    mkdirSync(dir, { recursive: true })
    let bg = {
      dir,
      done: new Set(),
      current: null,
      finished: false,
      failed: false,
      waiters: new Map()
    }
    let complete = (name) => {
      if (name === null) {
        return
      }
      bg.done.add(name)
      let waiting = bg.waiters.get(name)
      if (waiting) {
        bg.waiters.delete(name)
        waiting.forEach((w) => w.resolve())
      }
    }
    let job = SevenZip.extractAll(this.file, dir, (name) => {
      // 7-Zip announces a file when it starts writing it,
      // so the previous one is now complete
      complete(bg.current)
      bg.current = name
    })
    bg.kill = job.kill
    job.promise.then(
      () => {
        complete(bg.current)
        bg.current = null
        bg.finished = true
        // anything still waiting was not produced (e.g. renamed on disk): fall back
        for (let [, waiting] of bg.waiters) {
          waiting.forEach((w) => w.resolve())
        }
        bg.waiters.clear()
      },
      (err) => {
        bg.failed = true
        bg.finished = true
        for (let [, waiting] of bg.waiters) {
          waiting.forEach((w) => w.resolve())
        }
        bg.waiters.clear()
        if (err.code !== "CANCELLED") {
          console.error("background extraction failed:", err.message)
        }
      }
    )
    this.background = bg
  }

  _waitForBackground(name) {
    let bg = this.background
    if (!bg || bg.finished || bg.done.has(name)) {
      return Promise.resolve()
    }
    return new Promise((resolve) => {
      if (!bg.waiters.has(name)) {
        bg.waiters.set(name, [])
      }
      bg.waiters.get(name).push({ resolve })
    })
  }

  _backgroundFile(name) {
    let bg = this.background
    if (!bg || bg.failed || !bg.done.has(name)) {
      return null
    }
    let p = join(bg.dir, ...name.split("/"))
    try {
      let st = statSync(p)
      let entry = this.entries.get(name)
      if (st.isFile() && (!entry || st.size === entry.size)) {
        return p
      }
    } catch (err) {
      // not there (name changed on disk) -> caller falls back
    }
    return null
  }

  _key(name) {
    return `${this.id}\u0000${name}`
  }

  isCached(name) {
    return this.service.cache.has(this._key(name)) || this.onDisk.has(name)
  }

  /**
   * @returns {Promise<{buffer?: Buffer, path?: string, size: number}>}
   */
  async get(name, { cache = true, priority = "high", ifCached = false } = {}) {
    if (this.closed) {
      throw Object.assign(new Error("Archive closed"), { code: "CLOSED" })
    }
    let entry = this.entries.get(name)
    if (!entry) {
      throw Object.assign(new Error("File not found in archive"), { code: "NOTFOUND" })
    }
    let key = this._key(name)
    // thumbnails (cache: false) must not reorder the cache
    let hit = cache ? this.service.cache.get(key) : this.service.cache.peek(key)
    if (hit) {
      return { buffer: hit, size: hit.length }
    }
    if (this.onDisk.has(name)) {
      return this._fromDisk(name, this.onDisk.get(name), cache)
    }
    if (ifCached) {
      let bgFile = this._backgroundFile(name)
      if (bgFile) {
        return this._fromDisk(name, bgFile, cache)
      }
      throw Object.assign(new Error("Not cached"), { code: "NOTCACHED" })
    }
    // one extraction per file: a thumbnail and the viewer asking for the same
    // file share it (and write the same temp file only once)
    let flight = this.inflight.get(name)
    if (flight) {
      if (cache) {
        flight.cache = true
      }
      return flight.promise
    }
    flight = { cache, promise: null }
    flight.promise = this._load(entry, () => flight.cache, priority).finally(() => {
      this.inflight.delete(name)
    })
    this.inflight.set(name, flight)
    return flight.promise
  }

  _closedError() {
    return Object.assign(new Error("Archive closed"), { code: "CLOSED" })
  }

  async _fromDisk(name, path, cache) {
    let entry = this.entries.get(name)
    let size = entry ? entry.size : statSync(path).size
    if (size <= this.service.bigFileThreshold) {
      let buffer = await fsp.readFile(path)
      if (cache && !this.closed) {
        this.service.cache.set(this._key(name), buffer)
      }
      return { buffer, size: buffer.length }
    }
    return { path, size }
  }

  /** @param {() => boolean} wantCache asked at the end, a later caller may want it cached */
  async _load(entry, wantCache, priority) {
    if (this.background) {
      await this._waitForBackground(entry.name)
      if (this.closed) {
        throw Object.assign(new Error("Archive closed"), { code: "CLOSED" })
      }
      let bgFile = this._backgroundFile(entry.name)
      if (bgFile) {
        return this._fromDisk(entry.name, bgFile, wantCache())
      }
    }
    let queue = this.service.queue
    // a job may wait in the queue while the archive gets closed
    let job = (fn) => () => (this.closed ? Promise.reject(this._closedError()) : fn())
    if (entry.size > this.service.bigFileThreshold) {
      let dir = join(this._ensureTempDir(), "big")
      mkdirSync(dir, { recursive: true })
      let out = join(dir, `${entry.index}${extOf(entry.name)}`)
      await queue.run(job(() => this._extractToFile(entry, out)), priority)
      if (this.closed) {
        throw Object.assign(new Error("Archive closed"), { code: "CLOSED" })
      }
      this.onDisk.set(entry.name, out)
      return { path: out, size: entry.size }
    }
    let buffer = await queue.run(job(() => this._extractToBuffer(entry)), priority)
    if (wantCache() && !this.closed) {
      this.service.cache.set(this._key(entry.name), buffer)
    }
    return { buffer, size: buffer.length }
  }

  async _extractToBuffer(entry) {
    if (this.zip) {
      try {
        return await this.zip.extractToBuffer(entry.raw)
      } catch (err) {
        if (err.code !== "UNSUPPORTED_ENTRY") {
          throw err
        }
        // unusual compression method: 7-Zip knows more of them
      }
    }
    let buffer = await SevenZip.extractToBuffer(this.file, this._sevenZipName(entry))
    if (buffer.length !== entry.size) {
      throw Object.assign(new Error("Could not extract file from archive"), { code: "FAILED" })
    }
    return buffer
  }

  _sevenZipName(entry) {
    // zip entries keep their raw bytes as key; 7-Zip wants the decoded name
    return this.zip ? entry.name : entry.raw
  }

  async _extractToFile(entry, out) {
    if (this.zip) {
      try {
        return await this.zip.extractToFile(entry.raw, out)
      } catch (err) {
        if (err.code !== "UNSUPPORTED_ENTRY") {
          throw err
        }
      }
    }
    await SevenZip.extractToFile(this.file, this._sevenZipName(entry), out)
    if (statSync(out).size !== entry.size) {
      throw Object.assign(new Error("Could not extract file from archive"), { code: "FAILED" })
    }
    return out
  }

  close() {
    this.closed = true
    if (this.background) {
      if (this.background.kill) {
        this.background.kill()
      }
      for (let [, waiting] of this.background.waiters) {
        waiting.forEach((w) => w.resolve())
      }
      this.background.waiters.clear()
    }
    if (this.zip) {
      this.zip.close()
    }
    this.service.cache.deleteWhere((key) => key.startsWith(`${this.id}\u0000`))
    if (this.tempDir) {
      let dir = this.tempDir
      // give a killed 7-Zip a moment to let go of its files (Windows locks them)
      setTimeout(() => {
        try {
          rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
        } catch (err) {
          console.error("could not remove temp folder", dir, err.message)
        }
      }, 300)
    }
  }
}

function extOf(name) {
  let m = /\.[a-z0-9]{1,5}$/i.exec(basename(name))
  return m ? m[0] : ""
}

export default class ArchiveService {
  constructor({ cacheLimitMB = 2048 } = {}) {
    this.cache = new LruCache(cacheLimitMB * MB)
    this.queue = new JobQueue(3)
    this.sessions = new Map()
    this.nextId = 1
  }

  get bigFileThreshold() {
    // files bigger than a quarter of the cache are streamed from disk instead
    return Math.max(32 * MB, Math.floor(this.cache.limit / 4))
  }

  setCacheLimitMB(mb) {
    let value = Math.max(128, Math.min(65536, Math.round(Number(mb) || 2048)))
    this.cache.setLimit(value * MB)
  }

  async open(file) {
    let id = this.nextId++
    let session = new ArchiveSession(this, id, file)
    this.sessions.set(id, session)
    try {
      return await session.open()
    } catch (err) {
      this.close(id)
      throw err
    }
  }

  session(id) {
    return this.sessions.get(Number(id))
  }

  close(id) {
    let session = this.sessions.get(Number(id))
    if (session) {
      this.sessions.delete(Number(id))
      session.close()
    }
  }

  closeAll() {
    for (let id of [...this.sessions.keys()]) {
      this.close(id)
    }
  }

  closeAllSync() {
    // used on quit: no time for the delayed cleanup
    for (let session of this.sessions.values()) {
      session.closed = true
      if (session.background && session.background.kill) {
        session.background.kill()
      }
      if (session.zip) {
        session.zip.close()
      }
      if (session.tempDir) {
        try {
          rmSync(session.tempDir, { recursive: true, force: true })
        } catch (err) {
          // a running 7-Zip may still hold files; cleaned up on next start
        }
      }
    }
    this.sessions.clear()
  }
}
