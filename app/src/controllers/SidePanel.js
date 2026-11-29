import { EventEmitter } from "events"

import Locale from "../modules/Locale.js"
import UserSettings from "../modules/UserSettings.js"
import Thumbnails, { formatDuration } from "./Thumbnails.js"

const CHEVRON = `<svg class="chev" viewBox="0 0 10 10" aria-hidden="true"><path d="M2 3.5 5 6.5 8 3.5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>`

function el(tag, className, text) {
  let e = document.createElement(tag)
  if (className) {
    e.className = className
  }
  if (text !== undefined) {
    e.textContent = text
  }
  return e
}

/**
 * The thumbnail panel on the left.
 *
 * "sections" view: one thumbnail per row; when the archive/folder has
 * sub-folders, each folder is a collapsible section. "tree" view (a setting):
 * a folder tree with file names.
 *
 * Events: "select" (index)
 */
export default class SidePanel extends EventEmitter {
  constructor() {
    super()
    this.panel = document.getElementById("sidepanel")
    this.list = document.getElementById("sp-list")
    this.thumbs = new Thumbnails()
    this.files = []
    this.items = [] // index -> element
    this.current = -1
    this.title = ""
    this.collapsed = new Set() // collapsed folders (kept while the same list is open)
    this.observer = new IntersectionObserver((entries) => this._onIntersect(entries), {
      root: this.list,
      rootMargin: "400px 0px"
    })
    this.view = UserSettings.sidepanelView
    this.fullscreen = false
    this.fsOverride = null
    this.list.addEventListener("click", (e) => this._onClick(e))
    UserSettings.on("change", (key) => {
      if (key === "UI.sidepanel.view") {
        this.view = UserSettings.sidepanelView
        this._render()
      }
      if (key === "UI.sidepanel.hideInFullscreen" || key === "UI.sidepanel.open") {
        this._applyVisibility()
      }
    })
    this._applyVisibility()
    this._render()
  }

  get open() {
    return UserSettings.sidepanelOpen
  }

  get _hiddenByFullscreen() {
    return this.fullscreen && UserSettings.sidepanelHideInFullscreen
  }

  toggle(open) {
    if (open === undefined) {
      open = !this.visible
    }
    if (this._hiddenByFullscreen) {
      // in fullscreen the toggle only shows/hides it until fullscreen ends
      this.fsOverride = open
    } else {
      UserSettings.sidepanelOpen = open
    }
    this._applyVisibility()
  }

  setFullscreen(fullscreen) {
    if (fullscreen !== this.fullscreen) {
      this.fsOverride = null
    }
    this.fullscreen = fullscreen
    this._applyVisibility()
  }

  get visible() {
    return !this.panel.classList.contains("closed")
  }

  _applyVisibility() {
    let hidden
    if (this._hiddenByFullscreen) {
      hidden = this.fsOverride !== true
    } else {
      hidden = !this.open
    }
    let wasVisible = this.visible
    this.panel.classList.toggle("closed", hidden)
    this.panel.classList.toggle("tree", this.view === "tree")
    this.emit("visibility", !hidden)
    if (!hidden && !wasVisible) {
      // the observer doesn't fire while hidden; scroll to the current file
      requestAnimationFrame(() => this._revealCurrent())
    }
  }

  /**
   * @param {MediaFile[]} files
   * @param {number} index
   * @param {{title: string, shuffled: boolean, keepCollapsed: boolean}} opts
   */
  setList(files, index, { title = "", shuffled = false, keepCollapsed = false } = {}) {
    this.files = files
    this.current = index
    this.title = title
    this.shuffled = shuffled
    if (!keepCollapsed) {
      this.collapsed.clear()
    }
    this._render()
  }

  setCurrent(index) {
    let old = this.items[this.current]
    if (old) {
      old.classList.remove("current")
      old.removeAttribute("aria-current")
    }
    this.current = index
    this._revealCurrent()
  }

  _revealCurrent() {
    let item = this.items[this.current]
    if (!item) {
      return
    }
    item.classList.add("current")
    item.setAttribute("aria-current", "true")
    // open the collapsed section/folders that contain it
    let parent = item.parentElement
    while (parent && parent !== this.list) {
      if (parent.classList.contains("collapsed")) {
        parent.classList.remove("collapsed")
        this.collapsed.delete(parent.dataset.dir)
      }
      parent = parent.parentElement
    }
    if (this.visible) {
      item.scrollIntoView({ block: "nearest" })
    }
  }

  _render() {
    this.observer.disconnect()
    this.thumbs.reset()
    this.items = []
    this.list.replaceChildren()
    this.panel.classList.toggle("tree", this.view === "tree")
    if (!this.files.length) {
      this.list.appendChild(el("div", "sp-empty", Locale.__("No file open")))
      return
    }
    if (this.view === "tree" && !this.shuffled) {
      this._renderTree()
    } else {
      this._renderSections()
    }
    this._revealCurrent()
  }

  /* ---------- sections ---------- */

  _groups() {
    // consecutive runs of the same folder (the list is sorted by folder)
    let groups = []
    for (let mf of this.files) {
      let last = groups[groups.length - 1]
      if (!last || last.dir !== mf.dir) {
        groups.push({ dir: mf.dir, files: [mf] })
      } else {
        last.files.push(mf)
      }
    }
    return groups
  }

