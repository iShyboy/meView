import { EventEmitter } from "events"
import { join } from "path"
import { shell, ipcRenderer } from "electron"
const remote = require("@electron/remote")

import { repository, bugs } from "../../package.json"
import Keymap from "./Keymap.js"
import Locale from "./Locale.js"
import Theme from "./Theme.js"
import UserSettings from "./UserSettings.js"
import Viewer from "./Viewer.js"
import * as win32 from "./Win32.js"

import About from "../controllers/About.js"
import AppMenu from "../controllers/AppMenu.js"
import IdleTimer from "../controllers/IdleTimer.js"
import MouseActions from "../controllers/MouseActions.js"
import Language from "../controllers/Language.js"
import SettingsDialog from "../controllers/SettingsDialog.js"
import Statusbar from "../controllers/Statusbar.js"
import Titlebar from "../controllers/Titlebar.js"
import Viewport from "../controllers/Viewport.js"

import { fileFilter } from "../../config.json"

const { dialog, BrowserWindow, app } = remote

/** Keys typed into these never trigger shortcuts */
function isTextInput(el) {
  if (!el) {
    return false
  }
  let tag = el.tagName
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || el.isContentEditable
}

class Window extends EventEmitter {
  constructor() {
    super()
    this.currentWindow = remote.getCurrentWindow()
    this.selectFolderWindow = null
    this.isFullscreen = this.currentWindow.isFullScreen()

    this.about = new About()
    this.idletimer = new IdleTimer()
    this.language = new Language()
    this.settings = new SettingsDialog()
    this.statusbar = new Statusbar()
    this.titlebar = new Titlebar()
    this.viewport = new Viewport()

    this.actions = this._actions()
    Keymap.register(this.actions)
    this.appmenu = new AppMenu(this.actions, () => ({
      slideshow: Viewer.slideshowState,
      sidepanel: Viewer.sidepanel.visible,
      viewMode: Viewer.view.scale === null ? Viewer.view.mode : null,
      opened: Viewer.opened
    }))

    this.language.update()
    this._initEventHandlers()
    this._initIPCListeners()
    this.updateChrome()
    this.titlebar.setPanelOpen(Viewer.sidepanel.visible)
    this.appmenu.reload()
    Theme.init().catch((err) => console.error("theme", err))
  }

  /** Everything a shortcut or a menu item can do (ids match Keymap's actions) */
  _actions() {
    let v = Viewer
    return {
      next: () => v.next(),
      previous: () => v.previous(),
      first: () => v.first(),
      last: () => v.last(),
      nextArchive: () => v.openSibling(1),
      previousArchive: () => v.openSibling(-1),
      random: () => v.random(),
      shuffle: () => v.shuffle(),
      scrollUp: () => v.view.scrollBy(-1),
      scrollDown: () => v.view.scrollBy(1),
      zoomIn: () => v.view.zoomIn(),
      zoomOut: () => v.view.zoomOut(),
      zoomFit: () => v.view.zoomFit(),
      zoomActual: () => v.view.zoomActual(),
      fitWidth: () => v.view.fitWidth(),
      fitHeight: () => v.view.fitHeight(),
      toggleSidepanel: () => v.sidepanel.toggle(),
      toggleFullscreen: () => this.setFullscreen(),
      playPause: () => v.togglePlayPause(),
      forward: () => v.forward(),
      rewind: () => v.rewind(),
      slideshow: () => v.slideshowToggle(),
      slideshowStart: () => v.slideshowStart(),
      slideshowPause: () => v.slideshowTogglePause(),
      slideshowStop: () => v.slideshowStop(),
      openFile: () => this.open(false, false),
      openFolder: () => this.open(true, false),
      openFolderRecursive: () => this.open(true, true),
      selectFolder: () => this.showFolderSelector(),
      showInFileBrowser: () => this.showInFileBrowser(),
      openDefaultViewer: () => this.openInDefaultViewer(),
      settings: () => this.openSettings(),
      // from a mouse button: at the pointer; from a key: below the ☰ button
      menu: (e) =>
        e && Number.isFinite(e.clientX) ? this.appmenu.popup(e.clientX, e.clientY) : this.openMenuFromButton(),
      minimize: () => this.currentWindow.minimize(),
      closeWindow: () => this.closeApp(),
      quit: () => this.closeApp(),
      about: () => this.showAbout(),
      openRepository: () => shell.openExternal(repository.url),
      openIssues: () => shell.openExternal(bugs.url),
      reload: () => this.currentWindow.webContents.reloadIgnoringCache(),
      openAppdata: () => shell.openPath(app.getPath("userData")),
      devtools: () => this.currentWindow.webContents.toggleDevTools()
    }
  }

