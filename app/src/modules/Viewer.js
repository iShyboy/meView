import { EventEmitter } from "events"
import { basename, join } from "path"

import Counter from "../controllers/Counter.js"
import Dropzone from "../controllers/Dropzone.js"
import SidePanel from "../controllers/SidePanel.js"
import Toast from "../controllers/Toast.js"
import View from "../controllers/View.js"
import Locale from "./Locale.js"
import { MediaDirectory } from "./MediaDirectory.js"
import MediaList from "./MediaList.js"
import UserSettings from "./UserSettings.js"

/**
 * Connects the file list with the picture, the thumbnail panel, the status
 * bar and the slideshow.
 *
 * Events:
 *   "current"     ({mediafile, index, total, root})  the file on screen changed
 *   "slideshow"   ()                                  slideshow started/paused/stopped
 *   "selectfolder" ()                                 end of the list, behaviour "open Select Folder"
 *   "fullscreen"  (state)                             the slideshow wants fullscreen
 *   "dblclick"    ()
 */
class Viewer extends EventEmitter {
  constructor() {
    super()
    this.view = new View()
    this.counter = new Counter()
    this.dropzone = new Dropzone()
    this.sidepanel = new SidePanel()
    this.toast = new Toast()
    this.filename = document.getElementById("filetext")
    this.mediafiles = new MediaList()
    this.slideshow = null
    this._shown = null
    this._navigating = false

    this.dropzone.on("drop", (filepath, recursive) => this.open(filepath, recursive))
    this.counter.on("counter.change", (idx) => this.goto(idx))
    this.sidepanel.on("select", (idx) => this.goto(idx))
    this.view.on("dblclick", () => this.emit("dblclick"))
    this._initMediaListListeners()
  }

  _initMediaListListeners() {
    let lastRoot = null
    this.mediafiles.on("list", (files, idx) => {
      let root = this.mediafiles.root
      this.counter.max = files.length
      this.sidepanel.setList(files, idx, {
        title: basename(root),
        shuffled: this.mediafiles.shuffled,
        // reordering (shuffle) the same folder keeps the open/closed sections
        keepCollapsed: root === lastRoot
      })
      lastRoot = root
    })

    this.mediafiles.on("file.current", (mf, idx) => {
      if (this._shown && this._shown !== mf) {
        this._shown.stop()
      }
      this._shown = mf
      this.view.show(mf)
      this._playcurrent(mf)
      this.filename.value = join(this.mediafiles.root, mf.name)
      this.counter.current = idx
      this.sidepanel.setCurrent(idx)
      if (this.slideshow && !this.slideshow.paused) {
        this._slideshowSchedule()
      }
      this.emit("current", {
        mediafile: mf,
        index: idx,
        total: this.mediafiles.length,
        root: this.mediafiles.root
      })
    })

    this.mediafiles.on("endoflist", (atEnd) => {
      if (this.slideshow) {
        this.slideshowStop()
        this.toast.show(Locale.__("Slideshow finished"))
        return
      }
      switch (UserSettings.folderEndBehaviour) {
        case "openselectfolder":
          this.emit("selectfolder")
          break
        case "loopfolder":
          if (atEnd) {
            this.mediafiles.first()
          } else {
            this.mediafiles.last()
          }
          break
        case "nextfolder":
          this.openSibling(atEnd ? 1 : -1, { fromEnd: true })
          break
        default:
          break
      }
    })
  }

  get current() {
    return this.mediafiles.current
  }

  get opened() {
    return this.mediafiles.opened && this.mediafiles.length > 0
  }

  /** Path of the current file; for files in archives "archive.cbz/folder/file.jpg" */
  get currentFilepath() {
    let mf = this.mediafiles.current
    return mf ? join(this.mediafiles.root, mf.name) : null
  }

  /** The file on disk for the current file (the archive for files in archives) */
  get currentDiskPath() {
    let mf = this.mediafiles.current
    if (!mf) {
      return null
    }
    return mf.inArchive ? this.mediafiles.root : mf.path
  }

  get currentRoot() {
    return this.mediafiles.opened ? this.mediafiles.root : null
  }

  get isArchive() {
    return this.mediafiles.isArchive
  }

  /**
   * Opens a file, folder or archive.
   * @returns {Promise<boolean|null>} false if it could not be opened (the error
   *   is shown), null if another open() replaced this one
   */
  async open(fileorpath, recursive = false, options = {}) {
    if (!fileorpath) {
      return false
    }
    try {
      let ok = await this.mediafiles.open(fileorpath, { recursive, ...options })
      if (ok) {
        this.dropzone.hide()
      }
      return ok
    } catch (err) {
      if (!options.quiet) {
        this.showError(err.message)
      }
      return false
    }
  }

  showError(message) {
    if (this.opened) {
      // keep showing what is open
      this.toast.show(message, { error: true, duration: 6000 })
    } else {
      this.dropzone.hide()
      this.view.showError(message)
    }
  }

