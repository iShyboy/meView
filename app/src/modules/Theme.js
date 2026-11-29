/**
 * System / Light / Dark theme and the system accent color.
 *
 * The main process owns nativeTheme (so the window buttons and dialogs
 * follow too). Here we pick the mode and put the result on <html
 * data-theme="light|dark">, plus the OS accent color as CSS variables.
 * (data-theme instead of prefers-color-scheme: on some Linux setups Chromium
 * ignores nativeTheme.themeSource for the media query.)
 */
import { EventEmitter } from "events"
import { ipcRenderer } from "electron"

import UserSettings from "./UserSettings.js"

const FALLBACK = { light: "#2f6fde", dark: "#5b93f0" }

function parseHex(hex) {
  let m = /^#?([0-9a-f]{6})$/i.exec(hex || "")
  if (!m) {
    return null
  }
  let n = parseInt(m[1], 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

function toHex(rgb) {
  return "#" + rgb.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, "0")).join("")
}

function luminance([r, g, b]) {
  let f = (v) => {
    v /= 255
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)
  }
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b)
}

function contrast(a, b) {
  let la = luminance(a)
  let lb = luminance(b)
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05)
}

function mix(rgb, target, amount) {
  return rgb.map((v, i) => v + (target[i] - v) * amount)
}

/**
 * Makes the system accent readable on the current background: lightens it a
 * bit in dark mode / darkens it in light mode until it has enough contrast,
 * and picks black or white text to put on top of it.
 */
export function accentPalette(accentHex, dark) {
  let rgb = parseHex(accentHex) || parseHex(FALLBACK[dark ? "dark" : "light"])
  let bg = dark ? [27, 27, 27] : [255, 255, 255]
  let toward = dark ? [255, 255, 255] : [0, 0, 0]
  let accent = rgb
  for (let i = 0; i < 10 && contrast(accent, bg) < 3; i++) {
    accent = mix(accent, toward, 0.12)
  }
  let fg = contrast(accent, [255, 255, 255]) >= contrast(accent, [0, 0, 0]) ? "#ffffff" : "#000000"
  return { accent: toHex(accent), fg }
}

let instance
class Theme extends EventEmitter {
  constructor() {
    if (!instance) {
      super()
      instance = this
      this.state = { dark: false, accent: null, source: "system" }
      ipcRenderer.on("theme:changed", (event, state) => this._apply(state))
    }
    return instance
  }

  async init() {
    let state = await ipcRenderer.invoke("theme:set", UserSettings.colorTheme)
    this._apply(state)
  }

  get mode() {
    return UserSettings.colorTheme
  }

  async setMode(mode) {
    UserSettings.set("UI.colorTheme", mode)
    this._apply(await ipcRenderer.invoke("theme:set", mode))
  }

  get dark() {
    return this.state.dark
  }

  _apply(state) {
    this.state = state || this.state
    let root = document.documentElement
    let { accent, fg } = accentPalette(this.state.accent, this.state.dark)
    root.style.setProperty("--accent", accent)
    root.style.setProperty("--accent-fg", fg)
    root.dataset.theme = this.state.dark ? "dark" : "light"
    this.emit("change", this.state)
  }
}

export default new Theme()
