import i18n from "i18n"
import { join } from "path"
import { EventEmitter } from "events"

import UserSettings from "./UserSettings.js"
import { languages } from "../../config.json"

/** The meView language closest to the system language ("pt-BR", "pt-PT" -> "pt-BR", ...) */
function systemLanguage() {
  let wanted = [...(navigator.languages || []), navigator.language].filter(Boolean)
  let codes = Object.keys(languages)
  for (let lang of wanted) {
    let exact = codes.find((c) => c.toLowerCase() === lang.toLowerCase())
    if (exact) {
      return exact
    }
    let base = lang.split("-")[0].toLowerCase()
    let sameBase = codes.find((c) => c.split("-")[0].toLowerCase() === base)
    if (sameBase) {
      return sameBase
    }
  }
  return "en"
}

let instance
class Locale extends EventEmitter {
  constructor() {
    if (!instance) {
      super()
      instance = this
      i18n.configure({
        directory: join(__dirname, "..", "..", "locales/"),
        objectNotation: true,
        // never write missing keys into the shipped locale files
        updateFiles: false,
        defaultLocale: "en"
      })
      this.i18n = i18n
      // first start: use the system language if meView has it
      let saved = UserSettings.locale
      this.setLocale(saved && languages[saved] ? saved : systemLanguage())
    }

    return instance
  }

  setLocale(lang) {
    this.i18n.setLocale(lang)
    UserSettings.locale = lang
    this.emit("change")
  }

  __() {
    return this.i18n.__.apply(this.i18n, arguments)
  }

  __mf() {
    return this.i18n.__mf.apply(this.i18n, arguments)
  }
}

export default new Locale()
