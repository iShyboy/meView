import { EventEmitter } from "events"
import { webUtils } from "electron"

/**
 * Drag and drop of files and folders.
 *
 * The drop area only catches the mouse while something is dragged over the
 * window, so it never blocks the viewer, the panel or the video controls.
 */
export default class Dropzone extends EventEmitter {
  constructor() {
    super()
    this.initial = true
    this.container = document.getElementById("dropzonecontainer")
    this.dropzone = document.getElementById("dropzone")
    this.depth = 0
    this._initEventListeners()
  }

  _hasFiles(e) {
    return e.dataTransfer && Array.from(e.dataTransfer.types || []).includes("Files")
  }

  _initEventListeners() {
    window.addEventListener("dragenter", (e) => {
      if (!this._hasFiles(e)) {
        return
      }
      e.preventDefault()
      this.depth++
      this.container.classList.add("active")
      this.hover()
    })

    window.addEventListener("dragover", (e) => {
      // never let Chromium open a dropped file by itself
      e.preventDefault()
      if (e.dataTransfer) {
        e.dataTransfer.dropEffect = this._hasFiles(e) ? "copy" : "none"
      }
    })

    window.addEventListener("dragleave", (e) => {
      if (!this._hasFiles(e)) {
        return
      }
      this.depth = Math.max(0, this.depth - 1)
      if (this.depth === 0) {
        this._end()
      }
    })

    window.addEventListener("drop", (e) => {
      e.preventDefault()
      this.depth = 0
      let file = e.dataTransfer && e.dataTransfer.files[0]
      this._end()
      if (!file) {
        return
      }
      let path = webUtils.getPathForFile(file)
      if (path) {
        this.emit("drop", path, e.shiftKey)
      }
    })
  }

  _end() {
    this.container.classList.remove("active")
    if (this.initial) {
      this.show()
    } else {
      this.hide()
    }
  }

  hover() {
    this.dropzone.classList.remove("hide")
    this.dropzone.classList.add("hover")
  }

  show() {
    this.dropzone.classList.remove("hide", "hover")
  }

  hide() {
    this.dropzone.classList.remove("hover")
    this.dropzone.classList.add("hide")
    this.initial = false
  }
}