  _renderSections() {
    let groups = this.shuffled ? [{ dir: "", files: this.files }] : this._groups()
    let frag = document.createDocumentFragment()
    if (groups.length === 1) {
      let items = el("div", "sp-items")
      groups[0].files.forEach((mf) => items.appendChild(this._thumb(mf)))
      frag.appendChild(items)
    } else {
      for (let g of groups) {
        let section = el("div", "sp-section")
        section.dataset.dir = g.dir
        if (this.collapsed.has(g.dir)) {
          section.classList.add("collapsed")
        }
        let head = el("button", "sp-head")
        head.type = "button"
        head.dataset.toggle = g.dir
        head.innerHTML = CHEVRON
        let name = el("span", "name", g.dir || this.title || Locale.__("Top level"))
        name.title = g.dir || this.title
        head.appendChild(name)
        head.appendChild(el("span", "count", String(g.files.length)))
        section.appendChild(head)
        let items = el("div", "sp-items")
        g.files.forEach((mf) => items.appendChild(this._thumb(mf)))
        section.appendChild(items)
        frag.appendChild(section)
      }
    }
    this.list.appendChild(frag)
  }

  _thumb(mf) {
    let idx = this.files.indexOf(mf)
    let btn = el("button", "sp-thumb")
    btn.type = "button"
    btn.dataset.index = idx
    btn.title = mf.name
    let frame = el("span", "frame")
    let ph = el("span", `placeholder fa ${mf.isVideo() ? "fa-film" : "fa-picture-o"}`)
    ph.setAttribute("aria-hidden", "true")
    frame.appendChild(ph)
    frame.appendChild(el("span", "num", String(idx + 1)))
    if (mf.isVideo()) {
      let badge = el("span", "badge")
      badge.innerHTML = `<i class="fa fa-play" aria-hidden="true"></i>`
      frame.appendChild(badge)
    }
    btn.appendChild(frame)
    btn.appendChild(el("span", "label", mf.basename))
    btn._mf = mf
    this.items[idx] = btn
    this.observer.observe(btn)
    return btn
  }

  _onIntersect(entries) {
    for (let entry of entries) {
      let btn = entry.target
      this.thumbs.setVisible(btn, entry.isIntersecting)
      if (entry.isIntersecting && !btn._thumbState) {
        btn._thumbState = "loading"
        this.thumbs.request(btn, btn._mf, (result) => {
          if (result === undefined) {
            // skipped (not visible anymore): try again when visible
            btn._thumbState = null
            return
          }
          btn._thumbState = "done"
          if (!result) {
            return
          }
          let frame = btn.querySelector(".frame")
          let img = new Image()
          img.alt = ""
          img.draggable = false
          img.src = result.url
          let ph = frame.querySelector(".placeholder")
          if (ph) {
            ph.replaceWith(img)
          }
          if (result.duration) {
            let badge = frame.querySelector(".badge")
            if (badge) {
              badge.textContent = formatDuration(result.duration)
            }
          }
        })
      }
    }
  }

  /* ---------- tree ---------- */

  _renderTree() {
    let root = { name: "", path: "", folders: new Map(), files: [] }
    this.files.forEach((mf, idx) => {
      let node = root
      if (mf.dir) {
        let path = ""
        for (let part of mf.dir.split("/")) {
          path = path ? `${path}/${part}` : part
          if (!node.folders.has(part)) {
            node.folders.set(part, { name: part, path, folders: new Map(), files: [] })
          }
          node = node.folders.get(part)
        }
      }
      node.files.push({ mf, idx })
    })
    let frag = document.createDocumentFragment()
    this._treeNode(root, 0, frag)
    this.list.appendChild(frag)
  }

  _treeNode(node, depth, parent) {
    // files before sub-folders: the same order as reading/navigating
    for (let { mf, idx } of node.files) {
      let row = el("button", "tr-row tr-file")
      row.type = "button"
      row.dataset.index = idx
      row.style.paddingLeft = `${8 + depth * 14 + 16}px`
      let ico = el("span", `ico fa ${mf.isVideo() ? "fa-film" : "fa-file-image-o"}`)
      ico.setAttribute("aria-hidden", "true")
      row.appendChild(ico)
      row.appendChild(el("span", "name", mf.basename))
      row.title = mf.name
      this.items[idx] = row
      parent.appendChild(row)
    }
    for (let folder of node.folders.values()) {
      let wrap = el("div", "tr-folder")
      wrap.dataset.dir = folder.path
      if (this.collapsed.has(folder.path)) {
        wrap.classList.add("collapsed")
      }
      let row = el("button", "tr-row")
      row.type = "button"
      row.dataset.toggle = folder.path
      row.style.paddingLeft = `${8 + depth * 14}px`
      row.innerHTML = CHEVRON
      let ico = el("span", "ico fa fa-folder-o")
      ico.setAttribute("aria-hidden", "true")
      row.appendChild(ico)
      row.appendChild(el("span", "name", folder.name))
      row.title = folder.path
      wrap.appendChild(row)
      let children = el("div", "tr-children")
      this._treeNode(folder, depth + 1, children)
      wrap.appendChild(children)
      parent.appendChild(wrap)
    }
  }

  /* ---------- clicks ---------- */

  _onClick(e) {
    let toggle = e.target.closest("[data-toggle]")
    if (toggle) {
      let box = toggle.parentElement
      let dir = toggle.dataset.toggle
      box.classList.toggle("collapsed")
      if (box.classList.contains("collapsed")) {
        this.collapsed.add(dir)
      } else {
        this.collapsed.delete(dir)
      }
      toggle.blur()
      return
    }
    let item = e.target.closest("[data-index]")
    if (item) {
      item.blur()
      this.emit("select", parseInt(item.dataset.index, 10))
    }
  }
}