  /**
   * Opens the next (direction 1) or previous (-1) archive or folder next to
   * the one that is open, skipping ones without pictures.
   *
   * @param {{fromEnd: boolean}} options fromEnd: reached the end of the list,
   *   so going back starts at the last file of the previous archive
   */
  async openSibling(direction, { fromEnd = false } = {}) {
    let container = this.currentRoot
    if (!container || this._navigating) {
      return false
    }
    this._navigating = true
    try {
      let { parent, items } = await MediaDirectory.siblings(container)
      let pos = items.indexOf(basename(container))
      if (pos === -1) {
        // the folder was renamed/removed: start at the beginning or the end
        pos = direction > 0 ? -1 : items.length
      }
      for (let i = pos + direction; i >= 0 && i < items.length; i += direction) {
        let ok = await this.open(join(parent, items[i]), false, {
          quiet: true,
          atEnd: direction < 0 && fromEnd
        })
        if (ok) {
          this.toast.show(items[i])
          return true
        }
        if (ok === null) {
          // the user opened something else meanwhile
          return false
        }
      }
      this.toast.show(
        Locale.__(direction > 0 ? "This is the last archive or folder" : "This is the first archive or folder")
      )
      return false
    } catch (err) {
      this.toast.show(err.message, { error: true })
      return false
    } finally {
      this._navigating = false
    }
  }

  /* ---------- slideshow ---------- */

  get slideshowState() {
    return { playing: !!this.slideshow, paused: !!(this.slideshow && this.slideshow.paused) }
  }

  slideshowStart(timeout) {
    if (!this.opened) {
      return false
    }
    this._slideshowClear()
    timeout = parseInt(timeout, 10)
    if (!Number.isFinite(timeout) || timeout <= 0) {
      timeout = UserSettings.slideshowInterval
    }
    this.slideshow = {
      timeout,
      loopVideo: UserSettings.slideshowVideoLoop,
      fullVideo: UserSettings.slideshowVideoFull,
      paused: false,
      timer: null,
      waiting: null
    }
    if (UserSettings.slideshowStartFullscreen) {
      this.emit("fullscreen", true)
    }
    if (UserSettings.slideshowShuffled && this.mediafiles.length > 1) {
      // shows the current file again, which schedules the next one
      this.mediafiles.shuffle()
    } else {
      this._playcurrent()
      this._slideshowSchedule()
    }
    this.emit("slideshow")
    return true
  }

  slideshowTogglePause() {
    if (!this.slideshow) {
      return
    }
    if (this.slideshow.paused) {
      this.slideshow.paused = false
      this._slideshowSchedule()
    } else {
      this.slideshow.paused = true
      this._slideshowClear()
    }
    this.emit("slideshow")
  }

  slideshowStop() {
    if (!this.slideshow) {
      return
    }
    this._slideshowClear()
    this.slideshow = null
    this.emit("slideshow")
  }

  slideshowToggle() {
    if (this.slideshow) {
      this.slideshowStop()
    } else {
      this.slideshowStart()
    }
  }

  _slideshowClear() {
    let ss = this.slideshow
    if (!ss) {
      return
    }
    clearTimeout(ss.timer)
    ss.timer = null
    if (ss.waiting) {
      ss.waiting.mf.removeListener(ss.waiting.event, ss.waiting.fn)
      ss.waiting = null
    }
  }

  _slideshowWait(mf, event, fn) {
    this.slideshow.waiting = { mf, event, fn }
    mf.once(event, fn)
  }

  _slideshowTimer() {
    let ss = this.slideshow
    ss.timer = setTimeout(() => this.mediafiles.next(), ss.timeout * 1000)
  }

  _slideshowSchedule() {
    this._slideshowClear()
    let ss = this.slideshow
    let mf = this.mediafiles.current
    if (!ss || !mf) {
      return
    }
    if (!mf.isVideo()) {
      this._slideshowTimer()
      return
    }
    let duration = mf.duration
    if (!Number.isFinite(duration) || duration <= 0) {
      // decide once the length of the video is known
      this._slideshowWait(mf, "load", () => {
        this.slideshow.waiting = null
        this._slideshowSchedule()
      })
      // (and go on after the interval if it never loads)
      this._slideshowTimer()
      return
    }
    if (ss.fullVideo && duration >= ss.timeout) {
      // play the whole video, then go on
      mf.loop = false
      this._slideshowWait(mf, "ended", () => {
        this.slideshow.waiting = null
        this.mediafiles.next()
      })
    } else {
      if (ss.loopVideo && duration < ss.timeout) {
        mf.loop = true
      }
      this._slideshowTimer()
    }
  }

  /* ---------- navigation ---------- */

  shuffle() {
    this.mediafiles.shuffle()
  }

  random() {
    this.mediafiles.random()
  }

  next() {
    return this.mediafiles.next()
  }

  previous() {
    return this.mediafiles.previous()
  }

  first() {
    return this.mediafiles.first()
  }

  last() {
    return this.mediafiles.last()
  }

  goto(index) {
    return this.mediafiles.goto(index)
  }

  /* ---------- video ---------- */

  togglePlayPause() {
    let mf = this.mediafiles.current
    if (mf) {
      mf.togglePlayPause()
    }
  }

  forward() {
    let mf = this.mediafiles.current
    if (mf) {
      mf.forward(UserSettings.videoSkipInterval)
    }
  }

  rewind() {
    let mf = this.mediafiles.current
    if (mf) {
      mf.rewind(UserSettings.videoSkipInterval)
    }
  }

  _playcurrent(current) {
    current = current || this.mediafiles.current
    if (current && current.isVideo() && (UserSettings.videoAutoplay || this.slideshow)) {
      current.play()
    }
  }
}

export default new Viewer()