  _initEventHandlers() {
    window.addEventListener("keydown", (e) => this._onKeyDown(e))

    // Alt pressed and released alone opens the menu (like a native menu bar)
    let altAlone = false
    window.addEventListener(
      "keydown",
      (e) => {
        altAlone = e.key === "Alt" && !e.repeat && !e.ctrlKey && !e.shiftKey && !e.metaKey
      },
      true
    )
    window.addEventListener("mousedown", () => (altAlone = false), true)
    window.addEventListener("blur", () => (altAlone = false))
    window.addEventListener("keyup", (e) => {
      if (e.key !== "Alt" || !altAlone) {
        return
      }
      altAlone = false
      e.preventDefault()
      if (!this.settings.visible && !this.about.visible) {
        this.openMenuFromButton()
      }
    })

    document.querySelectorAll(".external").forEach((ext) => {
      ext.addEventListener("click", (e) => {
        e.stopPropagation()
        e.preventDefault()
        shell.openExternal(ext.href)
      })
    })

    // clicks and the wheel over the picture: Settings > Mouse
    this.mouse = new MouseActions(this.actions, {
      isBlocked: () => this.settings.visible || this.about.visible
    })

    this.titlebar.on("togglepanel", () => Viewer.sidepanel.toggle())
    this.titlebar.on("menu", (x, y) => this.appmenu.popup(x, y))
    Viewer.sidepanel.on("visibility", (visible) => this.titlebar.setPanelOpen(visible))

    Viewer.on("current", ({ mediafile, index, total, root }) => {
      let parts = root.replace(/\\/g, "/").split("/").filter(Boolean)
      let folder = parts.length ? parts[parts.length - 1] : root
      if (mediafile.dir) {
        folder = `${folder} › ${mediafile.dir.split("/").join(" › ")}`
      }
      this.titlebar.setTitle({ folder, file: mediafile.basename, position: `[${index + 1}/${total}]` })
    })
    Viewer.on("fullscreen", (state) => this.setFullscreen(state))
    Viewer.on("selectfolder", () => this.showFolderSelector())
    Viewer.on("slideshow", () => this.appmenu.reload())

    this.settings.on("resetall", () => this.showResetSettingsDialog())
    this.settings.on("openappdata", () => this.actions.openAppdata())
    this.settings.on("error", (message) => Viewer.toast.show(message, { error: true }))

    UserSettings.on("change", (key) => {
      if (/^UI\.(statusbar|playback|menubar)\./.test(key)) {
        this.updateChrome()
      }
    })
    UserSettings.on("developer", () => this.appmenu.reload())
    Keymap.on("change", () => this.appmenu.reload())
    Locale.on("change", () => this.appmenu.reload())

    this.idletimer.on("idle", (isIdle) => {
      if (UserSettings.playbackUIIdle && UserSettings.playbackUIEnabled) {
        this.viewport.videoUI(!isIdle && this._videoUIAllowed())
      }
      // only hide the mouse over the picture, in fullscreen
      this.viewport.mouseCursor(!(isIdle && this.isFullscreen))
    })
  }

