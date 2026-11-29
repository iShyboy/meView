import { EventEmitter } from "events"
import { ipcRenderer } from "electron"

import Keymap, { ACTIONS, shortcutFromEvent, actionIsDefault, resetActionBindings } from "../modules/Keymap.js"
import Locale from "../modules/Locale.js"
import Mousemap, { MOUSE_BUTTONS } from "../modules/Mousemap.js"
import Theme from "../modules/Theme.js"
import UserSettings from "../modules/UserSettings.js"
import * as Win32 from "../modules/Win32.js"

import { languages, supportedArchivesFormats } from "../../config.json"

const t = (...args) => Locale.__(...args)

function h(tag, attrs = {}, ...children) {
  let e = document.createElement(tag)
  for (let [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) {
      continue
    }
    if (k === "class") {
      e.className = v
    } else if (k === "text") {
      e.textContent = v
    } else if (k.startsWith("on")) {
      e.addEventListener(k.slice(2), v)
    } else if (v === true) {
      e.setAttribute(k, "")
    } else {
      e.setAttribute(k, v)
    }
  }
  for (let c of children.flat(Infinity)) {
    if (c !== null && c !== undefined && c !== false) {
      e.append(c)
    }
  }
  return e
}

/** Locale strings may contain <kbd> tags (they come from our own locale files) */
function rich(tag, className, str, attrs = {}) {
  let e = h(tag, { class: className, ...attrs })
  if (/<\/?kbd>/.test(str)) {
    e.innerHTML = str
  } else {
    e.textContent = str
  }
  return e
}

let idCounter = 0
const uid = () => `sd-${++idCounter}`

/**
 * The settings window, in the style of BandiView: tabs on the left, grouped
 * rows on the right. Changes apply right away; OK closes.
 */
export default class SettingsDialog extends EventEmitter {
  constructor() {
    super()
    this.container = document.getElementById("settingscontainer")
    this.tab = "general"
    this.capture = null
    this.kbRows = null
    this.container.addEventListener("mousedown", (e) => {
      if (e.target === this.container) {
        this.hide()
      }
    })
    // the shortcut recorder sees keys before anything else
    window.addEventListener("keydown", (e) => this._onCaptureKey(e), true)
    Locale.on("change", () => {
      if (this.visible) {
        this.render()
      }
    })
  }

  get visible() {
    return !this.container.classList.contains("hidden")
  }

  get tabs() {
    return [
      { id: "general", icon: "fa-cog", label: "General", render: () => this.renderGeneral() },
      { id: "view", icon: "fa-desktop", label: "View", render: () => this.renderView() },
      { id: "image", icon: "fa-search-plus", label: "Image & Zoom", render: () => this.renderImage() },
      { id: "video", icon: "fa-film", label: "Video", render: () => this.renderVideo() },
      { id: "slideshow", icon: "fa-play-circle-o", label: "Slideshow", render: () => this.renderSlideshow() },
      { id: "archives", icon: "fa-file-archive-o", label: "Archives", render: () => this.renderArchives() },
      { id: "keyboard", icon: "fa-keyboard-o", label: "Keyboard", render: () => this.renderKeyboard() },
      { id: "mouse", icon: "fa-hand-pointer-o", label: "Mouse", render: () => this.renderMouse() },
      { id: "contextmenu", icon: "fa-mouse-pointer", label: "Context Menu", render: () => this.renderContextMenu() },
      { id: "advanced", icon: "fa-wrench", label: "Advanced", render: () => this.renderAdvanced() }
    ]
  }

  show(tab) {
    if (tab) {
      this.tab = tab
    }
    this.kbRows = null
    this.container.classList.remove("hidden")
    this.render()
    let selected = this.container.querySelector(".sd-nav button.selected")
    if (selected) {
      selected.focus()
    }
  }

  hide() {
    this.capture = null
    this.container.classList.add("hidden")
    this.container.replaceChildren()
    this.emit("hide")
  }

