/**
 * Built-in ZIP/CBZ reader (yauzl). Reads only the central directory on open
 * and seeks to single files on demand, so archives of any size (ZIP64
 * included) open instantly. Used for .zip/.cbz so the most common comic
 * format works even without 7-Zip.
 */
import yauzl from "yauzl"
import { createWriteStream } from "fs"

import { normalizeName } from "./SevenZip.js"

// code page 437 (the ZIP default) for bytes 0x80-0xFF
const CP437 =
  "ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜ¢£¥₧ƒáíóúñÑªº¿⌐¬½¼¡«»░▒▓│┤╡╢╖╕╣║╗╝╜╛┐└┴┬├─┼╞╟╚╔╩╦╠═╬╧╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀αßΓπΣσµτΦΘΩδ∞φε∩≡±≥≤⌠⌡÷≈°∙·√ⁿ²■\u00a0"

const utf8 = new TextDecoder("utf-8", { fatal: true })

/**
 * File names in ZIPs are UTF-8 only when a flag says so, but many tools
 * (Linux/mac zip, some comic tools) write UTF-8 without the flag. Use, in
 * order: the Info-ZIP Unicode path field, the UTF-8 flag, "it is valid UTF-8",
 * and finally CP437.
 */
export function decodeName(entry) {
  let buf = entry.fileName
  for (let field of entry.extraFields || []) {
    // 0x7075: Info-ZIP Unicode Path (version 1 byte, CRC32 of the plain name, UTF-8 name)
    if (field.id === 0x7075 && field.data.length > 5 && field.data[0] === 1) {
      try {
        return utf8.decode(field.data.subarray(5))
      } catch (err) {
        // ignore a broken field
      }
    }
  }
  if ((entry.generalPurposeBitFlag & 0x800) !== 0) {
    return buf.toString("utf8")
  }
  try {
    return utf8.decode(buf)
  } catch (err) {
    let out = ""
    for (let b of buf) {
      out += b < 0x80 ? String.fromCharCode(b) : CP437[b - 0x80]
    }
    return out
  }
}

export class ZipError extends Error {
  constructor(message, code) {
    super(message)
    this.code = code
  }
}

function openZip(file) {
  return new Promise((resolve, reject) => {
    yauzl.open(file, { lazyEntries: true, autoClose: false, decodeStrings: false, validateEntrySizes: true }, (err, zip) => {
      if (err) {
        return reject(new ZipError(err.message, "UNSUPPORTED"))
      }
      resolve(zip)
    })
  })
}

export class ZipReader {
  constructor(file) {
    this.file = file
    this.zip = null
    this.byName = new Map()
  }

  /**
   * @returns {Promise<{type: string, solid: boolean, entries: {name: string, raw: string, size: number, index: number}[]}>}
   */
  async list() {
    this.zip = await openZip(this.file)
    let entries = await new Promise((resolve, reject) => {
      let list = []
      let encrypted = false
      this.zip.on("entry", (entry) => {
        let raw = entry.fileName.toString("latin1")
        let name = decodeName(entry)
        if (!name.endsWith("/") && !name.endsWith("\\")) {
          if ((entry.generalPurposeBitFlag & 0x1) !== 0) {
            encrypted = true
          }
          this.byName.set(raw, entry)
          list.push({ raw, name: normalizeName(name), size: entry.uncompressedSize, index: list.length })
        }
        this.zip.readEntry()
      })
      this.zip.once("end", () => {
        if (encrypted) {
          reject(new ZipError("Archive is password protected", "ENCRYPTED"))
        } else {
          resolve(list)
        }
      })
      this.zip.once("error", (err) => reject(new ZipError(err.message, "UNSUPPORTED")))
      this.zip.readEntry()
    })
    return { type: "zip", solid: false, entries }
  }

  _stream(rawName) {
    return new Promise((resolve, reject) => {
      let entry = this.byName.get(rawName)
      if (!entry || !this.zip) {
        return reject(new ZipError("File not found in archive", "NOTFOUND"))
      }
      this.zip.openReadStream(entry, (err, stream) => {
        if (err) {
          // e.g. a compression method yauzl doesn't know (deflate64, lzma...)
          return reject(new ZipError(err.message, "UNSUPPORTED_ENTRY"))
        }
        resolve(stream)
      })
    })
  }

  async extractToBuffer(rawName) {
    let stream = await this._stream(rawName)
    return new Promise((resolve, reject) => {
      let chunks = []
      stream.on("data", (c) => chunks.push(c))
      stream.on("end", () => resolve(Buffer.concat(chunks)))
      stream.on("error", (err) => reject(new ZipError(err.message, "FAILED")))
    })
  }

  async extractToFile(rawName, outFile) {
    let stream = await this._stream(rawName)
    return new Promise((resolve, reject) => {
      let out = createWriteStream(outFile)
      stream.on("error", (err) => {
        out.destroy()
        reject(new ZipError(err.message, "FAILED"))
      })
      out.on("error", reject)
      out.on("finish", () => resolve(outFile))
      stream.pipe(out)
    })
  }

  close() {
    if (this.zip) {
      try {
        this.zip.close()
      } catch (err) {
        // already closed
      }
      this.zip = null
    }
  }
}
