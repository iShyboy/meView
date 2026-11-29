const remote = require("@electron/remote")
const { Menu, MenuItem } = remote

import Keymap from "../modules/Keymap.js"
import Locale from "../modules/Locale.js"
import UserSettings from "../modules/UserSettings.js"

/**
 * The ☰ menu in the title bar.
 *
 * The shortcuts shown next to the items come from the Keyboard settings;
 * they are only labels (meView handles the keys itself), so changing a
 * shortcut never needs a restart.
 */
export default class AppMenu {
  /**
   * @param {Object<string, Function>} actions action id -> function (same ids as Keymap)
   * @param {() => {slideshow: {playing: boolean, paused: boolean}, sidepanel: boolean, opened: boolean}} getState
   */
  constructor(actions, getState) {
    this.actions = actions
    this.getState = getState
  }

  _item(label, action, extra = {}) {
    let options = {
      label: Locale.__(label),
      click: () => this.run(action),
      ...extra
    }
    let accelerator = action ? Keymap.acceleratorFor(action) : undefined
    if (accelerator) {
      try {
        return new MenuItem({ ...options, accelerator, registerAccelerator: false })
      } catch (err) {
        // a key Electron can't display: show the item without it
      }
    }
    return new MenuItem(options)
  }

  run(action) {
    let fn = this.actions[action]
    if (fn) {
      fn()
    }
  }

  _submenu(label, items) {
    let menu = new Menu()
    items.forEach((i) => menu.append(i))
    return new MenuItem({ label: Locale.__(label), submenu: menu })
  }

  _separator() {
    return new MenuItem({ type: "separator" })
  }

  build() {
    let state = this.getState()
    let ss = state.slideshow
    let menu = new Menu()
    let opened = state.opened

    ;[
      this._item("Open File", "openFile"),
      this._item("Open Folder", "openFolder"),
      this._item("Open Folder Recursive", "openFolderRecursive"),
      this._item("Select Folder", "selectFolder"),
      this._separator(),
      this._submenu("Navigate", [
        this._item("Next Image", "next", { enabled: opened }),
        this._item("Previous Image", "previous", { enabled: opened }),
        this._item("First Image", "first", { enabled: opened }),
        this._item("Last Image", "last", { enabled: opened }),
        this._separator(),
        this._item("Next Compressed File/Folder", "nextArchive", { enabled: opened }),
        this._item("Previous Compressed File/Folder", "previousArchive", { enabled: opened }),
        this._separator(),
        this._item("Random Image", "random", { enabled: opened }),
        this._item("Shuffle", "shuffle", { enabled: opened })
      ]),
      this._submenu("View", [
        this._item("Zoom In", "zoomIn", { enabled: opened }),
        this._item("Zoom Out", "zoomOut", { enabled: opened }),
        this._item("Fit to Window", "zoomFit", { enabled: opened, type: "radio", checked: state.viewMode === "fit" }),
        this._item("Fit Width", "fitWidth", { enabled: opened, type: "radio", checked: state.viewMode === "width" }),
        this._item("Fit Height", "fitHeight", { enabled: opened, type: "radio", checked: state.viewMode === "height" }),
        this._item("Original Size", "zoomActual", {
          enabled: opened,
          type: "radio",
          checked: state.viewMode === "original"
        }),
        this._separator(),
        this._item("Thumbnail Panel", "toggleSidepanel", { type: "checkbox", checked: state.sidepanel }),
        this._item("Toggle Fullscreen", "toggleFullscreen")
      ]),
      this._submenu("Video", [
        this._item("Play/Pause", "playPause"),
        this._item("Forward", "forward"),
        this._item("Rewind", "rewind")
      ]),
      this._submenu("Slideshow", [
        new MenuItem({
          label: Locale.__("Start"),
          enabled: opened && !ss.playing,
          click: () => this.run("slideshowStart")
        }),
        new MenuItem({
          label: Locale.__(ss.playing && ss.paused ? "Continue" : "Pause"),
          enabled: ss.playing,
          click: () => this.run("slideshowPause")
        }),
        new MenuItem({
          label: Locale.__("Stop"),
          enabled: ss.playing,
          click: () => this.run("slideshowStop")
        }),
        this._separator(),
        new MenuItem({
          label: Locale.__("Shuffle"),
          type: "checkbox",
          checked: UserSettings.slideshowShuffled,
          click: (item) => {
            UserSettings.slideshowShuffled = item.checked
          }
        })
      ]),
      this._separator(),
      this._item("Show in File Browser", "showInFileBrowser", { enabled: opened }),
      this._item("Show in Default Viewer", "openDefaultViewer", { enabled: opened }),
      this._separator(),
      this._item("Settings", "settings"),
      this._submenu("Help", [
        this._item("meView on github", "openRepository"),
        this._item("Report a Bug", "openIssues"),
        this._separator(),
        this._item("About meView", "about")
      ])
    ].forEach((i) => menu.append(i))

    if (UserSettings.developerMode) {
      menu.append(
        this._submenu("Developer", [
          this._item("Reload", "reload"),
          this._item("Open Appdata Folder", "openAppdata"),
          this._item("Toggle Developer Tools", "devtools")
        ])
      )
    }
    menu.append(this._separator())
    menu.append(this._item("Quit", "quit"))
    return menu
  }

  popup(x, y) {
    let menu = this.build()
    menu.popup({ window: remote.getCurrentWindow(), x, y })
  }

  /** macOS keeps a menu in the top bar; elsewhere the window has none */
  reload() {
    if (process.platform === "darwin") {
      Menu.setApplicationMenu(this.build())
    }
  }
}
