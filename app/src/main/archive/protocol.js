/**
 * meview:// protocol: how the viewer loads media.
 *
 *   meview://archive/<archiveId>/<encoded entry name>[?thumb=1][&ifcached=1]
 *   meview://file/<encoded absolute path>
 *
 * Supports HTTP range requests so videos can seek, and sends CORS headers so
 * the thumbnail panel can draw frames into a canvas.
 */
import { protocol } from "electron"
import { createReadStream, promises as fsp } from "fs"
import { Readable } from "stream"
import mime from "mime-types"

export const SCHEME = "meview"

export function registerSchemePrivileges() {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: SCHEME,
      privileges: { standard: true, secure: true, stream: true, supportFetchAPI: true, corsEnabled: true }
    }
  ])
}

function baseHeaders(name, size) {
  return {
    "Content-Type": mime.lookup(name) || "application/octet-stream",
    "Accept-Ranges": "bytes",
    "Access-Control-Allow-Origin": "*",
    "Cache-Control": "no-cache",
    "Content-Length": String(size)
  }
}

/** Parses a "bytes=a-b" header. Returns null for "whole file", false for unsatisfiable. */
export function parseRange(header, size) {
  if (!header) {
    return null
  }
  let m = /^bytes=(\d*)-(\d*)$/.exec(header.trim())
  if (!m || (m[1] === "" && m[2] === "")) {
    return null
  }
  let start, end
  if (m[1] === "") {
    // suffix range: last N bytes
    let n = parseInt(m[2], 10)
    if (n === 0) {
      return false
    }
    start = Math.max(0, size - n)
    end = size - 1
  } else {
    start = parseInt(m[1], 10)
    end = m[2] === "" ? size - 1 : Math.min(parseInt(m[2], 10), size - 1)
  }
  if (start >= size || start > end) {
    return false
  }
  return { start, end }
}

function respond(name, size, range, makeBody) {
  let headers = baseHeaders(name, size)
  if (range === false) {
    headers["Content-Range"] = `bytes */${size}`
    headers["Content-Length"] = "0"
    return new Response(null, { status: 416, headers })
  }
  if (range) {
    headers["Content-Range"] = `bytes ${range.start}-${range.end}/${size}`
    headers["Content-Length"] = String(range.end - range.start + 1)
    return new Response(makeBody(range.start, range.end), { status: 206, headers })
  }
  return new Response(size ? makeBody(0, size - 1) : null, { status: 200, headers })
}

function fileBody(path) {
  return (start, end) => Readable.toWeb(createReadStream(path, { start, end }))
}

function bufferBody(buffer) {
  return (start, end) => buffer.subarray(start, end + 1)
}

function errorResponse(status, message) {
  return new Response(message, {
    status,
    headers: { "Content-Type": "text/plain", "Access-Control-Allow-Origin": "*" }
  })
}

export function registerProtocolHandler(service) {
  protocol.handle(SCHEME, async (request) => {
    let url
    try {
      url = new URL(request.url)
    } catch (err) {
      return errorResponse(400, "bad url")
    }
    let rangeHeader = request.headers.get("range")
    try {
      if (url.host === "archive") {
        let parts = url.pathname.split("/")
        // ["", id, encodedName]
        let id = parts[1]
        let name = decodeURIComponent(parts.slice(2).join("/"))
        let session = service.session(id)
        if (!session) {
          return errorResponse(404, "archive not open")
        }
        let thumb = url.searchParams.get("thumb") === "1"
        let ifCached = url.searchParams.get("ifcached") === "1"
        let item = await session.get(name, {
          // thumbnails don't push the pages you are reading out of the cache
          cache: !thumb,
          priority: thumb ? "low" : "high",
          ifCached
        })
        let range = parseRange(rangeHeader, item.size)
        return respond(name, item.size, range, item.buffer ? bufferBody(item.buffer) : fileBody(item.path))
      }
      if (url.host === "file") {
        let path = decodeURIComponent(url.pathname.slice(1))
        let st = await fsp.stat(path)
        if (!st.isFile()) {
          return errorResponse(404, "not a file")
        }
        let range = parseRange(rangeHeader, st.size)
        return respond(path, st.size, range, fileBody(path))
      }
      return errorResponse(404, "unknown")
    } catch (err) {
      let status = err.code === "NOTCACHED" || err.code === "NOTFOUND" || err.code === "ENOENT" || err.code === "CLOSED" ? 404 : 500
      return errorResponse(status, err.message)
    }
  })
}
