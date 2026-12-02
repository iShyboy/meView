/**
 * Keyboard shortcuts.
 *
 * meView handles its shortcuts itself (instead of menu accelerators), so they
 * can be changed in Settings > Keyboard. A binding is { key, action, enabled }
 * where key is a display string like "Ctrl + Num +".
 *
 * Several bindings may use the same key; only the first enabled one runs, and
 * the Keyboard settings show the conflict so the user can choose.
 *
 * Only the changes to the defaults are saved ("keyboard.overrides"), so
 * shortcuts added to the defaults in a later version still show up.
 */
import { EventEmitter } from "events"

import UserSettings from "./UserSettings.js"

const IS_MAC = process.platform === "darwin"

/** Every action a shortcut can run. `repeat`: keeps running while the key is held. */
export const ACTIONS = [
  { id: "next", label: "Next Image", group: "Navigation", repeat: true },
  { id: "previous", label: "Previous Image", group: "Navigation", repeat: true },
  { id: "first", label: "First Image", group: "Navigation" },
  { id: "last", label: "Last Image", group: "Navigation" },
  { id: "nextArchive", label: "Next Compressed File/Folder", group: "Navigation" },
  { id: "previousArchive", label: "Previous Compressed File/Folder", group: "Navigation" },
  { id: "random", label: "Random Image", group: "Navigation" },
  { id: "shuffle", label: "Shuffle", group: "Navigation" },
  { id: "scrollUp", label: "Scroll Up", group: "View", repeat: true },
  { id: "scrollDown", label: "Scroll Down", group: "View", repeat: true },
  { id: "zoomIn", label: "Zoom In", group: "View", repeat: true },
  { id: "zoomOut", label: "Zoom Out", group: "View", repeat: true },
  { id: "zoomFit", label: "Fit to Window", group: "View" },
  { id: "fitWidth", label: "Fit Width", group: "View" },
  { id: "fitHeight", label: "Fit Height", group: "View" },
  { id: "zoomActual", label: "Original Size", group: "View" },
  { id: "toggleSidepanel", label: "Show/Hide Thumbnail Panel", group: "View" },
  { id: "toggleFullscreen", label: "Toggle Fullscreen", group: "View" },
  { id: "playPause", label: "Play/Pause", group: "Video" },
  { id: "forward", label: "Forward", group: "Video", repeat: true },
  { id: "rewind", label: "Rewind", group: "Video", repeat: true },
  { id: "slideshow", label: "Start/Stop Slideshow", group: "Slideshow" },
  { id: "openFile", label: "Open File", group: "File" },
  { id: "openFolder", label: "Open Folder", group: "File" },
  { id: "openFolderRecursive", label: "Open Folder Recursive", group: "File" },
  { id: "selectFolder", label: "Select Folder", group: "File" },
  { id: "showInFileBrowser", label: "Show in File Browser", group: "File" },
  { id: "openDefaultViewer", label: "Show in Default Viewer", group: "File" },
  { id: "settings", label: "Settings", group: "File" },
  { id: "menu", label: "Show Menu", group: "Window" },
  { id: "minimize", label: "Minimize", group: "Window" },
  { id: "closeWindow", label: "Close", group: "Window" },
  { id: "quit", label: "Quit", group: "Window" }
]

const ACTION_BY_ID = new Map(ACTIONS.map((a) => [a.id, a]))

/**
 * Defaults. The Honeyview shortcuts come first, so they win any conflict;
 * the classic meView shortcuts follow. meView's "S" (Shuffle) and "R"
 * (Random) moved to Ctrl + S and Ctrl + R, since S is Scroll Down in Honeyview.
 */
export const DEFAULT_BINDINGS = [
  // Honeyview
  { key: "W", action: "scrollUp" },
  { key: "S", action: "scrollDown" },
  { key: "A", action: "previous" },
  { key: "D", action: "next" },
  { key: "Ctrl + A", action: "previousArchive" },
  { key: "Ctrl + D", action: "nextArchive" },
  { key: "Backspace", action: "openFolder" },
  { key: "Ctrl + Num +", action: "zoomIn" },
  { key: "Ctrl + Num -", action: "zoomOut" },
  // zoom on keyboards without a number pad
  { key: "Ctrl + =", action: "zoomIn" },
  { key: "Ctrl + +", action: "zoomIn" },
  { key: "Ctrl + -", action: "zoomOut" },
  { key: "Ctrl + 0", action: "zoomFit" },
  { key: "Ctrl + 1", action: "zoomActual" },
  { key: "Ctrl + 2", action: "fitWidth" },
  { key: "Ctrl + 3", action: "fitHeight" },
  { key: "T", action: "toggleSidepanel" },
  { key: "Page Down", action: "next" },
  { key: "Page Up", action: "previous" },
  { key: "Ctrl + ,", action: "settings" },
  // classic meView
  { key: "O", action: "openFile" },
  { key: "Ctrl + O", action: "openFolder" },
  { key: "Ctrl + Shift + O", action: "openFolderRecursive" },
  { key: "Alt + Q", action: "quit" },
  { key: "Up", action: "selectFolder" },
  { key: "Right", action: "next" },
  { key: "Left", action: "previous" },
  { key: "Home", action: "first" },
  { key: "End", action: "last" },
  { key: "Ctrl + S", action: "shuffle" },
  { key: "Ctrl + R", action: "random" },
  { key: "Space", action: "playPause" },
  { key: "Shift + Right", action: "forward" },
  { key: "Shift + Left", action: "rewind" },
  { key: "Ctrl + M", action: "minimize" },
  { key: "F11", action: "toggleFullscreen" },
  { key: "Ctrl + W", action: "closeWindow" }
].map((b) => ({ key: b.key, action: b.action, enabled: b.enabled !== false }))

