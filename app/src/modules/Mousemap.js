/**
 * What the mouse buttons and the wheel do. Every button runs one of the same
 * actions as the keyboard shortcuts (Keymap's ACTIONS).
 *
 * Saved as "mouse": { <button id>: {enabled, action}, scrollFirst }. Only
 * what the user changed is saved, so new defaults in later versions apply.
 * Ctrl + wheel always zooms (handled by View) and is not configurable.
 */
import { EventEmitter } from "events"

import { ACTIONS } from "./Keymap.js"
import UserSettings from "./UserSettings.js"

const ACTION_IDS = new Set(ACTIONS.map((a) => a.id))

/**
 * toggleOnly: just a switch (no action to choose).
 * sub: shown indented under the button above it.
 */
export const MOUSE_BUTTONS = [
  { id: "left", label: "Left button", enabled: false, action: "next" },
  { id: "leftDouble", label: "Left button double-click", sub: true, enabled: true, action: "toggleFullscreen" },
  {
    id: "sideClick",
    label: "Turn page when the left or right side of the picture is clicked",
    sub: true,
    toggleOnly: true,
    enabled: false
  },
  { id: "middle", label: "Middle button", enabled: false, action: "toggleFullscreen" },
  { id: "right", label: "Right button", enabled: true, action: "menu" },
  { id: "back", label: "Back button (X1)", enabled: true, action: "previous" },
  { id: "forward", label: "Forward button (X2)", enabled: true, action: "next" },
  { id: "wheelUp", label: "Mouse wheel up", enabled: true, action: "previous" },
  { id: "wheelDown", label: "Mouse wheel down", enabled: true, action: "next" }
]

const BUTTON_BY_ID = new Map(MOUSE_BUTTONS.map((b) => [b.id, b]))
const DEFAULT_SCROLL_FIRST = true

function saved() {
  let m = UserSettings.get("mouse")
  return m && typeof m === "object" && !Array.isArray(m) ? m : {}
}

class Mousemap extends EventEmitter {
  /** @returns {{enabled: boolean, action: string|null}} */
  get(id) {
    let def = BUTTON_BY_ID.get(id)
    if (!def) {
      return { enabled: false, action: null }
    }
    let o = saved()[id] || {}
    let enabled = typeof o.enabled === "boolean" ? o.enabled : def.enabled
    let action = def.toggleOnly ? null : typeof o.action === "string" && ACTION_IDS.has(o.action) ? o.action : def.action
    return { enabled, action }
  }

  /** @param {{enabled?: boolean, action?: string}} change */
  set(id, change) {
    let def = BUTTON_BY_ID.get(id)
    if (!def) {
      return
    }
    let next = { ...this.get(id), ...change }
    let m = { ...saved() }
    let entry = {}
    if (next.enabled !== def.enabled) {
      entry.enabled = next.enabled
    }
    if (!def.toggleOnly && next.action !== def.action) {
      entry.action = next.action
    }
    if (Object.keys(entry).length) {
      m[id] = entry
    } else {
      delete m[id]
    }
    this._save(m)
  }

  /** Is this button as in the defaults? */
  isDefault(id) {
    return !saved()[id]
  }

  /** Wheel: scroll a picture that is bigger than the window before turning the page */
  get scrollFirst() {
    let v = saved().scrollFirst
    return typeof v === "boolean" ? v : DEFAULT_SCROLL_FIRST
  }

  set scrollFirst(value) {
    let m = { ...saved() }
    if (value === DEFAULT_SCROLL_FIRST) {
      delete m.scrollFirst
    } else {
      m.scrollFirst = !!value
    }
    this._save(m)
  }

  reset() {
    this._save(undefined)
  }

  _save(m) {
    UserSettings.set("mouse", m && Object.keys(m).length ? m : undefined)
    this.emit("change")
  }
}

export default new Mousemap()
