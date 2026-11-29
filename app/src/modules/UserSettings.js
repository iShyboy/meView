import { EventEmitter } from "events"

import settings from "./Settings.js"

import { isEnvDeveloper } from "../helper.js"
import { defaultSettings } from "../../config.json"

settings.configure({ prettify: true })
settings.defaults(defaultSettings)

let instance
class UserSettings extends EventEmitter {
  constructor() {
    if (!instance) {
      super()
      instance = this
    }
    return instance
  }

  /** Generic access, used by the settings dialog. Emits "change" (key, value). */
  get(key) {
    return settings.getSync(key)
  }

  set(key, value) {
    settings.setSync(key, value)
    this.emit("change", key, value)
  }

  get version() {
    return settings.getSync("version")
  }

  set version(version) {
    settings.setSync("version", version)
  }

  get developerMode() {
    if (isEnvDeveloper()) {
      return true
    }
    return !!settings.getSync("developerMode")
  }

  set developerMode(devmode) {
    settings.setSync("developerMode", devmode)
    this.emit("developer", devmode)
  }

  get savePath() {
    return settings.getSync("savePath")
  }

  set savePath(isSaving) {
    settings.setSync("savePath", isSaving)
    if (!isSaving) {
      settings.deleteSync("lastSearchPath")
    }
  }

  get lastSearchPath() {
    return settings.getSync("lastSearchPath")
  }

  set lastSearchPath(path) {
    settings.setSync("lastSearchPath", path)
  }

  get closeWithESC() {
    return settings.getSync("closeWithESC")
  }

  set closeWithESC(close) {
    settings.setSync("closeWithESC", close)
  }

  get video() {
    return settings.getSync("video")
  }

  get videoLoop() {
    return settings.getSync("video.loop")
  }

  set videoLoop(looping) {
    settings.setSync("video.loop", looping)
    this.emit("videoloop", looping)
  }

  get videoMute() {
    return settings.getSync("video.muted")
  }

  set videoMute(muted) {
    settings.setSync("video.muted", muted)
    this.emit("videomute", muted)
  }

  get videoAutoplay() {
    return settings.getSync("video.autoplay")
  }

  set videoAutoplay(autoplay) {
    settings.setSync("video.autoplay", autoplay)
  }

  get videoSkipInterval() {
    return settings.getSync("video.skipInterval") || 5
  }

  set videoSkipInterval(interval) {
    settings.setSync("video.skipInterval", interval)
  }

  get slideshowInterval() {
    return settings.getSync("slideshow.interval") || 7
  }

  set slideshowInterval(interval) {
    settings.setSync("slideshow.interval", interval)
  }

  get slideshowShuffled() {
    return !!settings.getSync("slideshow.shuffled")
  }

  set slideshowShuffled(shuffle) {
    settings.setSync("slideshow.shuffled", shuffle)
  }

  get slideshowVideoLoop() {
    return !!settings.getSync("slideshow.videoloop")
  }

  set slideshowVideoLoop(loop) {
    settings.setSync("slideshow.videoloop", loop)
  }

  get slideshowVideoFull() {
    return !!settings.getSync("slideshow.videofull")
  }

  set slideshowVideoFull(full) {
    settings.setSync("slideshow.videofull", full)
  }

  get slideshowStartFullscreen() {
    return !!settings.getSync("slideshow.startfullscreen")
  }

  set slideshowStartFullscreen(fullscreen) {
    settings.setSync("slideshow.startfullscreen", fullscreen)
  }

  get reopenLastFile() {
    return settings.getSync("reopenLastFile")
  }

  set reopenLastFile(reopen) {
    settings.setSync("reopenLastFile", reopen)
    if (!reopen) {
      settings.deleteSync("lastFile")
    }
  }

  get lastFile() {
    return settings.getSync("lastFile")
  }

  set lastFile(file) {
    settings.setSync("lastFile", file)
  }

  get windowsContextMenuInstalled() {
    return settings.getSync("windowsContextMenuInstalled")
  }

  set windowsContextMenuInstalled(installed) {
    settings.setSync("windowsContextMenuInstalled", installed)
  }

  get playbackUIEnabled() {
    return settings.getSync("UI.playback.enabled")
  }

  get playbackUIAutohide() {
    return settings.getSync("UI.playback.autohide")
  }

  get playbackUIIdle() {
    return settings.getSync("UI.playback.idle")
  }

  get statusbarEnabled() {
    return settings.getSync("UI.statusbar.enabled")
  }

  get statusbarAutohide() {
    return settings.getSync("UI.statusbar.autohide")
  }

  /** "menubar" is now the title bar (the menu lives in it) */
  get titlebarAutohide() {
    return settings.getSync("UI.menubar.autohide")
  }

  get colorTheme() {
    let mode = settings.getSync("UI.colorTheme")
    return ["system", "light", "dark"].includes(mode) ? mode : "system"
  }

  get sidepanelOpen() {
    return settings.getSync("UI.sidepanel.open") !== false
  }

  set sidepanelOpen(open) {
    this.set("UI.sidepanel.open", !!open)
  }

  get sidepanelView() {
    return settings.getSync("UI.sidepanel.view") === "tree" ? "tree" : "sections"
  }

  get sidepanelHideInFullscreen() {
    return settings.getSync("UI.sidepanel.hideInFullscreen") !== false
  }

  get cacheSizeMB() {
    let mb = parseInt(settings.getSync("archive.cacheSizeMB"), 10)
    return Number.isFinite(mb) && mb > 0 ? mb : 2048
  }

  get enlargeSmall() {
    return settings.getSync("viewer.enlargeSmall") !== false
  }

  get viewMode() {
    let mode = settings.getSync("viewer.mode")
    return ["fit", "width", "height", "original"].includes(mode) ? mode : "fit"
  }

  get resetZoom() {
    return settings.getSync("viewer.resetZoom") !== false
  }

  get keyboardBindings() {
    return settings.getSync("keyboard.bindings")
  }

  set keyboardBindings(bindings) {
    this.set("keyboard.bindings", bindings)
  }

  get keyboardOverrides() {
    return settings.getSync("keyboard.overrides")
  }

  set keyboardOverrides(overrides) {
    this.set("keyboard.overrides", overrides)
  }

  get locale() {
    return settings.getSync("locale")
  }

  set locale(locale) {
    settings.setSync("locale", locale)
  }

  get folderEndBehaviour() {
    let b = settings.getSync("folderendbehaviour")
    return ["openselectfolder", "loopfolder", "nextfolder", "donothing"].includes(b) ? b : "openselectfolder"
  }

  set folderEndBehaviour(behaviour) {
    settings.setSync("folderendbehaviour", behaviour)
  }

  resetToDefault() {
    settings.resetToDefaultsSync()
  }
}

export default new UserSettings()