const CODE_NAMES = {
  Space: "Space",
  Backspace: "Backspace",
  Enter: "Enter",
  NumpadEnter: "Enter",
  Tab: "Tab",
  Escape: "Esc",
  Delete: "Delete",
  Insert: "Insert",
  Home: "Home",
  End: "End",
  PageUp: "Page Up",
  PageDown: "Page Down",
  ArrowLeft: "Left",
  ArrowRight: "Right",
  ArrowUp: "Up",
  ArrowDown: "Down",
  NumpadAdd: "Num +",
  NumpadSubtract: "Num -",
  NumpadMultiply: "Num *",
  NumpadDivide: "Num /",
  NumpadDecimal: "Num .",
  Equal: "=",
  Minus: "-",
  Comma: ",",
  Period: ".",
  Slash: "/",
  Backslash: "\\",
  IntlBackslash: "\\",
  BracketLeft: "[",
  BracketRight: "]",
  Semicolon: ";",
  Quote: "'",
  Backquote: "`"
}

const MODIFIER_CODES = /^(Control|Shift|Alt|Meta|OS)(Left|Right)?$/

/** The key part of a shortcut for a keydown event, or null for a lone modifier. */
export function keyName(e) {
  let code = e.code || ""
  if (MODIFIER_CODES.test(code) || ["Control", "Shift", "Alt", "Meta"].includes(e.key)) {
    return null
  }
  let m
  if ((m = /^Key([A-Z])$/.exec(code))) {
    // follow the keyboard layout for letters (AZERTY "A" is "A"), but fall
    // back to the physical key for non-latin layouts
    return /^[a-z]$/i.test(e.key) ? e.key.toUpperCase() : m[1]
  }
  if ((m = /^Digit(\d)$/.exec(code))) {
    return m[1]
  }
  if ((m = /^Numpad(\d)$/.exec(code))) {
    return `Num ${m[1]}`
  }
  if (/^F\d{1,2}$/.test(code)) {
    return code
  }
  if (CODE_NAMES[code]) {
    // punctuation keys sit elsewhere on other layouts (German "-" is the US
    // "/" key): name them after the character they type
    if (/^(Equal|Minus|Comma|Period|Slash|Backslash|IntlBackslash|BracketLeft|BracketRight|Semicolon|Quote|Backquote)$/.test(code) &&
      !e.shiftKey && e.key && e.key.length === 1 && /^[^\p{L}\p{N}\s]$/u.test(e.key)) {
      return e.key
    }
    return CODE_NAMES[code]
  }
  if (e.key && e.key.length === 1) {
    return e.key.toUpperCase()
  }
  return null
}

/** "Ctrl + Shift + O" for a keydown event (null for a lone modifier key) */
export function shortcutFromEvent(e) {
  let key = keyName(e)
  if (!key) {
    return null
  }
  let parts = []
  if (e.ctrlKey || (IS_MAC && e.metaKey)) {
    parts.push("Ctrl")
  }
  if (e.altKey) {
    parts.push("Alt")
  }
  if (e.shiftKey) {
    parts.push("Shift")
  }
  parts.push(key)
  return parts.join(" + ")
}

/** Splits "Ctrl + Num +" into ["Ctrl", "Num +"] */
export function splitShortcut(shortcut) {
  return String(shortcut || "").split(" + ")
}

const ACCEL_KEYS = {
  "Num +": "numadd",
  "Num -": "numsub",
  "Num *": "nummult",
  "Num /": "numdiv",
  "Num .": "numdec",
  "Page Up": "PageUp",
  "Page Down": "PageDown",
  Esc: "Escape",
  Enter: "Return",
  "+": "Plus"
}

/** Electron accelerator string, only used to show shortcuts in the menu */
export function toAccelerator(shortcut) {
  if (!shortcut) {
    return undefined
  }
  let parts = splitShortcut(shortcut)
  let key = parts.pop()
  let m = /^Num (\d)$/.exec(key)
  key = m ? `num${m[1]}` : ACCEL_KEYS[key] || key
  return [...parts, key].join("+")
}

const keyOf = (b) => `${b.key}\u0001${b.action}`

/** Is this binding exactly as in the defaults? */
export function isDefaultBinding(b) {
  return DEFAULT_BINDINGS.some((d) => d.key === b.key && d.action === b.action && d.enabled === (b.enabled !== false))
}

