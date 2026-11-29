/**
 * Thin wrapper around the 7-Zip command line program.
 *
 * meView ships the official 7-Zip binary (see scripts/fetch-7zip.js) and uses
 * it to list archives and to extract single files. When the bundled binary is
 * missing (e.g. a dev checkout or a mac build) it falls back to a 7-Zip that
 * is installed on the system.
 */
import { spawn, spawnSync } from "child_process"
import { existsSync, writeFileSync, unlinkSync, accessSync, constants, createWriteStream } from "fs"
import { join, resolve as resolvePath } from "path"
import { tmpdir } from "os"
import { app } from "electron"

const IS_WIN = process.platform === "win32"
// a password that is never right: 7-Zip fails fast instead of waiting for input
const NO_PASSWORD = "-pmeview-no-password"

let resolvedBinary // undefined = not searched yet, null = not found

function isExecutable(file) {
  try {
    accessSync(file, IS_WIN ? constants.F_OK : constants.X_OK)
    return true
  } catch (err) {
    return false
  }
}

function candidates() {
  let list = []
  let platformDir = `${process.platform}-${process.arch}`
  let exeNames = IS_WIN ? ["7z.exe"] : ["7zzs", "7zz"]
  let dirs = []
  if (app && app.isPackaged) {
    dirs.push(join(process.resourcesPath, "7zip"))
  }
  // dev checkout: <repo>/vendor/7zip/<platform>-<arch>
  dirs.push(join(__dirname, "..", "..", "..", "..", "vendor", "7zip", platformDir))
  for (let dir of dirs) {
    for (let exe of exeNames) {
      list.push(join(dir, exe))
    }
  }
  if (IS_WIN) {
    for (let base of [process.env.ProgramFiles, process.env["ProgramFiles(x86)"], process.env.ProgramW6432]) {
      if (base) {
        list.push(join(base, "7-Zip", "7z.exe"))
      }
    }
    list.push("7z.exe")
  } else {
    // system installs: official 7-Zip (7zz) first, then p7zip (7z). 7za can't read RAR, so it is last.
    list.push("7zz", "7z", "/usr/bin/7zz", "/usr/bin/7z", "/usr/local/bin/7zz", "/opt/homebrew/bin/7zz", "7za")
  }
  return list
}

function works(bin) {
  try {
    let res = spawnSync(bin, ["i"], { windowsHide: true, timeout: 10000, encoding: "utf8" })
    return res.status === 0 && /7-Zip/.test(res.stdout || "")
  } catch (err) {
    return false
  }
}

export function findBinary() {
  if (resolvedBinary !== undefined) {
    return resolvedBinary
  }
  resolvedBinary = null
  for (let bin of candidates()) {
    let isPath = bin.includes("/") || bin.includes("\\")
    if (isPath && (!existsSync(bin) || !isExecutable(bin))) {
      continue
    }
    if (works(bin)) {
      resolvedBinary = bin
      break
    }
  }
  return resolvedBinary
}

export function binaryInfo() {
  let bin = findBinary()
  if (!bin) {
    return { found: false }
  }
  let version = ""
  try {
    let res = spawnSync(bin, ["i"], { windowsHide: true, timeout: 10000, encoding: "utf8" })
    let m = /7-Zip[^\r\n]*?(\d+\.\d+)/.exec(res.stdout || "")
    version = m ? m[1] : ""
    let rar = /\bRar5\b/.test(res.stdout || "")
    return { found: true, path: bin, version, rar }
  } catch (err) {
    return { found: true, path: bin, version }
  }
}

export class SevenZipError extends Error {
  constructor(message, code) {
    super(message)
    this.code = code
  }
}

