import { app, ipcMain, BrowserWindow, Menu, nativeTheme, systemPreferences } from "electron"
import { join, isAbsolute } from "path"

import { Command } from "commander"
import { autoUpdater } from "electron-updater"
import * as remoteMain from "@electron/remote/main"

import settings from "./modules/Settings.js"
import ArchiveService, { cleanupStaleTempDirs } from "./main/archive/ArchiveService.js"
import { binaryInfo } from "./main/archive/SevenZip.js"
import { registerSchemePrivileges, registerProtocolHandler } from "./main/archive/protocol.js"

import { defaultSettings } from "../config.json"
import { isEnvDeveloper } from "./helper.js"
import * as pkg from "../package.json"

remoteMain.initialize()
// must happen before "ready"
registerSchemePrivileges()

// enable @electron/remote for every window (main window + folder selector)
app.on("browser-window-created", (event, win) => {
  remoteMain.enable(win.webContents)
})

const program = new Command()
program
  .name("meView")
  .version(pkg.version)
  .allowUnknownOption()
  .allowExcessArguments()
  .usage("<file or folder ...> [options] ")
  .option("-f, --fullscreen", "open meView in fullscreen mode")
  .option("-r, --recursive", "opens all files in a folder and is sub-folders")
  .option(
    "-s, --slideshow [timer]",
    "start slideshow with **timer** seconds between each image (defaults to 7)",
    (value) => parseInt(value, 10)
  )
// Chromium/Electron switches (e.g. --no-sandbox, --inspect=0) end up in argv too.
// Commander would treat everything after the first unknown option as unknown,
// so drop those switches before parsing.
const knownOptions = /^(-[frshV]+|--(fullscreen|recursive|slideshow|help|version))(=.*)?$/
const userArgs = process.argv.slice(1).filter((arg) => !arg.startsWith("-") || knownOptions.test(arg))
if (process.defaultApp) {
  // "electron [switches] <app folder> ...": the first plain argument is the app itself
  let appIndex = userArgs.findIndex((arg) => !arg.startsWith("-"))
  if (appIndex !== -1) {
    userArgs.splice(appIndex, 1)
  }
}
program.parse(userArgs, { from: "user" })
const commander = Object.assign({ args: program.args }, program.opts())

let updateDownloaded = false
if (
  isEnvDeveloper() ||
  !!commander.args.length ||
  commander.fullscreen ||
  !!commander.slideshow ||
  commander.recursive
) {
  autoUpdater.autoDownload = false
} else {
  autoUpdater.on("update-downloaded", () => {
    updateDownloaded = true
  })
}

settings.configure({ prettify: true })
settings.defaults(defaultSettings)

const archives = new ArchiveService({ cacheLimitMB: 2048 })
// clamps/validates a hand-edited value
archives.setCacheLimitMB(settings.getSync("archive.cacheSizeMB"))

let mainWindow = null

/* ---------- theme: System / Light / Dark + the system accent color ---------- */

const TITLEBAR_HEIGHT = 34
const TITLEBAR_COLORS = {
  light: { color: "#f3f3f3", symbolColor: "#1f1f1f" },
  dark: { color: "#202020", symbolColor: "#f2f2f2" }
}

function themeSourceFromSettings() {
  let mode = settings.getSync("UI.colorTheme")
  return ["system", "light", "dark"].includes(mode) ? mode : "system"
}

function accentColor() {
  try {
    if (typeof systemPreferences.getAccentColor === "function") {
      let c = systemPreferences.getAccentColor()
      if (c && /^[0-9a-f]{6,8}$/i.test(c)) {
        return `#${c.slice(0, 6)}`
      }
    }
  } catch (err) {
    // not available on this platform (Linux)
  }
  return null
}

function themeState() {
  return { dark: nativeTheme.shouldUseDarkColors, accent: accentColor(), source: nativeTheme.themeSource }
}

function applyTitlebarOverlay(win) {
  if (!win || win.isDestroyed() || process.platform === "darwin") {
    return
  }
  let colors = TITLEBAR_COLORS[nativeTheme.shouldUseDarkColors ? "dark" : "light"]
  try {
    win.setTitleBarOverlay({ ...colors, height: TITLEBAR_HEIGHT })
  } catch (err) {
    // overlay not supported by this window manager
  }
}

function broadcastTheme() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    applyTitlebarOverlay(mainWindow)
    mainWindow.webContents.send("theme:changed", themeState())
  }
}

nativeTheme.on("updated", broadcastTheme)
if (process.platform === "win32") {
  systemPreferences.on("accent-color-changed", broadcastTheme)
}

/* ---------- IPC ---------- */

function toError(err) {
  return { code: err.code || "FAILED", message: err.message || String(err) }
}

ipcMain.handle("archive:open", async (event, file) => {
  try {
    return { ok: true, result: await archives.open(file) }
  } catch (err) {
    return { ok: false, error: toError(err) }
  }
})

