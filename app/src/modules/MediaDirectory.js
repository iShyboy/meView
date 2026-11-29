import { promises as fsp } from "fs"
import { join, relative, basename, dirname, extname } from "path"
import { ipcRenderer } from "electron"

import mime from "mime-types"
import recursive from "recursive-readdir"
import naturalCompare from "natural-compare-lite"

import Locale from "./Locale.js"
import { supportedMediaTypes, supportedArchivesFormats } from "../../config.json"

const MEDIA_EXT = new Set(supportedMediaTypes.map((e) => `.${e}`))
const ARCHIVE_EXT = new Set(supportedArchivesFormats.map((e) => `.${e}`))

export function isMediaFile(file) {
  return MEDIA_EXT.has(extname(file).toLowerCase())
}

export function isArchive(file) {
  return ARCHIVE_EXT.has(extname(file).toLowerCase())
}

function lookupMime(file) {
  let type = mime.lookup(file)
  if (!type && extname(file).toLowerCase() === ".mov") {
    type = "video/quicktime"
  }
  return type || "application/octet-stream"
}

function compareNames(a, b) {
  return naturalCompare(a.toLowerCase(), b.toLowerCase())
}

/** Error with a code, so the viewer can show a friendly message */
export class OpenError extends Error {
  constructor(message, code) {
    super(message)
    this.code = code
  }
}

function friendlyArchiveError(err, file) {
  let name = basename(file)
  switch (err && err.code) {
    case "NO7ZIP":
      return Locale.__("errors.no7zip", name)
    case "ENCRYPTED":
      return Locale.__("errors.encrypted", name)
    case "UNSUPPORTED":
      return Locale.__("errors.unsupported", name)
    default:
      return Locale.__("errors.archivefailed", name, (err && err.message) || "")
  }
}

export const MediaDirectory = {
  /**
   * Lists the images and videos of a folder (and its sub-folders if recursive).
   *
   * @returns {Promise<{name: string, path: string, mimetype: string}[]>} name is relative to the folder
   */
  async openDirectory(directory, openRecursive = false) {
    let files
    if (openRecursive) {
      files = await recursive(directory)
    } else {
      let entries = await fsp.readdir(directory, { withFileTypes: true })
      files = entries.filter((e) => !e.isDirectory()).map((e) => join(directory, e.name))
    }
    let list = files
      .filter((file) => isMediaFile(file))
      .map((file) => ({
        name: relative(directory, file).replace(/\\/g, "/"),
        path: file,
        mimetype: lookupMime(file)
      }))
    if (list.length === 0) {
      throw new OpenError(Locale.__("errors.nomediafiles", basename(directory)), "EMPTY")
    }
    return MediaDirectory.sort(list)
  },

  /**
   * Opens an archive in the main process (which keeps it open and serves its
   * files through meview://archive/...).
   *
   * @returns {Promise<{id: number, entries: {name: string, size: number, mimetype: string}[]}>}
   */
  async openArchive(file) {
    let res = await ipcRenderer.invoke("archive:open", file)
    if (!res || !res.ok) {
      let err = (res && res.error) || {}
      throw new OpenError(friendlyArchiveError(err, file), err.code || "FAILED")
    }
    let { id, entries } = res.result
    let list = entries
      .filter((e) => isMediaFile(e.name) && !isJunk(e.name))
      .map((e) => ({ name: e.name, size: e.size, mimetype: lookupMime(e.name) }))
    if (list.length === 0) {
      ipcRenderer.invoke("archive:close", id).catch(() => {})
      throw new OpenError(Locale.__("errors.nomediafiles", basename(file)), "EMPTY")
    }
    return { id, entries: MediaDirectory.sort(list) }
  },

  closeArchive(id) {
    if (id !== null && id !== undefined) {
      ipcRenderer.invoke("archive:close", id).catch(() => {})
    }
  },

  /**
   * Folders and archives next to `container`, sorted like a file browser
   * would, for "next/previous compressed file/folder".
   */
  async siblings(container) {
    let parent = dirname(container)
    if (parent === container) {
      return { parent, items: [] }
    }
    let entries = await fsp.readdir(parent, { withFileTypes: true })
    let items = []
    for (let e of entries) {
      if (e.name.startsWith(".")) {
        continue
      }
      let full = join(parent, e.name)
      let isDir = e.isDirectory()
      if (e.isSymbolicLink()) {
        try {
          isDir = (await fsp.stat(full)).isDirectory()
        } catch (err) {
          continue
        }
      }
      if (isDir || isArchive(e.name)) {
        items.push(e.name)
      }
    }
    items.sort(compareNames)
    return { parent, items }
  },

  /**
   * Sorts by folder first, then by file name, both "naturally"
   * ("page 2" before "page 10"), so the pages of each chapter stay together.
   */
  sort(list) {
    let split = (name) => {
      let i = name.lastIndexOf("/")
      return i === -1 ? ["", name] : [name.slice(0, i), name.slice(i + 1)]
    }
    // folders are compared part by part, so a folder's files come right
    // before its sub-folders ("A", "A/x", then "A-b"), like in a tree
    let compareDirs = (a, b) => {
      for (let i = 0; i < Math.min(a.length, b.length); i++) {
        let c = compareNames(a[i], b[i])
        if (c) {
          return c
        }
      }
      return a.length - b.length
    }
    return list
      .map((item) => {
        let [dir, file] = split(item.name)
        return { item, dir: dir ? dir.split("/") : [], file }
      })
      .sort((a, b) => compareDirs(a.dir, b.dir) || compareNames(a.file, b.file))
      .map((x) => x.item)
  }
}

/** macOS metadata files that look like images (__MACOSX/._001.jpg) */
function isJunk(name) {
  return name.startsWith("__MACOSX/") || basename(name).startsWith("._")
}