  render() {
    let tabs = this.tabs
    let current = tabs.find((x) => x.id === this.tab) || tabs[0]
    this.tab = current.id
    let nav = h(
      "nav",
      { class: "sd-nav", role: "tablist", "aria-orientation": "vertical" },
      tabs.map((tab) =>
        h(
          "button",
          {
            type: "button",
            role: "tab",
            class: tab.id === current.id ? "selected" : "",
            "aria-selected": String(tab.id === current.id),
            onclick: () => {
              this.tab = tab.id
              this.capture = null
              this.render()
              this.container.querySelector(".sd-nav button.selected").focus()
            }
          },
          h("i", { class: `fa ${tab.icon}`, "aria-hidden": "true" }),
          h("span", { text: t(tab.label) })
        )
      )
    )
    let content = h("div", { class: "sd-content", role: "tabpanel" }, h("h2", { text: t(current.label) }), current.render())
    let dialog = h(
      "div",
      { class: "sd", role: "dialog", "aria-modal": "true", "aria-label": t("Settings") },
      h(
        "div",
        { class: "sd-header" },
        h("img", { src: "assets/icon.png", alt: "" }),
        h("div", { class: "title", text: t("meView Settings") }),
        h(
          "button",
          { type: "button", class: "sd-close", title: t("Close"), "aria-label": t("Close"), onclick: () => this.hide() },
          h("i", { class: "fa fa-times", "aria-hidden": "true" })
        )
      ),
      nav,
      content,
      h(
        "div",
        { class: "sd-footer" },
        h("button", {
          type: "button",
          class: "btn link",
          text: t("Reset to default settings"),
          onclick: () => this.emit("resetall")
        }),
        h("button", { type: "button", class: "btn primary", text: t("OK"), onclick: () => this.hide() })
      )
    )
    let scroll = this.container.querySelector(".sd-content")
    let keepScroll = scroll && this._lastRenderedTab === current.id ? scroll.scrollTop : 0
    this.container.replaceChildren(dialog)
    this._lastRenderedTab = current.id
    dialog.querySelector(".sd-content").scrollTop = keepScroll
  }

  /* ---------- building blocks ---------- */

  group(title, ...rows) {
    return [title ? h("h3", { text: t(title) }) : null, h("div", { class: "sd-group" }, rows)]
  }

  row({ label, hint, control, sub = false, disabled = false, labelFor }) {
    return h(
      "div",
      { class: `sd-row${sub ? " sub" : ""}${disabled ? " disabled" : ""}` },
      h(
        "div",
        { class: "text" },
        labelFor ? rich("label", "label", label, { for: labelFor }) : rich("span", "label", label),
        hint ? rich("span", "hint", hint) : null
      ),
      h("div", { class: "control" }, control)
    )
  }

  switchRow(label, key, { hint, sub, disabled, onChange, value } = {}) {
    let id = uid()
    let input = h("input", { type: "checkbox", id, role: "switch", disabled })
    input.checked = value !== undefined ? !!value : !!UserSettings.get(key)
    input.addEventListener("change", () => {
      if (key) {
        UserSettings.set(key, input.checked)
      }
      if (onChange) {
        onChange(input.checked)
      }
    })
    let control = h("span", { class: "switch" }, input, h("span", { class: "track", "aria-hidden": "true" }))
    return this.row({ label: t(label), hint: hint && t(hint), control, sub, disabled, labelFor: id })
  }

  selectRow(label, key, options, { hint, onChange, value } = {}) {
    let id = uid()
    let current = value !== undefined ? value : UserSettings.get(key)
    let select = h(
      "select",
      { id },
      options.map(([v, text]) => {
        let o = h("option", { value: v, text })
        o.selected = v === current
        return o
      })
    )
    select.addEventListener("change", () => {
      if (key) {
        UserSettings.set(key, select.value)
      }
      if (onChange) {
        onChange(select.value)
      }
    })
    return this.row({ label: t(label), hint: hint && t(hint), control: select, labelFor: id })
  }

  numberRow(label, key, { min, max, step = 1, unit, hint, onChange, sub, disabled } = {}) {
    let id = uid()
    let input = h("input", { type: "number", id, min, max, step, disabled })
    input.value = UserSettings.get(key)
    input.addEventListener("change", () => {
      let v = parseInt(input.value, 10)
      if (!Number.isFinite(v)) {
        v = parseInt(UserSettings.get(key), 10) || min
      }
      v = Math.max(min, Math.min(max, v))
      input.value = v
      UserSettings.set(key, v)
      if (onChange) {
        onChange(v)
      }
    })
    let control = [input, unit ? h("span", { class: "unit", text: t(unit) }) : null]
    return this.row({ label: t(label), hint: hint && t(hint), control, sub, disabled, labelFor: id })
  }

