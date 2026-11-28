/**
 * Minimal, dependency-free replacement for the electron-settings v2 API that
 * meView used (getSync/setSync/deleteSync/defaults/resetToDefaultsSync).
 *
 * It reads and writes the same file electron-settings v2 used
 * (<userData>/Settings), so existing user settings carry over.
 * Works in both the main and renderer process.
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "fs"
import { join, dirname } from "path"
import electron from "electron"
import get from "lodash/get"
import set from "lodash/set"
import unset from "lodash/unset"
import cloneDeep from "lodash/cloneDeep"

function getApp() {
  if (electron.app) {
    return electron.app
  }
  return require("@electron/remote").app
}

let settingsFile = null
let defaultValues = {}
let prettify = false

function file() {
  if (!settingsFile) {
    settingsFile = join(getApp().getPath("userData"), "Settings")
  }
  return settingsFile
}

function read() {
  try {
    return JSON.parse(readFileSync(file(), "utf8")) || {}
  } catch (err) {
    return {}
  }
}

function write(obj) {
  let f = file()
  if (!existsSync(dirname(f))) {
    mkdirSync(dirname(f), { recursive: true })
  }
  writeFileSync(f, JSON.stringify(obj, null, prettify ? 2 : 0))
}

const settings = {
  configure(opts = {}) {
    prettify = !!opts.prettify
  },

  defaults(obj) {
    defaultValues = cloneDeep(obj || {})
  },

  getSync(key) {
    let value = get(read(), key)
    if (value === undefined) {
      return cloneDeep(get(defaultValues, key))
    }
    return value
  },

  setSync(key, value) {
    let obj = read()
    set(obj, key, value)
    write(obj)
  },

  deleteSync(key) {
    let obj = read()
    unset(obj, key)
    write(obj)
  },

  resetToDefaultsSync() {
    write(cloneDeep(defaultValues))
  }
}

export default settings
