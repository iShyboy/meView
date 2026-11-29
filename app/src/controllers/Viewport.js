export default class Viewport {
  constructor() {
    this.main = document.getElementById("mainview")
  }

  /** Shows/hides the video player controls */
  videoUI(enabled) {
    this.main.classList.toggle("novideoui", !enabled)
  }

  /** Hides the mouse pointer over the picture while idle (fullscreen) */
  mouseCursor(enabled) {
    this.main.style.cursor = enabled ? "" : "none"
  }
}