function classifyError(stderr) {
  if (/Wrong password|encrypted|Can not open encrypted/i.test(stderr)) {
    return new SevenZipError("Archive is password protected", "ENCRYPTED")
  }
  if (/Cannot open the file as archive|is not archive|Unsupported/i.test(stderr)) {
    return new SevenZipError("Unsupported or damaged archive", "UNSUPPORTED")
  }
  return new SevenZipError((stderr || "7-Zip failed").trim().split(/\r?\n/).slice(-3).join(" "), "FAILED")
}

function run(args, { onStdout } = {}) {
  let bin = findBinary()
  if (!bin) {
    return Promise.reject(new SevenZipError("7-Zip was not found", "NO7ZIP"))
  }
  return new Promise((resolve, reject) => {
    let child = spawn(bin, args, { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] })
    let out = []
    let err = ""
    child.stdout.on("data", (chunk) => {
      if (onStdout) {
        onStdout(chunk)
      } else {
        out.push(chunk)
      }
    })
    child.stderr.on("data", (chunk) => {
      err += chunk.toString("utf8")
    })
    child.on("error", (e) => reject(new SevenZipError(e.message, "FAILED")))
    child.on("close", (code) => {
      // 1 = warning (e.g. some files skipped); data is still usable
      if (code === 0 || code === 1) {
        resolve(Buffer.concat(out))
      } else {
        reject(classifyError(err))
      }
    })
  })
}

/**
 * Lists an archive.
 *
 * @returns {Promise<{type: string, solid: boolean, entries: {name: string, raw: string, size: number, index: number}[]}>}
 */
export async function list(archivePath) {
  let buf = await run(["l", "-slt", "-sccUTF-8", "-bd", NO_PASSWORD, "--", archivePath])
  let text = buf.toString("utf8")
  let sep = text.indexOf("\n----------")
  if (sep === -1) {
    throw new SevenZipError("Unsupported or damaged archive", "UNSUPPORTED")
  }
  let header = parseBlock(text.slice(0, sep).split(/\r?\n--\r?\n/).pop())
  let blocks = text.slice(sep + 11).split(/\r?\n\r?\n/)
  let entries = []
  let anyEncrypted = false
  for (let block of blocks) {
    let props = parseBlock(block)
    if (!("Path" in props)) {
      continue
    }
    let isDir = props.Folder === "+" || /^D/.test((props.Attributes || "").trim())
    if (props.Encrypted === "+") {
      anyEncrypted = true
    }
    if (isDir) {
      continue
    }
    entries.push({
      raw: props.Path,
      name: normalizeName(props.Path),
      size: parseInt(props.Size, 10) || 0,
      index: entries.length
    })
  }
  if (header.Encrypted === "+" || (anyEncrypted && entries.length)) {
    throw new SevenZipError("Archive is password protected", "ENCRYPTED")
  }
  let type = (header.Type || "").toLowerCase()
  // a non-solid 7z/rar lets 7-Zip seek straight to a file; solid ones and
  // compressed tarballs have to be decompressed from the start every time
  let solid = header.Solid === "+" || ["gzip", "bzip2", "xz", "zstd", "lzma"].includes(type)
  return { type, solid, entries }
}

/** "./Vol 1\\001.jpg" -> "Vol 1/001.jpg" */
export function normalizeName(name) {
  return name.replace(/\\/g, "/").replace(/^(\.\/|\/)+/, "")
}

function parseBlock(block) {
  let props = {}
  for (let line of block.split(/\r?\n/)) {
    let i = line.indexOf(" = ")
    if (i > 0) {
      props[line.slice(0, i)] = line.slice(i + 3)
    } else if (line.endsWith(" =")) {
      props[line.slice(0, -2)] = ""
    }
  }
  return props
}

let listFileCounter = 0
function withListFile(names, fn) {
  let file = join(tmpdir(), `meview-7z-${process.pid}-${++listFileCounter}.txt`)
  writeFileSync(file, names.join("\n") + "\n", "utf8")
  let cleanup = () => {
    try {
      unlinkSync(file)
    } catch (err) {
      // ignore
    }
  }
  return fn(file).then(
    (res) => {
      cleanup()
      return res
    },
    (err) => {
      cleanup()
      throw err
    }
  )
}

