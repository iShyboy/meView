import { EventEmitter } from "events"
import { pathToFileURL } from "url"
import { posix } from "path"

import UserSettings from "./UserSettings.js"

/**
 * One image or video, either a file on disk or an entry inside an archive.
 *
 * `name` is the path relative to the opened folder/archive ("Vol 1/001.jpg"),
 * `dir` its folder part ("Vol 1", or "" at the top level).
 */
export default class MediaFile extends EventEmitter {
  constructor({ name, path = null, mimetype, archiveId = null, size = 0 }) {
    super()
    this.name = name.replace(/\\/g, "/")
    this.path = path
    this.mimetype = mimetype || "application/octet-stream"
    this.archiveId = archiveId
    this.size = size
    this.loaded = false
    this.failed = false
    this._element = null
    let dir = posix.dirname(this.name)
    this.dir = dir === "." ? "" : dir
    this.basename = posix.basename(this.name)
  }

  get inArchive() {
    return this.archiveId !== null
  }

  /** URL the viewer loads */
  get url() {
    if (this.inArchive) {
      return `meview://archive/${this.archiveId}/${encodeURIComponent(this.name)}`
    }
    return pathToFileURL(this.path).href
  }

  /**
   * URL for thumbnails: goes through meview:// (CORS-enabled, so frames can be
   * drawn into a canvas) and doesn't push the pages you read out of the cache.
   */
  thumbUrl({ ifCached = false } = {}) {
    if (this.inArchive) {
      return `${this.url}?thumb=1${ifCached ? "&ifcached=1" : ""}`
    }
    return `meview://file/${encodeURIComponent(this.path)}`
  }

  isVideo() {
    return this.mimetype.startsWith("video")
  }

  isImage() {
    return this.mimetype.startsWith("image")
  }

  get duration() {
    if (this.isVideo() && this._element) {
      return this._element.duration
    }
    return 0
  }

  play() {
    if (this.isVideo() && this._element) {
      let p = this._element.play()
      if (p && p.catch) {
        // "interrupted by pause()" when switching files fast: harmless
        p.catch(() => {})
      }
    }
  }

  stop() {
    if (this.isVideo() && this._element) {
      this._element.pause()
      try {
        this._element.currentTime = 0
      } catch (err) {
        // not seekable yet
      }
    }
  }

  pause() {
    if (this.isVideo() && this._element) {
      this._element.pause()
    }
  }

  forward(len) {
    if (this.isVideo() && this._element) {
      this._element.currentTime += len
    }
  }

  rewind(len) {
    if (this.isVideo() && this._element) {
      this._element.currentTime = Math.max(0, this._element.currentTime - len)
    }
  }

  togglePlayPause() {
    if (this.isVideo() && this._element) {
      if (this._element.paused) {
        this.play()
      } else {
        this.pause()
      }
    }
  }

  set loop(looping) {
    if (this.isVideo() && this._element) {
      this._element.loop = looping
    }
  }

  /** Natural size of the picture (0 until loaded) */
  get naturalSize() {
    let el = this._element
    if (!el) {
      return { width: 0, height: 0 }
    }
    if (this.isVideo()) {
      return { width: el.videoWidth || 0, height: el.videoHeight || 0 }
    }
    return { width: el.naturalWidth || 0, height: el.naturalHeight || 0 }
  }

  get ready() {
    let { width, height } = this.naturalSize
    return width > 0 && height > 0
  }

  get element() {
    if (!this._element) {
      if (this.isImage()) {
        let img = new Image()
        img.decoding = "async"
        img.draggable = false
        img.onload = () => this.emit("load")
        img.onerror = () => {
          this.failed = true
          this.emit("error")
        }
        this._element = img
      } else if (this.isVideo()) {
        let video = document.createElement("video")
        applyVideoSettings(video)
        video.preload = "auto"
        video.onended = () => this.emit("ended")
        video.onloadedmetadata = () => this.emit("load")
        video.onerror = () => {
          this.failed = true
          this.emit("error")
        }
        this._element = video
      } else {
        this._element = errorElement(this.name)
        return this._element
      }
      this.failed = false
      this._element.src = this.url
      this.loaded = true
    }
    return this._element
  }

  /** Frees the decoded picture/video; it is loaded again when needed. */
  unload() {
    let el = this._element
    if (!el) {
      return
    }
    if (el.parentNode) {
      // still on screen
      return
    }
    if (this.isVideo()) {
      el.pause()
      el.removeAttribute("src")
      el.load()
    } else if (this.isImage()) {
      el.onload = el.onerror = null
      el.removeAttribute("src")
    }
    this._element = null
    this.loaded = false
  }
}

function errorElement(name) {
  let elem = document.createElement("div")
  elem.className = "message"
  elem.textContent = `"${name}" could not be displayed`
  return elem
}

function applyVideoSettings(video) {
  let settings = UserSettings.video || {}
  video.loop = !!settings.loop
  video.muted = !!settings.muted
  // never autoplay while preloading; the viewer starts the current video
  video.autoplay = false
  video.controls = true
  video.playsInline = true
  return video
}