  segmentedRow(label, options, value, onChange, { hint } = {}) {
    let seg = h(
      "div",
      { class: "segmented", role: "radiogroup", "aria-label": t(label) },
      options.map(([v, text, icon]) =>
        h(
          "button",
          {
            type: "button",
            role: "radio",
            class: v === value ? "selected" : "",
            "aria-checked": String(v === value),
            onclick: () => {
              onChange(v)
              this.render()
            }
          },
          icon ? h("i", { class: `fa ${icon}`, "aria-hidden": "true" }) : null,
          text
        )
      )
    )
    return this.row({ label: t(label), hint: hint && t(hint), control: seg })
  }

  /* ---------- tabs ---------- */

  renderGeneral() {
    let langs = Object.entries(languages).sort((a, b) => a[1].localeCompare(b[1]))
    return [
      this.group(
        null,
        this.selectRow("Language", null, langs, {
          value: Locale.i18n.getLocale(),
          onChange: (lang) => Locale.setLocale(lang)
        }),
        this.switchRow("settings.general.closewithesc", "closeWithESC"),
        this.switchRow("settings.general.reopenlast", null, {
          value: UserSettings.reopenLastFile,
          onChange: (v) => {
            UserSettings.reopenLastFile = v
          }
        }),
        this.switchRow("settings.general.savepath", null, {
          value: UserSettings.savePath,
          onChange: (v) => {
            UserSettings.savePath = v
          }
        })
      ),
      this.group(
        "Navigation",
        this.selectRow(
          "settings.general.folderendbehaviour",
          "folderendbehaviour",
          [
            ["nextfolder", t("Open the next archive or folder")],
            ["openselectfolder", t("Open Select Folder")],
            ["loopfolder", t("Loop Folder")],
            ["donothing", t("Do nothing")]
          ],
          { value: UserSettings.folderEndBehaviour }
        )
      )
    ]
  }

  renderView() {
    let panelOpen = UserSettings.sidepanelOpen
    let statusbar = !!UserSettings.statusbarEnabled
    return [
      this.group(
        "Theme",
        this.segmentedRow(
          "Color theme",
          [
            ["system", t("System"), "fa-desktop"],
            ["light", t("Light"), "fa-sun-o"],
            ["dark", t("Dark"), "fa-moon-o"]
          ],
          Theme.mode,
          (mode) => Theme.setMode(mode),
          { hint: "hint.theme" }
        )
      ),
      this.group(
        "Thumbnail Panel",
        this.switchRow("Show the thumbnail panel", null, {
          value: panelOpen,
          onChange: (v) => {
            UserSettings.sidepanelOpen = v
            this.render()
          }
        }),
        this.segmentedRow(
          "Folders inside archives",
          [
            ["sections", t("Sections")],
            ["tree", t("Tree view")]
          ],
          UserSettings.sidepanelView,
          (v) => UserSettings.set("UI.sidepanel.view", v),
          { hint: "hint.panelview" }
        ),
        this.switchRow("Hide in fullscreen", "UI.sidepanel.hideInFullscreen", { sub: true })
      ),
      this.group(
        "Title bar and status bar",
        this.switchRow("Hide the title bar in fullscreen", "UI.menubar.autohide"),
        this.switchRow("Show the status bar", "UI.statusbar.enabled", {
          onChange: () => this.render()
        }),
        this.switchRow("Hide in fullscreen", "UI.statusbar.autohide", { sub: true, disabled: !statusbar })
      )
    ]
  }

  renderImage() {
    return [
      this.group(
        null,
        this.selectRow(
          "Default view",
          "viewer.mode",
          [
            ["fit", t("Fit to Window")],
            ["width", t("Fit Width")],
            ["height", t("Fit Height")],
            ["original", t("Original Size")]
          ],
          { value: UserSettings.viewMode, hint: "hint.viewmode" }
        ),
        this.switchRow("Enlarge small pictures to fit the window", "viewer.enlargeSmall", {
          value: UserSettings.enlargeSmall
        }),
        this.switchRow("Reset the zoom when changing files", "viewer.resetZoom", { value: UserSettings.resetZoom })
      ),
      h("p", { class: "sd-note", text: t("hint.zoom") })
    ]
  }

