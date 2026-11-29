import { ipcRenderer } from "electron"

import * as appPackage from "../../package.json"

export default class About {
  constructor() {
    this.about = document.getElementById("aboutcontainer")
    this.about.addEventListener("click", (e) => {
      // links open in the browser; any other click closes
      if (!e.target.closest("a")) {
        this.hide()
      }
    })
    this.initVersionTable()
  }

  get visible() {
    return !this.about.classList.contains("hidden")
  }

  show() {
    this.about.classList.remove("hidden")
    ipcRenderer
      .invoke("archive:info")
      .then((info) => {
        let cell = this.about.querySelector("#sevenzip")
        if (cell) {
          cell.textContent = info && info.found ? info.version || "✓" : "–"
        }
      })
      .catch(() => {})
  }

  hide() {
    this.about.classList.add("hidden")
  }

  initVersionTable() {
    for (let key of ["electron", "chrome", "node"]) {
      let cell = this.about.querySelector(`#${key}`)
      if (cell) {
        cell.textContent = "v" + process.versions[key]
      }
    }
    this.about.querySelector("#app-version").textContent = "v" + appPackage.version
  }
}
