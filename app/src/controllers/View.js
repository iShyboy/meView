import { EventEmitter } from "events"

import UserSettings from "../modules/UserSettings.js"

const STEPS = [0.05, 0.1, 0.15, 0.25, 0.33, 0.5, 0.67, 0.75, 0.9, 1, 1.25, 1.5, 2, 3, 4, 5, 6, 8, 10, 12, 16]
const MIN = STEPS[0]
const MAX = STEPS[STEPS.length - 1]
let scrollbarCache = null
/** Thickness of a scrollbar of the viewer (they are styled in core.css) */
function scrollbarSize() {
  if (scrollbarCache === null) {
    let probe = document.createElement("div")
    probe.style.cssText = "position:absolute;top:-200px;width:100px;height:100px;overflow:scroll"
    document.body.appendChild(probe)
    scrollbarCache = probe.offsetWidth - probe.clientWidth
    probe.remove()
  }
  return scrollbarCache
}

export const VIEW_MODES = ["fit", "width", "height", "original"]
const MODE_LABELS = { fit: "Fit to Window", width: "Fit Width", height: "Fit Height", original: "Original Size" }

/**
 * Shows the current picture or video.
 *
 * View modes: fit to window (default), fit width (tall comic pages scroll),
 * fit height and original size. The aspect ratio is always kept and the
 * window size is never changed by a picture. Zooming only scales the picture,
 * never the interface: the picture gets an explicit size and the viewer
 * scrolls; drag with the mouse to pan.
 *
 * Events: "zoom" (label), "dblclick"
 */
export default class View extends EventEmitter {
  constructor() {
    super()
    this.view = document.getElementById("viewer")
    this.zoomLabel = document.getElementById("zoomlevel")
    this.mediafile = null
    this.scale = null // null = the view mode decides, else the zoom (1 = 100%)
    this.mode = UserSettings.viewMode
    this._onLoad = () => this._applyZoom()
    this._onError = () => this._showBroken()
    this._initEventListeners()
    this._applyFitClasses()
  }

  _initEventListeners() {
    this.view.addEventListener("dblclick", (e) => {
      // double-clicking the video controls shouldn't go fullscreen
      if (e.target.tagName === "VIDEO" && e.offsetY > e.target.clientHeight - 48) {
        return
      }
      this.emit("dblclick")
    })

    // Ctrl + wheel zooms at the mouse position (non-passive to stop the page zoom)
    this.view.addEventListener(
      "wheel",
      (e) => {
        if (!e.ctrlKey) {
          return
        }
        e.preventDefault()
        if (e.deltaY < 0) {
          this.zoomIn({ x: e.clientX, y: e.clientY })
        } else if (e.deltaY > 0) {
          this.zoomOut({ x: e.clientX, y: e.clientY })
        }
      },
      { passive: false }
    )

    // drag to pan a zoomed picture
    let drag = null
    this.view.addEventListener("mousedown", (e) => {
      if (e.button !== 0 || !this.view.classList.contains("zoomed") || e.target.tagName !== "IMG") {
        return
      }
      if (!this._overflows()) {
        return
      }
      e.preventDefault()
      drag = { x: e.clientX, y: e.clientY, left: this.view.scrollLeft, top: this.view.scrollTop }
      this.view.classList.add("panning")
    })
    window.addEventListener("mousemove", (e) => {
      if (drag) {
        this.view.scrollLeft = drag.left - (e.clientX - drag.x)
        this.view.scrollTop = drag.top - (e.clientY - drag.y)
      }
    })
    window.addEventListener("mouseup", () => {
      if (drag) {
        drag = null
        this.view.classList.remove("panning")
      }
    })

    window.addEventListener("resize", () => {
      if (this.scale === null && this.mode !== "fit") {
        this._applyZoom()
      } else {
        this._updateLabel()
      }
    })

    UserSettings.on("change", (key) => {
      if (key === "viewer.enlargeSmall") {
        this._applyZoom()
      } else if (key === "viewer.mode") {
        this.setMode(UserSettings.viewMode)
      }
    })
  }

  _overflows() {
    return this.view.scrollWidth > this.view.clientWidth + 1 || this.view.scrollHeight > this.view.clientHeight + 1
  }

  _applyFitClasses() {
    // the CSS fit works before the picture is loaded; the other modes are sized in _applyZoom
    let fit = this.scale === null && this.mode === "fit"
    this.view.classList.toggle("fit", fit)
    this.view.classList.toggle("enlarge", fit && UserSettings.enlargeSmall)
    this.view.classList.toggle("zoomed", !fit)
  }

  _detach() {
    if (this.mediafile) {
      this.mediafile.removeListener("load", this._onLoad)
      this.mediafile.removeListener("error", this._onError)
    }
  }

  /** The current file could not be decoded: say so instead of an empty window */
  _showBroken() {
    let mf = this.mediafile
    if (!mf) {
      return
    }
    let msg = document.createElement("div")
    msg.className = "message"
    msg.textContent = `"${mf.basename}" could not be displayed`
    this.view.replaceChildren(msg)
    this._updateLabel()
  }

  show(mediafile) {
    this._detach()
    this.view.replaceChildren()
    this.mediafile = mediafile || null
    if (UserSettings.resetZoom) {
      // back to the view mode (the mode itself stays, e.g. fit width for comics)
      this.scale = null
    }
    if (mediafile) {
      if (mediafile.failed) {
        // failed while preloading: try once more now that it is wanted
        mediafile.unload()
      }
      let elem = mediafile.element
      elem.style.width = ""
      elem.style.height = ""
      this.view.appendChild(elem)
      mediafile.on("load", this._onLoad)
      mediafile.on("error", this._onError)
    }
    this._applyZoom()
    this.view.scrollTop = 0
    this.view.scrollLeft = 0
  }

