/** Small message in the top right corner that goes away by itself */
export default class Toast {
  constructor() {
    this.el = document.getElementById("toast")
    this.timer = null
  }

  show(message, { error = false, duration = 3500 } = {}) {
    clearTimeout(this.timer)
    this.el.textContent = message
    this.el.classList.toggle("error", error)
    this.el.classList.add("show")
    this.el.setAttribute("role", error ? "alert" : "status")
    this.timer = setTimeout(() => this.hide(), duration)
  }

  hide() {
    clearTimeout(this.timer)
    this.el.classList.remove("show")
  }
}
