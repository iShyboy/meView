import Mousemap from "../modules/Mousemap.js"

const DOUBLE_CLICK_MS = 250 // a single click waits this long when double-click has an action too
const DRAG_PX = 5 // moved further than this between press and release: a drag (panning), not a click
const WHEEL_STEP = 50 // wheel distance (px) for one page turn
const WHEEL_COOLDOWN_MS = 150 // fastest page turning with the wheel
const WHEEL_EDGE_PAUSE_MS = 300 // after scrolling to the edge, wait this long before the wheel turns the page
const SIDE_ZONE = 0.3 // left/right 30% of the picture area turn the page

/**
 * Runs the actions chosen in Settings > Mouse for clicks and the wheel over
 * the picture (not over the thumbnail panel, title bar or status bar).
 */
export default class MouseActions {
  /**
   * @param {Object<string, Function>} handlers action id -> function(event)
   * @param {{isBlocked: () => boolean}} options isBlocked: a dialog is open
   */
  constructor(handlers, { isBlocked = () => false } = {}) {
    this.handlers = handlers
    this.isBlocked = isBlocked
    this.area = document.getElementById("autoheight")
    this.viewer = document.getElementById("viewer")
    this.press = null
    this.clickTimer = null
    this.wheel = { acc: 0, lastEvent: 0, lastTurn: 0, lastScroll: 0 }
    this._init()
  }

  _run(id, e) {
    let { enabled, action } = Mousemap.get(id)
    if (!enabled || !action) {
      return false
    }
    let fn = this.handlers[action]
    if (!fn) {
      return false
    }
    try {
      fn(e)
    } catch (err) {
      console.error("mouse action", action, err)
    }
    return true
  }

  /** Clicks on the controls of a video belong to the video */
  _onVideoControls(e) {
    let t = e.target
    return t && t.tagName === "VIDEO" && t.controls && e.offsetY > t.clientHeight - 48
  }

  /** "previous"/"next" when the click is on a side of the picture area, else null */
  _sideOf(e) {
    if (!Mousemap.get("sideClick").enabled) {
      return null
    }
    let r = this.viewer.getBoundingClientRect()
    let x = (e.clientX - r.left) / r.width
    if (x < SIDE_ZONE) {
      return "previous"
    }
    if (x > 1 - SIDE_ZONE) {
      return "next"
    }
    return null
  }

  _init() {
    let area = this.area

    area.addEventListener(
      "mousedown",
      (e) => {
        this.press = { x: e.clientX, y: e.clientY, button: e.button }
        // middle: no auto-scroll when it has an action; X buttons: no history navigation
        if ((e.button === 1 && Mousemap.get("middle").enabled) || e.button === 3 || e.button === 4) {
          e.preventDefault()
        }
      },
      true
    )

    area.addEventListener("click", (e) => {
      if (e.button !== 0 || this.isBlocked() || this._moved(e) || this._onVideoControls(e)) {
        return
      }
      let side = this._sideOf(e)
      if (side) {
        let fn = this.handlers[side]
        if (fn) {
          fn(e)
        }
        return
      }
      if (!Mousemap.get("left").enabled) {
        return
      }
      if (Mousemap.get("leftDouble").enabled) {
        // wait: the second click of a double-click cancels the single click
        clearTimeout(this.clickTimer)
        if (e.detail > 1) {
          return
        }
        this.clickTimer = setTimeout(() => this._run("left", e), DOUBLE_CLICK_MS)
      } else {
        this._run("left", e)
      }
    })

    area.addEventListener("dblclick", (e) => {
      clearTimeout(this.clickTimer)
      if (this.isBlocked() || this._onVideoControls(e) || this._sideOf(e)) {
        // fast clicks on a side turn pages, they are not a double-click
        return
      }
      this._run("leftDouble", e)
    })

    area.addEventListener("auxclick", (e) => {
      if (e.button === 1 && !this.isBlocked() && !this._moved(e)) {
        this._run("middle", e)
      }
    })

    area.addEventListener("mouseup", (e) => {
      if (e.button !== 3 && e.button !== 4) {
        return
      }
      e.preventDefault()
      if (!this.isBlocked()) {
        this._run(e.button === 3 ? "back" : "forward", e)
      }
    })

    area.addEventListener("contextmenu", (e) => {
      e.preventDefault()
      if (!this.isBlocked()) {
        this._run("right", e)
      }
    })

    area.addEventListener("wheel", (e) => this._onWheel(e), { passive: false })
  }

  _moved(e) {
    let p = this.press
    return !!p && Math.hypot(e.clientX - p.x, e.clientY - p.y) > DRAG_PX
  }

  _canScroll(direction) {
    let v = this.viewer
    if (direction < 0) {
      return v.scrollTop > 0
    }
    return v.scrollTop + v.clientHeight < v.scrollHeight - 1
  }

  _onWheel(e) {
    // Ctrl + wheel zooms (View), Shift + wheel scrolls sideways
    if (e.ctrlKey || e.metaKey || e.shiftKey || e.defaultPrevented || this.isBlocked()) {
      return
    }
    if (e.target.closest && e.target.closest("#statusbar")) {
      return
    }
    let dy = e.deltaY * (e.deltaMode === 1 ? 40 : e.deltaMode === 2 ? 800 : 1)
    if (!dy) {
      return
    }
    let direction = dy < 0 ? -1 : 1
    let id = direction < 0 ? "wheelUp" : "wheelDown"
    let { enabled, action } = Mousemap.get(id)
    if (!enabled || !action) {
      return // the picture scrolls as usual
    }
    let w = this.wheel
    let now = performance.now()
    if (Mousemap.scrollFirst && this._canScroll(direction)) {
      // a big picture scrolls first; the page turns at the edge
      w.lastScroll = now
      w.acc = 0
      return
    }
    e.preventDefault()
    if (now - w.lastScroll < WHEEL_EDGE_PAUSE_MS) {
      // just reached the edge while scrolling: keep waiting until the wheel rests
      w.lastScroll = now
      return
    }
    if (now - w.lastEvent > 400 || Math.sign(w.acc) !== direction) {
      w.acc = 0
    }
    w.lastEvent = now
    w.acc += dy
    if (Math.abs(w.acc) < WHEEL_STEP || now - w.lastTurn < WHEEL_COOLDOWN_MS) {
      return
    }
    w.acc = 0
    w.lastTurn = now
    this._run(id, e)
  }
}
