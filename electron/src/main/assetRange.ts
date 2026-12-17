import { open, stat } from "node:fs/promises"
import { extname } from "node:path"
import { Readable } from "node:stream"

const mediaMimeTypes: Record<string, string> = {
  ".mp4": "video/mp4", ".mov": "video/quicktime", ".webm": "video/webm", ".avi": "video/x-msvideo",
  ".mp3": "audio/mpeg", ".wav": "audio/wav", ".m4a": "audio/mp4", ".aac": "audio/aac"
}

export async function rangeResponse(path: string, range: string, method: string): Promise<Response | null> {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(range.trim())
  if (!match) return null
  const metadata = await stat(path)
  const size = metadata.size
  if (!size) return new Response(null, { status: 416, headers: { "Content-Range": "bytes */0" } })
  let start: number
  let end: number
  if (!match[1]) {
    const suffix = Math.max(1, Number(match[2]) || 1)
    start = Math.max(0, size - suffix)
    end = size - 1
  } else {
    start = Number(match[1])
    end = match[2] ? Number(match[2]) : size - 1
  }
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start >= size || end < start) {
    return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${size}` } })
  }
  end = Math.min(end, size - 1)
  const headers = new Headers({
    "Accept-Ranges": "bytes",
    "Access-Control-Allow-Origin": "*",
    "Content-Length": String(end - start + 1),
    "Content-Range": `bytes ${start}-${end}/${size}`,
    "Content-Type": mediaMimeTypes[extname(path).toLowerCase()] || "application/octet-stream"
  })
  if (method === "HEAD") return new Response(null, { status: 206, headers })
  // Open the file before returning the response. createReadStream(path) opens
  // lazily, so a simultaneous move can otherwise turn into an unhandled stream
  // error in Electron's main process after the protocol handler has returned.
  const handle = await open(path, "r")
  const body = Readable.toWeb(handle.createReadStream({ start, end, autoClose: true })) as unknown as BodyInit
  return new Response(body, { status: 206, headers })
}
