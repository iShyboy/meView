import EventEmitter from "events"
import { promises as fsp } from "fs"
import { basename, dirname, relative } from "path"

import { MediaDirectory, OpenError, isArchive } from "./MediaDirectory.js"
import MediaFile from "./MediaFile.js"
import Locale from "./Locale.js"

import { PRELOADRANGE } from "../../config.json"

// elements further away than this from the current file are freed
const KEEP_RANGE = PRELOADRANGE + 3

/**
 * The list of images/videos of the opened folder or archive, and the
 * position in it.
 *
 * Events:
 *   "list"         (files, index)  a new folder/archive was opened, or the order changed
 *   "file.current" (mediafile, index)
 *   "endoflist"    (atEnd)         tried to go past the last (true) or first (false) file
 */
export default class MediaList extends EventEmitter {
  constructor() {
    super()
    this.files = []
    this.index = 0
    this.root = "."
    this.opened = false
    this.recursive = false
    this.shuffled = false
    this.archiveId = null
    this.isArchive = false
    this._openToken = 0
  }

  /**
   * Opens a folder, an archive, a single file (shows its folder), or a path
   * inside an archive ("C:/comics/vol1.cbz/page 3.jpg").
   */
  async open(fileorpath, options = {}) {
    let token = ++this._openToken
    try {
      return await this._open(token, fileorpath, options)
    } catch (err) {
      if (token !== this._openToken) {
        // replaced by a newer open(): its result is what counts
        return null
      }
      throw err
    }
  }

  /** @returns {Promise<true|null>} null: a newer open() replaced this one */
  async _open(token, fileorpath, { recursive = false, direct = undefined, atEnd = false } = {}) {
    let stats = await statOrNull(fileorpath)
    if (!stats) {
      let archive = findArchiveInPath(fileorpath)
      if (archive) {
        let inner = relative(archive, fileorpath).replace(/\\/g, "/")
        return this._open(token, archive, { direct: inner, atEnd })
      }
      throw new OpenError(Locale.__("errors.notfound", fileorpath), "ENOENT")
    }

    let root, files, archiveId = null
    if (stats.isDirectory()) {
      root = fileorpath
      files = await MediaDirectory.openDirectory(fileorpath, recursive)
    } else if (isArchive(fileorpath)) {
      root = fileorpath
      let res = await MediaDirectory.openArchive(fileorpath)
      archiveId = res.id
      files = res.entries
      recursive = false
    } else {
      root = dirname(fileorpath)
      direct = basename(fileorpath)
      recursive = false
      files = await MediaDirectory.openDirectory(root, false)
    }

    if (token !== this._openToken) {
      // a newer open() finished first
      MediaDirectory.closeArchive(archiveId)
      return null
    }
    this._setList(root, files, archiveId, recursive, direct, atEnd)
    return true
  }

  _setList(root, files, archiveId, recursive, watchfor, atEnd = false) {
    let oldArchive = this.archiveId
    let oldFiles = this.files
    this.files = files.map((f) => new MediaFile({ ...f, archiveId }))
    this.files.forEach((mf, i) => {
      mf.position = i
    })
    this.root = root
    this.archiveId = archiveId
    this.isArchive = archiveId !== null
    this.recursive = recursive
    this.opened = true
    this.shuffled = false
    let idx = atEnd ? this.files.length - 1 : 0
    if (watchfor) {
      let w = watchfor.replace(/\\/g, "/")
      let found = this.files.findIndex((mf) => mf.name === w)
      idx = found === -1 ? idx : found
    }
    this.index = idx
    this.emit("list", this.files, idx)
    this._show()
    // the old files are off screen now: stop their downloads/decoding
    for (let mf of oldFiles) {
      mf.unload()
      mf.removeAllListeners()
    }
    if (oldArchive !== null && oldArchive !== archiveId) {
      // the old pages are no longer on screen; let the main process free them
      setTimeout(() => MediaDirectory.closeArchive(oldArchive), 0)
    }
  }

  close() {
    MediaDirectory.closeArchive(this.archiveId)
    this.archiveId = null
  }

  /** The folder or archive that is open (for next/previous archive) */
  get container() {
    return this.opened ? this.root : null
  }

  get current() {
    return this.files[this.index]
  }

  get length() {
    return this.files.length
  }

  _show() {
    let mf = this.current
    if (mf) {
      this.emit("file.current", mf, this.index)
      this._preload()
    }
  }

  goto(index) {
    if (index >= 0 && index < this.files.length) {
      this.index = index
      this._show()
      return this.current
    }
  }

  first() {
    if (this.files.length) {
      return this.goto(0)
    }
  }

  last() {
    if (this.files.length) {
      return this.goto(this.files.length - 1)
    }
  }

  next() {
    if (this.index + 1 < this.files.length) {
      return this.goto(this.index + 1)
    } else if (this.files.length) {
      this.emit("endoflist", true)
    }
  }

  previous() {
    if (this.index - 1 >= 0) {
      return this.goto(this.index - 1)
    } else if (this.files.length) {
      this.emit("endoflist", false)
    }
  }

  /**
   * Loads the files around the current one (so turning pages is instant) and
   * frees the ones far away (so big archives don't fill the memory).
   */
  _preload() {
    let i = this.index
    this.files.forEach((mf, j) => {
      let d = Math.abs(j - i)
      if (d > KEEP_RANGE && mf.loaded) {
        mf.unload()
      }
    })
    for (let d = 1; d <= PRELOADRANGE; d++) {
      for (let j of [i + d, i - d]) {
        let mf = this.files[j]
        if (mf && !mf.loaded) {
          mf.element // eslint-disable-line no-unused-expressions
        }
      }
    }
  }

  shuffle() {
    if (this.files.length < 2) {
      return this.files
    }
    let current = this.current
    shuffle(this.files)
    // keep showing the same file, now at the start of the shuffled list
    let idx = this.files.indexOf(current)
    ;[this.files[0], this.files[idx]] = [this.files[idx], this.files[0]]
    this.files.forEach((mf, i) => {
      mf.position = i
    })
    this.index = 0
    this.shuffled = true
    this.emit("list", this.files, 0)
    this._show()
    return this.files
  }

  random() {
    if (this.files.length < 2) {
      return
    }
    let idx
    do {
      idx = Math.floor(Math.random() * this.files.length)
    } while (idx === this.index)
    return this.goto(idx)
  }
}

async function statOrNull(p) {
  try {
    return await fsp.stat(p)
  } catch (err) {
    return null
  }
}

/** "C:/x/vol1.cbz/Vol 1/001.jpg" -> "C:/x/vol1.cbz" (or null) */
function findArchiveInPath(file) {
  if (!file) {
    return null
  }
  let p = file
  for (let i = 0; i < 64; i++) {
    let parent = dirname(p)
    if (parent === p) {
      return null
    }
    p = parent
    if (isArchive(p)) {
      return p
    }
  }
  return null
}

function shuffle(a) {
  for (let i = a.length; i; i--) {
    let j = Math.floor(Math.random() * i)
    ;[a[i - 1], a[j]] = [a[j], a[i - 1]]
  }
}