  showError(message) {
    this._detach()
    this.mediafile = null
    let errElement = document.createElement("div")
    errElement.className = "message"
    errElement.textContent = message
    this.view.replaceChildren(errElement)
    this._updateLabel()
  }

  get element() {
    let el = this.view.firstElementChild
    return el && (el.tagName === "IMG" || el.tagName === "VIDEO") ? el : null
  }

  /** Scale the picture is shown at right now (1 = 100%) */
  get currentScale() {
    if (this.scale !== null) {
      return this.scale
    }
    let mf = this.mediafile
    let el = this.element
    if (!mf || !el || !mf.ready) {
      return null
    }
    return this._modeScale()
  }

  /** Scale the view mode gives the current picture (needs mediafile.ready) */
  _modeScale() {
    let { width, height } = this.mediafile.naturalSize
    // the size without scrollbars; a scrollbar is subtracted only when the
    // picture will need one, so fit width/height never scroll sideways
    let vw = this.view.offsetWidth
    let vh = this.view.offsetHeight
    let bar = scrollbarSize()
    let s
    switch (this.mode) {
      case "original":
        return 1
      case "width":
        s = vw / width
        if (height * s > vh) {
          s = (vw - bar) / width
        }
        break
      case "height":
        s = vh / height
        if (width * s > vw) {
          s = (vh - bar) / height
        }
        break
      default:
        s = Math.min(vw / width, vh / height)
    }
    return UserSettings.enlargeSmall ? s : Math.min(1, s)
  }

  /** @param {"fit"|"width"|"height"|"original"} mode */
  setMode(mode) {
    this.mode = VIEW_MODES.includes(mode) ? mode : "fit"
    this.scale = null
    this._applyZoom()
    this.view.scrollTop = 0
    this.view.scrollLeft = 0
  }

  zoomIn(anchor) {
    let s = this.currentScale
    if (s === null) {
      return
    }
    let next = STEPS.find((v) => v > s * 1.001)
    this.setScale(next === undefined ? MAX : next, anchor)
  }

  zoomOut(anchor) {
    let s = this.currentScale
    if (s === null) {
      return
    }
    let prev = [...STEPS].reverse().find((v) => v < s * 0.999)
    this.setScale(prev === undefined ? MIN : prev, anchor)
  }

  zoomFit() {
    this.setMode("fit")
  }

  zoomActual() {
    this.setMode("original")
  }

  fitWidth() {
    this.setMode("width")
  }

  fitHeight() {
    this.setMode("height")
  }

  /**
   * @param {number} scale 1 = 100%
   * @param {{x: number, y: number}} [anchor] client coordinates that stay in place (default: the center)
   */
  setScale(scale, anchor) {
    let el = this.element
    if (!el || !this.mediafile || !this.mediafile.ready) {
      return
    }
    scale = Math.max(MIN, Math.min(MAX, scale))
    let rect = this.view.getBoundingClientRect()
    let ax = anchor ? anchor.x - rect.left : this.view.clientWidth / 2
    let ay = anchor ? anchor.y - rect.top : this.view.clientHeight / 2
    // which point of the picture is under the anchor now (0..1). In fit mode
    // the element box can be bigger than the picture (object-fit), so use the
    // picture's own size, centered in the box.
    let { width, height } = this.mediafile.naturalSize
    let s0 = this.currentScale || scale
    let w0 = width * s0
    let h0 = height * s0
    let x0 = el.offsetLeft + (el.offsetWidth - w0) / 2
    let y0 = el.offsetTop + (el.offsetHeight - h0) / 2
    let rx = (this.view.scrollLeft + ax - x0) / w0
    let ry = (this.view.scrollTop + ay - y0) / h0

    this.scale = scale
    this._applyZoom()

    // keep that point under the anchor
    let left = el.offsetLeft + rx * el.offsetWidth - ax
    let top = el.offsetTop + ry * el.offsetHeight - ay
    this.view.scrollLeft = Math.max(0, left)
    this.view.scrollTop = Math.max(0, top)
  }

  _applyZoom() {
    this._applyFitClasses()
    let el = this.element
    let mf = this.mediafile
    if (el && mf) {
      let scale = this.scale
      if (scale === null && this.mode !== "fit" && mf.ready) {
        scale = this._modeScale()
      }
      if (scale === null || !mf.ready) {
        el.style.width = ""
        el.style.height = ""
      } else {
        let { width, height } = mf.naturalSize
        // floor: fit width/height must never be a pixel too big (no sideways scrolling)
        el.style.width = `${Math.max(1, Math.floor(width * scale))}px`
        el.style.height = `${Math.max(1, Math.floor(height * scale))}px`
      }
    }
    this._updateLabel()
  }

  scrollBy(direction) {
    let step = Math.max(40, Math.round(this.view.clientHeight * 0.2))
    this.view.scrollTop += direction * step
  }

  _updateLabel() {
    let s = this.currentScale
    let text = s === null ? "" : `${Math.round(s * 100)}%`
    if (this.zoomLabel) {
      this.zoomLabel.textContent = text
      this.zoomLabel.title = this.scale === null ? MODE_LABELS[this.mode] : ""
    }
    this.emit("zoom", text)
  }
}
