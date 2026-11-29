import { EventEmitter } from "events"

/**
 * meView's own title bar: thumbnail panel toggle, ☰ menu and the title.
 * The system draws the minimize/maximize/close buttons on the right
 * (Window Controls Overlay).
 *
 * Events: "togglepanel", "menu" (x, y)
 */
export default class Titlebar extends EventEmitter {
  constructor() {
    super()
    this.bar = document.getElementById("titlebar")
    this.panelButton = document.getElementById("tb-panel")
    this.menuButton = document.getElementById("tb-menu")
    this.titleEl = document.getElementById("tb-title")
    this.panelButton.addEventListener("click", () => {
      this.panelButton.blur()
      this.emit("togglepanel")
    })
    this.menuButton.addEventListener("click", () => {
      let r = this.menuButton.getBoundingClientRect()
      this.menuButton.blur()
      this.emit("menu", Math.round(r.left), Math.round(r.bottom))
    })
    // no fullscreen toggle when double-clicking the buttons
    this.bar.addEventListener("dblclick", (e) => e.stopPropagation())
  }

  setPanelOpen(open) {
    this.panelButton.classList.toggle("active", open)
    this.panelButton.setAttribute("aria-pressed", String(open))
  }

  /**
   * @param {{folder?: string, file?: string, position?: string}} parts
   */
  setTitle({ folder = "", file = "", position = "" } = {}) {
    this.titleEl.replaceChildren()
    if (folder) {
      this.titleEl.append(folder, " › ")
    }
    if (file) {
      let b = document.createElement("b")
      b.textContent = file
      this.titleEl.append(b)
    }
    if (position) {
      this.titleEl.append(`  ${position}`)
    }
    document.title = file ? `${file} - meView` : "meView"
  }
}