  renderVideo() {
    let ui = !!UserSettings.playbackUIEnabled
    return [
      this.group(
        null,
        this.switchRow("Autoplay", "video.autoplay"),
        this.switchRow("Loop", "video.loop"),
        this.switchRow("Mute", "video.muted"),
        this.numberRow("Skip interval", "video.skipInterval", {
          min: 1,
          max: 600,
          unit: "seconds",
          hint: "settings.info.skipinterval"
        })
      ),
      this.group(
        "Player controls",
        this.switchRow("Show the player controls", "UI.playback.enabled", { onChange: () => this.render() }),
        this.switchRow("Hide in fullscreen", "UI.playback.autohide", { sub: true, disabled: !ui }),
        this.switchRow("Hide when idling", "UI.playback.idle", { sub: true, disabled: !ui })
      )
    ]
  }

  renderSlideshow() {
    return this.group(
      null,
      this.numberRow("Slideshow interval", "slideshow.interval", { min: 1, max: 3600, unit: "seconds" }),
      this.switchRow("settings.slideshow.startfullscreen", "slideshow.startfullscreen"),
      this.switchRow("settings.slideshow.waitforvideo", "slideshow.videofull"),
      this.switchRow("settings.slideshow.loopvideo", "slideshow.videoloop"),
      this.switchRow("Shuffle", "slideshow.shuffled")
    )
  }

  renderArchives() {
    let status = h("span", { class: "hint", text: t("Checking…") })
    ipcRenderer.invoke("archive:info").then((info) => {
      if (!info || !info.found) {
        status.textContent = t("hint.no7zip")
      } else {
        status.textContent = `7-Zip ${info.version || ""}${info.rar === false ? ` (${t("without RAR support")})` : ""}`
      }
    })
    return [
      this.group(
        "Memory cache",
        this.numberRow("Cache size", "archive.cacheSizeMB", {
          min: 256,
          max: 8192,
          step: 256,
          unit: "MB",
          hint: "hint.cache",
          onChange: (mb) => ipcRenderer.invoke("archive:cache-limit", mb)
        })
      ),
      this.group(
        "Formats",
        this.row({
          label: supportedArchivesFormats.map((f) => f.toUpperCase()).join(", "),
          hint: t("hint.formats"),
          control: null
        }),
        h("div", { class: "sd-row" }, h("div", { class: "text" }, h("span", { class: "label", text: t("Archive engine") }), status))
      )
    ]
  }

  renderContextMenu() {
    let isWin = process.platform === "win32"
    let installed = !!UserSettings.windowsContextMenuInstalled
    let button = h("button", {
      type: "button",
      class: "btn",
      disabled: !isWin,
      text: installed ? t("Uninstall") : t("Install"),
      onclick: async () => {
        button.disabled = true
        try {
          if (UserSettings.windowsContextMenuInstalled) {
            await Win32.windowsUninstallContextMenu()
          } else {
            await Win32.windowsInstallContextMenu()
          }
        } catch (err) {
          this.emit("error", err.message)
        }
        this.render()
      }
    })
    return [
      this.group(
        null,
        this.row({
          label: t("settings.os.wincontext"),
          hint: isWin ? t("settings.info.wincontext") : t("hint.windowsonly"),
          control: button,
          disabled: !isWin
        })
      )
    ]
  }

  renderAdvanced() {
    return [
      this.group(
        null,
        this.switchRow("settings.advanced.devmode", null, {
          value: UserSettings.developerMode,
          onChange: (v) => {
            UserSettings.developerMode = v
          }
        }),
        this.row({
          label: t("Open Appdata Folder"),
          control: h("button", { type: "button", class: "btn", text: t("Open"), onclick: () => this.emit("openappdata") })
        })
      )
    ]
  }

  /* ---------- keyboard ---------- */

  /** <select> of every action, grouped like in the Keyboard tab */
  _actionSelect(selected, { placeholder, disabled, label } = {}) {
    let groups = new Map()
    for (let a of ACTIONS) {
      if (!groups.has(a.group)) {
        groups.set(a.group, [])
      }
      groups.get(a.group).push(a)
    }
    return h(
      "select",
      { "aria-label": label || t("Action"), disabled },
      placeholder ? h("option", { value: "", text: t(placeholder) }) : null,
      [...groups.entries()].map(([group, actions]) =>
        h(
          "optgroup",
          { label: t(group) },
          actions.map((a) => {
            let o = h("option", { value: a.id, text: t(a.label) })
            o.selected = a.id === selected
            return o
          })
        )
      )
    )
  }