/**
 * Extracts one file of an archive into memory.
 * (No "--" here: after it 7-Zip would read "@listfile" as a literal name. The
 * archive path is absolute, so it can't be mistaken for a switch.)
 * Names go through a UTF-8 list file with wildcards disabled (-spd), so names
 * containing [ ] * ? @ or non-latin characters work.
 */
export function extractToBuffer(archivePath, rawName) {
  return withListFile([rawName], (listFile) =>
    run(["e", "-so", "-spd", "-sccUTF-8", "-scsUTF-8", "-bd", NO_PASSWORD, resolvePath(archivePath), `@${listFile}`])
  )
}

/**
 * Extracts one file of an archive to a file on disk (for files too big to keep in memory).
 */
export function extractToFile(archivePath, rawName, outFile) {
  let bin = findBinary()
  if (!bin) {
    return Promise.reject(new SevenZipError("7-Zip was not found", "NO7ZIP"))
  }
  return withListFile([rawName], (listFile) => {
    return new Promise((resolve, reject) => {
      let out = createWriteStream(outFile)
      let child = spawn(
        bin,
        ["e", "-so", "-spd", "-sccUTF-8", "-scsUTF-8", "-bd", NO_PASSWORD, resolvePath(archivePath), `@${listFile}`],
        { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] }
      )
      let err = ""
      let exitCode = null
      let written = false
      let finish = () => {
        if (exitCode === null || !written) {
          return
        }
        if (exitCode === 0 || exitCode === 1) {
          resolve(outFile)
        } else {
          reject(classifyError(err))
        }
      }
      // pipe() applies backpressure, so a fast 7-Zip never outruns the disk
      child.stdout.pipe(out)
      out.on("finish", () => {
        written = true
        finish()
      })
      out.on("error", (e) => {
        child.kill()
        reject(e)
      })
      child.stderr.on("data", (chunk) => {
        err += chunk.toString("utf8")
      })
      child.on("error", (e) => {
        out.destroy()
        reject(new SevenZipError(e.message, "FAILED"))
      })
      child.on("close", (code) => {
        exitCode = code === null ? -1 : code
        finish()
      })
    })
  })
}

/**
 * Extracts the whole archive into a folder, reporting each file as it starts.
 * Used for solid archives, where extracting files one by one would decompress
 * the archive from the beginning every time.
 *
 * @returns {{promise: Promise<void>, kill: Function}}
 */
export function extractAll(archivePath, outDir, onFileStarted) {
  let bin = findBinary()
  if (!bin) {
    return { promise: Promise.reject(new SevenZipError("7-Zip was not found", "NO7ZIP")), kill() {} }
  }
  let child = spawn(
    bin,
    ["x", "-y", "-bb1", "-bd", "-sccUTF-8", "-aoa", NO_PASSWORD, `-o${outDir}`, "--", archivePath],
    { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] }
  )
  let rest = ""
  let err = ""
  child.stdout.on("data", (chunk) => {
    rest += chunk.toString("utf8")
    let lines = rest.split(/\r?\n/)
    rest = lines.pop()
    for (let line of lines) {
      if (line.startsWith("- ")) {
        onFileStarted(normalizeName(line.slice(2)))
      }
    }
  })
  child.stderr.on("data", (chunk) => {
    err += chunk.toString("utf8")
  })
  let promise = new Promise((resolve, reject) => {
    child.on("error", (e) => reject(new SevenZipError(e.message, "FAILED")))
    child.on("close", (code, signal) => {
      if (signal) {
        reject(new SevenZipError("cancelled", "CANCELLED"))
      } else if (code === 0 || code === 1) {
        resolve()
      } else {
        reject(classifyError(err))
      }
    })
  })
  return {
    promise,
    kill() {
      try {
        child.kill()
      } catch (e) {
        // already gone
      }
    }
  }
}
