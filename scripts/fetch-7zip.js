#!/usr/bin/env node
/**
 * Downloads the official 7-Zip command line binaries that meView bundles
 * (used to open CBR/RAR, CB7/7Z and CBT/TAR archives) into vendor/7zip/.
 *
 *   node scripts/fetch-7zip.js                      # current platform + arch
 *   node scripts/fetch-7zip.js win32-x64 win32-arm64 linux-x64 linux-arm64
 *
 * Every download is checked against a pinned SHA-256 hash.
 * Extracting the Windows installers needs a `7z` (or `7zz`) on PATH; GitHub's
 * Windows and Ubuntu runners have one. Linux archives only need `tar`.
 */
const { createHash } = require("crypto")
const { execFileSync } = require("child_process")
const fs = require("fs")
const os = require("os")
const path = require("path")

const VERSION = "25.01"
const TAG = VERSION.replace(".", "")
const BASE = `https://github.com/ip7z/7zip/releases/download/${VERSION}`

const TARGETS = {
  "linux-x64": {
    file: `7z${TAG}-linux-x64.tar.xz`,
    sha256: "4ca3b7c6f2f67866b92622818b58233dc70367be2f36b498eb0bdeaaa44b53f4",
    keep: ["7zzs", "License.txt"]
  },
  "linux-arm64": {
    file: `7z${TAG}-linux-arm64.tar.xz`,
    sha256: "39c5140f02ce4436599303c59a149f654cb1bbc47cdc105a942120d747ae040d",
    keep: ["7zzs", "License.txt"]
  },
  "win32-x64": {
    file: `7z${TAG}-x64.exe`,
    sha256: "78afa2a1c773caf3cf7edf62f857d2a8a5da55fb0fff5da416074c0d28b2b55f",
    keep: ["7z.exe", "7z.dll", "License.txt"]
  },
  "win32-arm64": {
    file: `7z${TAG}-arm64.exe`,
    sha256: "6365c7c44e217b9c1009e065daf9f9aa37454e64315b4aaa263f7f8f060755dc",
    keep: ["7z.exe", "7z.dll", "License.txt"]
  }
}

const root = path.join(__dirname, "..")
const vendor = path.join(root, "vendor", "7zip")

async function download(url) {
  let res = await fetch(url, { redirect: "follow" })
  if (!res.ok) {
    throw new Error(`download failed (${res.status}): ${url}`)
  }
  return Buffer.from(await res.arrayBuffer())
}

function findSevenZip() {
  for (let bin of ["7z", "7zz", "C:\\Program Files\\7-Zip\\7z.exe"]) {
    try {
      execFileSync(bin, ["i"], { stdio: "ignore" })
      return bin
    } catch (err) {
      // try next
    }
  }
  throw new Error("Extracting the Windows 7-Zip installer needs 7z on PATH")
}

async function fetchTarget(name) {
  let target = TARGETS[name]
  if (!target) {
    throw new Error(`unknown target "${name}". Known: ${Object.keys(TARGETS).join(", ")}`)
  }
  let outDir = path.join(vendor, name)
  let marker = path.join(outDir, ".version")
  if (fs.existsSync(marker) && fs.readFileSync(marker, "utf8").trim() === VERSION) {
    console.log(`7-Zip ${VERSION} for ${name}: already present`)
    return
  }
  console.log(`7-Zip ${VERSION} for ${name}: downloading ${target.file}`)
  let data = await download(`${BASE}/${target.file}`)
  let hash = createHash("sha256").update(data).digest("hex")
  if (hash !== target.sha256) {
    throw new Error(`checksum mismatch for ${target.file}: ${hash}`)
  }
  let work = fs.mkdtempSync(path.join(os.tmpdir(), "meview-7zip-"))
  try {
    let archive = path.join(work, target.file)
    fs.writeFileSync(archive, data)
    let unpacked = path.join(work, "out")
    fs.mkdirSync(unpacked)
    if (target.file.endsWith(".tar.xz")) {
      execFileSync("tar", ["-xJf", archive, "-C", unpacked], { stdio: "inherit" })
    } else {
      execFileSync(findSevenZip(), ["x", "-y", `-o${unpacked}`, archive], { stdio: "ignore" })
    }
    fs.rmSync(outDir, { recursive: true, force: true })
    fs.mkdirSync(outDir, { recursive: true })
    for (let file of target.keep) {
      let src = path.join(unpacked, file)
      if (!fs.existsSync(src)) {
        throw new Error(`${file} missing in ${target.file}`)
      }
      fs.copyFileSync(src, path.join(outDir, file))
      if (!file.endsWith(".txt") && !file.endsWith(".dll")) {
        fs.chmodSync(path.join(outDir, file), 0o755)
      }
    }
    fs.writeFileSync(marker, VERSION)
    console.log(`7-Zip ${VERSION} for ${name}: ok`)
  } finally {
    fs.rmSync(work, { recursive: true, force: true })
  }
}

async function main() {
  let targets = process.argv.slice(2)
  if (!targets.length) {
    targets = [`${process.platform}-${process.arch}`]
  }
  for (let t of targets) {
    await fetchTarget(t)
  }
}

main().catch((err) => {
  console.error(err.message)
  process.exit(1)
})