  renderMouse() {
    let rowFor = (button) => {
      let cfg = Mousemap.get(button.id)
      let id = uid()
      let input = h("input", { type: "checkbox", id, role: "switch" })
      input.checked = cfg.enabled
      let select = null
      if (!button.toggleOnly) {
        select = this._actionSelect(cfg.action, { disabled: !cfg.enabled, label: t(button.label) })
        select.classList.add("mouse-action")
        select.addEventListener("change", () => {
          Mousemap.set(button.id, { action: select.value })
          this.render()
        })
      }
      input.addEventListener("change", () => {
        Mousemap.set(button.id, { enabled: input.checked })
        this.render()
      })
      let toggle = h("span", { class: "switch" }, input, h("span", { class: "track", "aria-hidden": "true" }))
      return this.row({ label: t(button.label), control: [select, toggle], sub: !!button.sub, labelFor: id })
    }
    let rows = (ids) => MOUSE_BUTTONS.filter((b) => ids.includes(b.id)).map(rowFor)
    return [
      h("p", { class: "sd-note", text: t("hint.mouse") }),
      this.group(null, rows(["left", "leftDouble", "sideClick", "middle", "right"])),
      this.group(null, rows(["back", "forward"])),
      this.group(
        null,
        rows(["wheelUp", "wheelDown"]),
        this.switchRow("Scroll a picture bigger than the window before turning the page", null, {
          value: Mousemap.scrollFirst,
          hint: "hint.scrollfirst",
          onChange: (v) => {
            Mousemap.scrollFirst = v
          }
        }),
        this.row({ label: t("Ctrl + mouse wheel"), control: h("span", { class: "unit", text: t("Zoom In") + " / " + t("Zoom Out") }) })
      ),
      h(
        "div",
        { class: "sd-row", style: "padding-left:0" },
        h("button", {
          type: "button",
          class: "btn",
          text: t("Restore default mouse actions"),
          onclick: () => {
            Mousemap.reset()
            this.render()
          }
        })
      )
    ]
  }

  _commitKeyboard() {
    Keymap.save(this.kbRows.filter((r) => r.key && r.action))
  }