ipcMain.handle("archive:close", (event, id) => {
  archives.close(id)
  return true
})

ipcMain.handle("archive:info", () => binaryInfo())

ipcMain.handle("archive:cache-limit", (event, mb) => {
  archives.setCacheLimitMB(mb)
  return true
})

ipcMain.handle("theme:get", () => themeState())

ipcMain.handle("theme:set", (event, mode) => {
  nativeTheme.themeSource = ["system", "light", "dark"].includes(mode) ? mode : "system"
  // nativeTheme fires "updated" when the effective colors change; make sure
  // the overlay also follows when they don't (e.g. system -> same color)
  broadcastTheme()
  return themeState()
})

ipcMain.on("folderBrowser", (event, data) => {
  if (data && mainWindow) {
    mainWindow.webContents.send("open", data)
  }
})

/* ---------- app lifecycle ---------- */

app.on("window-all-closed", () => {
  archives.closeAllSync()
  if (updateDownloaded) {
    autoUpdater.quitAndInstall()
  } else {
    app.quit()
  }
})

app.on("will-quit", () => {
  archives.closeAllSync()
})

app.on("ready", () => {
  cleanupStaleTempDirs()
  registerProtocolHandler(archives)
  nativeTheme.themeSource = themeSourceFromSettings()

  if (autoUpdater.autoDownload) {
    autoUpdater.checkForUpdates().catch(() => {})
  }

  let dark = nativeTheme.shouldUseDarkColors
  let windowOptions = {
    width: settings.getSync("window.width") || 1000,
    height: settings.getSync("window.height") || 720,
    minWidth: 400,
    minHeight: 300,
    x: settings.getSync("window.position.x") || undefined,
    y: settings.getSync("window.position.y") || undefined,
    backgroundColor: dark ? "#1b1b1b" : "#ffffff",
    icon: join(__dirname, "..", "assets", `${process.platform === "win32" ? "icon.ico" : "icon.png"}`),
    show: false,
    // meView draws its own title bar (panel toggle, menu, title); the
    // system keeps the real minimize/maximize/close buttons
    titleBarStyle: "hidden",
    webPreferences: {
      nodeIntegration: true,
      contextIsolation: false,
      sandbox: false
    }
  }
  if (process.platform === "darwin") {
    windowOptions.trafficLightPosition = { x: 12, y: 10 }
  } else {
    windowOptions.titleBarOverlay = { ...TITLEBAR_COLORS[dark ? "dark" : "light"], height: TITLEBAR_HEIGHT }
  }
  mainWindow = new BrowserWindow(windowOptions)

  // no menu bar: the menu opens from the ☰ button and shortcuts are handled
  // by meView itself (so they can be changed in the settings)
  Menu.setApplicationMenu(null)
  mainWindow.removeMenu()
  if (settings.getSync("window.maximized")) {
    mainWindow.maximize()
  }

  // zooming only ever changes the picture, never the interface
  mainWindow.webContents.setVisualZoomLevelLimits(1, 1).catch(() => {})
  mainWindow.webContents.on("zoom-changed", () => {
    mainWindow.webContents.setZoomFactor(1)
  })

  // pass args to renderer, needed for when we want to open a file/folder via context menu
  mainWindow.webContents.once("did-finish-load", () => {
    mainWindow.webContents.setZoomFactor(1)
    let fileToOpen
    if (commander.args.length === 1) {
      if (isAbsolute(commander.args[0])) {
        fileToOpen = commander.args[0]
      } else {
        fileToOpen = join(process.cwd(), commander.args[0])
      }
      mainWindow.webContents.send("open", {
        filepath: fileToOpen,
        recursive: commander.recursive,
        slideshow: commander.slideshow
      })
    } else if (settings.getSync("reopenLastFile") && settings.getSync("lastFile.filepath")) {
      mainWindow.webContents.send("open", {
        reopen: true,
        filepath: settings.getSync("lastFile.filepath")
      })
    }

    if (commander.fullscreen) {
      mainWindow.webContents.send("fullscreen", commander.fullscreen)
    }
  })

  mainWindow.loadFile(join(__dirname, "..", "index.html"))

  mainWindow.once("ready-to-show", () => {
    mainWindow.show()
    if (isEnvDeveloper()) {
      mainWindow.webContents.openDevTools()
    }
  })

  mainWindow.on("close", () => {
    let maximized = mainWindow.isMaximized()
    let bounds = maximized || mainWindow.isFullScreen() ? mainWindow.getNormalBounds() : mainWindow.getBounds()
    settings.setSync("window", {
      width: bounds.width,
      height: bounds.height,
      position: { x: bounds.x, y: bounds.y },
      maximized
    })
  })

  mainWindow.on("enter-full-screen", () => mainWindow.webContents.send("window:fullscreen", true))
  mainWindow.on("leave-full-screen", () => mainWindow.webContents.send("window:fullscreen", false))

  mainWindow.on("closed", () => {
    mainWindow = null
  })
})