/** Is the list of bindings of this action the same as the defaults? */
export function actionIsDefault(action, bindings) {
  let mine = bindings.filter((b) => b.action === action && b.key)
  let defaults = DEFAULT_BINDINGS.filter((d) => d.action === action)
  return mine.length === defaults.length && mine.every(isDefaultBinding)
}

/** The bindings of an action restored to the defaults, the others kept */
export function resetActionBindings(action, bindings) {
  let out = bindings.filter((b) => b.action !== action)
  for (let d of DEFAULT_BINDINGS.filter((x) => x.action === action)) {
    out.push({ ...d })
  }
  return out
}

/** Full list -> what differs from the defaults */
export function toOverrides(list) {
  let byKey = new Map(list.map((b) => [keyOf(b), b]))
  let defaults = {}
  for (let d of DEFAULT_BINDINGS) {
    let b = byKey.get(keyOf(d))
    if (!b) {
      defaults[keyOf(d)] = { removed: true }
    } else if (b.enabled !== d.enabled) {
      defaults[keyOf(d)] = { enabled: b.enabled }
    }
  }
  let defaultKeys = new Set(DEFAULT_BINDINGS.map(keyOf))
  let seen = new Set()
  let custom = []
  for (let b of list) {
    let k = keyOf(b)
    if (!defaultKeys.has(k) && !seen.has(k)) {
      seen.add(k)
      custom.push({ key: b.key, action: b.action, enabled: b.enabled })
    }
  }
  return { defaults, custom }
}

/** Saved overrides -> full list: the defaults (changed/removed), then the user's own */
export function fromOverrides(overrides) {
  let ov = overrides && typeof overrides === "object" ? overrides : {}
  let changed = ov.defaults && typeof ov.defaults === "object" ? ov.defaults : {}
  let list = []
  for (let d of DEFAULT_BINDINGS) {
    let o = changed[keyOf(d)]
    if (o && o.removed) {
      continue
    }
    list.push({ ...d, enabled: o && typeof o.enabled === "boolean" ? o.enabled : d.enabled })
  }
  for (let b of sanitize(ov.custom) || []) {
    if (!list.some((x) => keyOf(x) === keyOf(b))) {
      list.push(b)
    }
  }
  return list
}

function sanitize(list) {
  if (!Array.isArray(list)) {
    return null
  }
  let out = []
  for (let b of list) {
    if (b && typeof b.key === "string" && b.key && ACTION_BY_ID.has(b.action)) {
      out.push({ key: b.key, action: b.action, enabled: b.enabled !== false })
    }
  }
  return out
}

let instance
class Keymap extends EventEmitter {
  constructor() {
    if (!instance) {
      super()
      instance = this
      this.handlers = {}
      this.paused = false
      this._load()
    }
    return instance
  }

  _load() {
    let old = sanitize(UserSettings.keyboardBindings)
    if (old) {
      // a full list saved by an earlier test build: keep it, as overrides
      UserSettings.keyboardOverrides = toOverrides(old)
      UserSettings.keyboardBindings = undefined
    }
    this.bindings = fromOverrides(UserSettings.keyboardOverrides)
  }

  /** @param {Object<string, Function>} handlers action id -> function */
  register(handlers) {
    Object.assign(this.handlers, handlers)
  }

  actionLabel(id) {
    let a = ACTION_BY_ID.get(id)
    return a ? a.label : id
  }

  /** The enabled binding that runs for this shortcut */
  resolve(shortcut) {
    return this.bindings.find((b) => b.enabled && b.key === shortcut) || null
  }

  /** First active shortcut of an action (for menu labels and hints) */
  shortcutFor(action) {
    let b = this.bindings.find((x) => x.enabled && x.action === action && this.resolve(x.key) === x)
    return b ? b.key : undefined
  }

  acceleratorFor(action) {
    return toAccelerator(this.shortcutFor(action))
  }

  save(bindings) {
    let list = sanitize(bindings) || []
    let overrides = toOverrides(list)
    UserSettings.keyboardOverrides = overrides
    // same order as after a restart
    this.bindings = fromOverrides(overrides)
    this.emit("change")
  }

  reset() {
    UserSettings.keyboardOverrides = undefined
    this._load()
    this.emit("change")
  }

  /**
   * Runs the action for a keydown event.
   * @returns {boolean} true if a shortcut handled the event
   */
  handle(e) {
    if (this.paused) {
      return false
    }
    let shortcut = shortcutFromEvent(e)
    if (!shortcut) {
      return false
    }
    let binding = this.resolve(shortcut)
    if (!binding) {
      return false
    }
    let action = ACTION_BY_ID.get(binding.action)
    let fn = this.handlers[binding.action]
    if (!fn) {
      return false
    }
    e.preventDefault()
    if (e.repeat && !action.repeat) {
      return true
    }
    try {
      fn()
    } catch (err) {
      console.error(`shortcut ${shortcut} (${binding.action}) failed`, err)
    }
    return true
  }
}

export default new Keymap()