  renderKeyboard() {
    if (!this.kbRows) {
      this.kbRows = Keymap.bindings.map((b) => ({ ...b }))
    }
    let rows = this.kbRows
    // the first enabled row of a key is the one that runs
    let byKey = new Map()
    rows.forEach((r) => {
      if (r.key) {
        if (!byKey.has(r.key)) {
          byKey.set(r.key, [])
        }
        byKey.get(r.key).push(r)
      }
    })
    let activeFor = (key) => (byKey.get(key) || []).find((r) => r.enabled && r.action)

    let groups = new Map()
    for (let a of ACTIONS) {
      if (!groups.has(a.group)) {
        groups.set(a.group, [])
      }
      groups.get(a.group).push(a)
    }
    let actionSelect = (r) => {
      let select = h(
        "select",
        { "aria-label": t("Action") },
        h("option", { value: "", text: t("Choose an action…") }),
        [...groups.entries()].map(([group, actions]) =>
          h(
            "optgroup",
            { label: t(group) },
            actions.map((a) => {
              let o = h("option", { value: a.id, text: t(a.label) })
              o.selected = a.id === r.action
              return o
            })
          )
        )
      )
      select.addEventListener("change", () => {
        r.action = select.value
        if (r.action && r.key) {
          this._makeActive(r)
        }
        this._commitKeyboard()
        this.render()
      })
      return select
    }

    let body = []
    let shownConflict = new Set()
    let all = [...rows, { key: "", action: "", enabled: true, blank: true }]
    all.forEach((r) => {
      let listening = this.capture === r
      let capture = h("button", {
        type: "button",
        class: `capture${listening ? " listening" : ""}${!r.key && !listening ? " none" : ""}`,
        text: listening ? t("Press a key…") : r.key || t("Click to set"),
        title: t("Click, then press the new shortcut (Esc cancels)"),
        onclick: () => {
          if (r.blank) {
            delete r.blank
            rows.push(r)
          }
          this.capture = r
          this.render()
        }
      })
      let check = h("input", { type: "checkbox", "aria-label": t("Enabled"), disabled: r.blank })
      check.checked = !!r.enabled
      check.addEventListener("change", () => {
        r.enabled = check.checked
        if (r.enabled) {
          this._makeActive(r)
        }
        this._commitKeyboard()
        this.render()
      })
      let remove = r.blank
        ? null
        : h(
            "button",
            {
              type: "button",
              class: "kb-remove",
              title: t("Remove"),
              "aria-label": t("Remove"),
              onclick: () => {
                rows.splice(rows.indexOf(r), 1)
                if (this.capture === r) {
                  this.capture = null
                }
                this._commitKeyboard()
                this.render()
              }
            },
            h("i", { class: "fa fa-trash-o", "aria-hidden": "true" })
          )
      let resetOne =
        r.blank || !r.action || actionIsDefault(r.action, rows)
          ? null
          : h(
              "button",
              {
                type: "button",
                class: "kb-remove",
                title: t("Restore the default shortcuts of this action"),
                "aria-label": t("Restore the default shortcuts of this action"),
                onclick: () => {
                  this.capture = null
                  this.kbRows = resetActionBindings(r.action, rows)
                  this._commitKeyboard()
                  this.render()
                }
              },
              h("i", { class: "fa fa-undo", "aria-hidden": "true" })
            )
      body.push(
        h(
          "tr",
          { class: r.enabled || r.blank ? "" : "off" },
          h("td", { class: "col-check" }, check),
          h("td", {}, h("div", { class: "kb-key" }, capture)),
          h("td", {}, actionSelect(r)),
          h("td", { class: "col-tools" }, resetOne, remove)
        )
      )
      let same = r.key ? byKey.get(r.key).filter((x) => x.action) : []
      if (same.length > 1 && !shownConflict.has(r.key)) {
        shownConflict.add(r.key)
        let active = activeFor(r.key)
        body.push(
          h(
            "tr",
            { class: "kb-conflict" },
            h(
              "td",
              { colspan: "4" },
              h(
                "div",
                { class: "box", role: "note" },
                h("i", { class: "fa fa-exclamation-triangle", "aria-hidden": "true" }),
                h("span", {
                  text: t("kb.conflict", r.key, same.map((x) => t(Keymap.actionLabel(x.action))).join(", "))
                }),
                same.map((x) =>
                  h("button", {
                    type: "button",
                    class: `btn${x === active ? " primary" : ""}`,
                    "aria-pressed": String(x === active),
                    text: t("Use for %s", t(Keymap.actionLabel(x.action))),
                    onclick: () => {
                      this._makeActive(x)
                      this._commitKeyboard()
                      this.render()
                    }
                  })
                )
              )
            )
          )
        )
      }
    })

    return [
      h("p", { class: "sd-note", text: t("hint.keyboard") }),
      h(
        "table",
        { class: "kb-table" },
        h(
          "thead",
          {},
          h(
            "tr",
            {},
            h("th", { class: "col-check", text: t("Enabled") }),
            h("th", { text: t("Shortcut") }),
            h("th", { text: t("Action") }),
            h("th", {})
          )
        ),
        h("tbody", {}, body)
      ),
      h(
        "div",
        { class: "sd-row", style: "padding-left:0" },
        h("button", {
          type: "button",
          class: "btn",
          text: t("Restore default shortcuts"),
          onclick: () => {
            this.capture = null
            Keymap.reset()
            this.kbRows = null
            this.render()
          }
        })
      )
    ]
  }

  /** Enables a binding and disables the others that use the same key */
  _makeActive(row) {
    row.enabled = true
    for (let r of this.kbRows) {
      if (r !== row && r.key === row.key && r.action) {
        r.enabled = false
      }
    }
  }

  _onCaptureKey(e) {
    if (!this.capture || !this.visible) {
      return
    }
    e.preventDefault()
    e.stopImmediatePropagation()
    let row = this.capture
    if (e.key === "Escape" && !e.ctrlKey && !e.altKey && !e.shiftKey) {
      this.capture = null
      if (!row.key && !row.action) {
        this.kbRows.splice(this.kbRows.indexOf(row), 1)
      }
      this.render()
      return
    }
    let shortcut = shortcutFromEvent(e)
    if (!shortcut) {
      // a lone Ctrl/Alt/Shift: wait for the real key
      return
    }
    row.key = shortcut
    this.capture = null
    if (row.action) {
      this._makeActive(row)
    }
    this._commitKeyboard()
    this.render()
  }
}
