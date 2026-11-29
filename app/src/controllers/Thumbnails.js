/**
 * Makes small thumbnails for the side panel, a few at a time and only for the
 * ones that are (nearly) visible.
 *
 * Images are decoded and scaled down with createImageBitmap and stored as
 * small WebP blobs, so even a 1000 page comic costs only a few MB.
 */
const CONCURRENCY = 3
const VIDEO_TIMEOUT = 30000
// videos in archives up to this size are extracted (low priority) for a thumbnail
const ARCHIVE_VIDEO_THUMB_MAX = 64 * 1024 * 1024

function thumbWidth() {
  return Math.round(160 * Math.min(2, window.devicePixelRatio || 1))
}

async function bitmapToUrl(bitmap) {
  let canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
  canvas.getContext("2d").drawImage(bitmap, 0, 0)
  bitmap.close()
  let blob = await canvas.convertToBlob({ type: "image/webp", quality: 0.8 })
  return URL.createObjectURL(blob)
}

async function imageThumb(mf) {
  let res = await fetch(mf.thumbUrl())
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`)
  }
  let blob = await res.blob()
  if (/svg/.test(mf.mimetype)) {
    // createImageBitmap can't decode SVG from a blob; SVGs are small anyway
    return URL.createObjectURL(new Blob([blob], { type: "image/svg+xml" }))
  }
  let bitmap = await createImageBitmap(blob, { resizeWidth: thumbWidth(), resizeQuality: "medium" })
  return bitmapToUrl(bitmap)
}

function videoThumb(mf) {
  return new Promise((resolve, reject) => {
    let video = document.createElement("video")
    let done = false
    let timer = setTimeout(() => finish(new Error("timeout")), VIDEO_TIMEOUT)
    function finish(err, value) {
      if (done) {
        return
      }
      done = true
      clearTimeout(timer)
      video.removeAttribute("src")
      video.load()
      if (err) {
        reject(err)
      } else {
        resolve(value)
      }
    }
    video.crossOrigin = "anonymous"
    video.muted = true
    video.preload = "metadata"
    video.onerror = () => finish(new Error("video error"))
    video.onloadedmetadata = () => {
      let d = video.duration
      // a frame at about 10% of the video (the first frames are often black)
      video.currentTime = Number.isFinite(d) && d > 0 ? d * 0.1 : 0
    }
    video.onseeked = async () => {
      try {
        let w = thumbWidth()
        let h = Math.max(1, Math.round((video.videoHeight / video.videoWidth) * w)) || w
        let bitmap = await createImageBitmap(video, { resizeWidth: w, resizeHeight: h, resizeQuality: "medium" })
        finish(null, { url: await bitmapToUrl(bitmap), duration: video.duration })
      } catch (err) {
        finish(err)
      }
    }
    // a video in an archive has to be extracted whole to get a frame: small
    // ones are (at the lowest priority), big ones only once they were viewed
    let small = mf.size > 0 && mf.size <= ARCHIVE_VIDEO_THUMB_MAX
    video.src = mf.thumbUrl({ ifCached: mf.inArchive && !small })
  })
}

export function formatDuration(seconds) {
  if (!Number.isFinite(seconds) || seconds <= 0) {
    return ""
  }
  let s = Math.round(seconds)
  let h = Math.floor(s / 3600)
  let m = Math.floor((s % 3600) / 60)
  let sec = String(s % 60).padStart(2, "0")
  return h ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`
}

export default class Thumbnails {
  constructor() {
    this.generation = 0
    this.queue = []
    this.running = 0
    this.urls = []
    this.visible = new Set()
  }

  /** Drops everything (new list) */
  reset() {
    this.generation++
    this.queue = []
    this.visible.clear()
    for (let url of this.urls) {
      URL.revokeObjectURL(url)
    }
    this.urls = []
  }

  setVisible(key, visible) {
    if (visible) {
      this.visible.add(key)
    } else {
      this.visible.delete(key)
    }
  }

  /**
   * @param {*} key identifies the job (only runs while visible)
   * @param {MediaFile} mf
   * @param {(result: {url?: string, duration?: number}|null) => void} callback null on failure
   */
  request(key, mf, callback) {
    this.queue.push({ key, mf, callback, generation: this.generation })
    this._pump()
  }

  _pump() {
    while (this.running < CONCURRENCY && this.queue.length) {
      let job = this.queue.shift()
      if (job.generation !== this.generation || !this.visible.has(job.key)) {
        // scrolled away before its turn; it is requested again when visible
        job.callback(undefined)
        continue
      }
      this.running++
      let work = job.mf.isVideo() ? videoThumb(job.mf) : imageThumb(job.mf).then((url) => ({ url }))
      work
        .then(
          (result) => {
            if (job.generation !== this.generation) {
              URL.revokeObjectURL(result.url)
              return
            }
            this.urls.push(result.url)
            job.callback(result)
          },
          () => {
            if (job.generation === this.generation) {
              job.callback(null)
            }
          }
        )
        .finally(() => {
          this.running--
          this._pump()
        })
    }
  }
}