  _onKeyDown(e) {
    if (e.defaultPrevented) {
      return
    }
    if (e.key === "Escape" && !e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey) {
      this._onEscape()
      return
    }
    if (this.settings.visible || isTextInput(e.target)) {
      return
    }
    if (UserSettings.developerMode) {
      if (e.key === "F12") {
        this.actions.devtools()
        return
      }
      // Ctrl + Shift + R: Ctrl + R is "Random Image"
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && !e.altKey && e.code === "KeyR") {
        this.actions.reload()
        return
      }
    }
    if (this.about.visible) {
      this.about.hide()
    }
    Keymap.handle(e)
  }

  _onEscape() {
    if (this.about.visible) {
      this.about.hide()
    } else if (this.settings.visible) {
      this.settings.hide()
    } else if (this.isFullscreen) {
      this.setFullscreen(false)
    } else if (Viewer.slideshow) {
      Viewer.slideshowStop()
    } else if (UserSettings.closeWithESC) {
      this.closeApp()
    }
  }

  get fullscreen() {
    return this.isFullscreen
  }

  setFullscreen(state) {
    if (state === undefined) {
      state = !this.currentWindow.isFullScreen()
    }
    this.currentWindow.setFullScreen(!!state)
    // the main process reports the change ("window:fullscreen") -> updateChrome
  }

  _videoUIAllowed() {
    if (!UserSettings.playbackUIEnabled) {
      return false
    }
    return !(this.isFullscreen && UserSettings.playbackUIAutohide)
  }

  /** Shows/hides the title bar, status bar, panel and video controls for the current state */
  updateChrome() {
    let fs = this.isFullscreen
    document.body.classList.toggle("fullscreen", fs)
    document.body.classList.toggle("hide-titlebar", !!UserSettings.titlebarAutohide)
    let statusbar = UserSettings.statusbarEnabled && !(fs && UserSettings.statusbarAutohide)
    if (statusbar) {
      this.statusbar.show()
    } else {
      this.statusbar.hide()
    }
    this.viewport.videoUI(this._videoUIAllowed())
    if (!fs) {
      this.viewport.mouseCursor(true)
    }
    Viewer.sidepanel.setFullscreen(fs)
  }

  /** Opens the ☰ menu below its title bar button (or at the top left when the title bar is hidden) */
  openMenuFromButton() {
    let btn = document.getElementById("tb-menu")
    let r = btn ? btn.getBoundingClientRect() : null
    if (r && r.width > 0) {
      this.appmenu.popup(Math.round(r.left), Math.round(r.bottom))
    } else {
      this.appmenu.popup(8, 8)
    }
  }

  showAbout() {
    if (this.settings.visible) {
      this.settings.hide()
    }
    this.about.show()
  }

  openSettings(tab) {
    if (this.about.visible) {
      this.about.hide()
    }
    this.settings.show(tab)
  }

  open(asFolder, recursive) {
    let searchPath
    if (UserSettings.savePath && UserSettings.lastSearchPath) {
      searchPath = UserSettings.lastSearchPath
    } else {
      searchPath = app.getPath("home")
    }
    let options = asFolder
      ? { defaultPath: searchPath, properties: ["openDirectory"] }
      : { defaultPath: searchPath, properties: ["openFile"], filters: fileFilter }

    return dialog.showOpenDialog(this.currentWindow, options).then(({ canceled, filePaths: files }) => {
      if (!canceled && files && files.length) {
        if (UserSettings.savePath) {
          UserSettings.lastSearchPath = files[0]
        }
        return Viewer.open(files[0], recursive)
      }
      return false
    })
  }

  showResetSettingsDialog() {
    let message = Locale.__("settings.resetdefault")
    if (process.platform === "win32") {
      message = Locale.__("settings.resetdefaultwin32")
    }
    dialog
      .showMessageBox(this.currentWindow, {
        type: "warning",
        buttons: [Locale.__("Yes"), Locale.__("No")],
        defaultId: 1,
        noLink: true,
        title: Locale.__("Reset to default settings"),
        message
      })
      .then(({ response }) => {
        if (response !== 0) {
          return
        }
        let reset = () => {
          UserSettings.resetToDefault()
          this.reload()
        }
        if (UserSettings.windowsContextMenuInstalled) {
          win32.windowsUninstallContextMenu().then(reset, reset)
        } else {
          reset()
        }
      })
  }

  reload() {
    this.settings.hide()
    app.relaunch()
    app.exit()
  }

  /**
   * Opens a "Select Folder" window similar to the one IrfanView has.
   */
  showFolderSelector() {
    if (this.selectFolderWindow) {
      this.selectFolderWindow.focus()
      return
    }
    let root = Viewer.currentRoot
    if (root && Viewer.isArchive) {
      // browse the folder the archive is in
      root = join(root, "..")
    }
    if (!root || root === ".") {
      root = UserSettings.savePath && UserSettings.lastSearchPath ? UserSettings.lastSearchPath : app.getPath("home")
    }

    let width = 480
    let height = 380
    let options = {
      parent: this.currentWindow,
      modal: true,
      icon: join(__dirname, "..", "..", "assets/icon.png"),
      width,
      height,
      fullscreenable: false,
      resizable: false,
      show: false,
      backgroundColor: Theme.dark ? "#232427" : "#ffffff",
      webPreferences: {
        nodeIntegration: true,
        contextIsolation: false,
        sandbox: false
      }
    }
    if (process.platform !== "darwin") {
      let [vwidth, vheight] = this.currentWindow.getSize()
      let [vx, vy] = this.currentWindow.getPosition()
      options.x = Math.floor(vx + vwidth / 2 - width / 2)
      options.y = Math.floor(vy + vheight / 2 - height / 2)
      options.frame = false
    }

    let win = new BrowserWindow(options)
    this.selectFolderWindow = win
    win.setMenu(null)
    if (UserSettings.developerMode) {
      win.webContents.openDevTools({ mode: "undocked" })
    }
    win.loadFile(join(__dirname, "..", "..", "tree.html"))
    win.webContents.on("did-finish-load", () => {
      win.webContents.send("cwd", root)
      win.show()
      win.focus()
    })
    win.on("closed", () => {
      this.selectFolderWindow = null
    })
  }

  closeOtherWindows() {
    if (this.selectFolderWindow) {
      this.selectFolderWindow.destroy()
      this.selectFolderWindow = null
    }
  }

  closeApp() {
    this.currentWindow.close()
  }

  beforeUnload() {
    if (UserSettings.reopenLastFile) {
      let filepath = Viewer.currentFilepath
      if (filepath) {
        UserSettings.lastFile = { filepath }
      }
    }
    Viewer.mediafiles.close()
  }

  _initIPCListeners() {
    ipcRenderer.on("fullscreen", (event, state) => {
      this.setFullscreen(!!state)
    })

    ipcRenderer.on("window:fullscreen", (event, state) => {
      this.isFullscreen = !!state
      this.updateChrome()
    })

    ipcRenderer.on("open", async (event, data) => {
      if (!data || !data.filepath) {
        return
      }
      let ok = await Viewer.open(data.filepath, !data.reopen && !!data.recursive, { quiet: !!data.reopen })
      if (ok && data.slideshow) {
        Viewer.slideshowStart(data.slideshow === true ? undefined : data.slideshow)
      }
    })
  }

  showInFileBrowser() {
    let p = Viewer.currentDiskPath
    if (p) {
      shell.showItemInFolder(p)
    }
  }

  openInDefaultViewer() {
    let mf = Viewer.current
    if (!mf) {
      return
    }
    if (mf.inArchive) {
      Viewer.toast.show(Locale.__("Files inside archives can only be shown in meView"))
      return
    }
    shell.openPath(mf.path)
  }
}

export default new Window()
