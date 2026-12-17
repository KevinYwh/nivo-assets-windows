import { app, net } from "electron"
import { spawn } from "node:child_process"
import { createHash } from "node:crypto"
import { createWriteStream } from "node:fs"
import { rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Readable, Transform } from "node:stream"
import { pipeline } from "node:stream/promises"
import type { UpdateDownloadProgress } from "../shared/types"

const UPDATE_URL = "https://api.gitcode.com/api/v5/repos/gcw_AEzIOMsw/nivo-assets-releases/raw/latest.json?ref=main"
const UPDATE_MIRROR_URL = "https://flowstudio.top/updates/nivo-assets/latest.json"
let activeDownloadController: AbortController | null = null

export interface UpdateInfo {
  currentVersion: string
  latestVersion: string
  available: boolean
  url: string
  log: string
  publishedAt?: string
  size: number
  sha256: string
}

function versionParts(version: string): number[] {
  return version.replace(/^v/i, "").split(".").map((part) => Number.parseInt(part, 10) || 0)
}

function isNewerVersion(latest: string, current: string): boolean {
  const left = versionParts(latest)
  const right = versionParts(current)
  const length = Math.max(left.length, right.length)
  for (let index = 0; index < length; index += 1) {
    const difference = (left[index] ?? 0) - (right[index] ?? 0)
    if (difference !== 0) return difference > 0
  }
  return false
}

async function fetchChecked(url: string, init?: RequestInit): Promise<Response> {
  const response = await net.fetch(url, {
    ...init,
    headers: { "User-Agent": `Nivo-Assets/${app.getVersion()}`, ...init?.headers }
  })
  if (!response.ok) throw new Error(`更新服务器返回 ${response.status}`)
  return response
}

export async function checkForUpdates(): Promise<UpdateInfo> {
  for (const url of [UPDATE_URL, UPDATE_MIRROR_URL]) {
    try {
      return await readUpdateManifest(url)
    } catch {
      // An unavailable or invalid feed must not prevent trying the other one.
    }
  }
  throw new Error("暂时无法读取 GitCode 和官网的更新清单。请稍后重试，或到 Nivo 官网手动下载。")
}

async function readUpdateManifest(feedUrl: string): Promise<UpdateInfo> {
  const response = await fetchChecked(feedUrl, { signal: AbortSignal.timeout(7000) })
  const data = await response.json() as {
    version?: string
    product?: string
    status?: string
    releaseDate?: string
    publishedAt?: string
    summary?: string
    releaseNotes?: string
    downloadUrl?: string
    assets?: Array<{ url?: string; size?: number; sha256?: string; platform?: string; arch?: string }>
  }
  if (data?.product !== "Nivo Assets" || data.status !== "published" || typeof data.version !== "string" || !/^\d+\.\d+\.\d+$/.test(data.version)) {
    throw new Error("更新清单无效。")
  }
  const asset = data.assets?.find((item) => item.platform === "win32" && item.arch === "x64")
  const latestVersion = data.version
  const url = String(asset?.url || data.downloadUrl || "")
  const size = Number(asset?.size || 0)
  const sha256 = String(asset?.sha256 || "").trim().toUpperCase()
  if (url && !url.startsWith("https://")) throw new Error("更新下载地址无效。")
  if (isNewerVersion(latestVersion, app.getVersion())) {
    if (!asset) throw new Error("更新清单缺少 Windows x64 安装包。")
    if (!url) throw new Error("更新清单缺少安装包地址。")
    if (!Number.isSafeInteger(size) || size <= 0) throw new Error("更新清单缺少有效的安装包大小。")
    if (!/^[A-F0-9]{64}$/.test(sha256)) throw new Error("更新清单缺少有效的 SHA-256。")
  }
  return {
    currentVersion: app.getVersion(),
    latestVersion,
    available: isNewerVersion(latestVersion, app.getVersion()),
    url,
    log: String(data.releaseNotes || data.summary || "日常优化更新。"),
    publishedAt: String(data.publishedAt || data.releaseDate || "") || undefined,
    size,
    sha256
  }
}

export async function downloadAndInstallUpdate(
  update: UpdateInfo,
  onProgress: (progress: UpdateDownloadProgress) => void = () => undefined
): Promise<void> {
  let downloaded = 0
  if (activeDownloadController) throw new Error("已有更新正在下载。")
  const controller = new AbortController()
  activeDownloadController = controller
  const output = join(tmpdir(), "NivoAssets_Update.exe")

  let total = 0
  let startedAt = Date.now()
  let lastReportedAt = 0
  const report = (status: UpdateDownloadProgress["status"], error?: string): void => {
    const elapsedSeconds = Math.max((Date.now() - startedAt) / 1000, .001)
    const rawPercent = total > 0 ? downloaded / total * 100 : 0
    onProgress({
      status,
      downloaded,
      total,
      percent: status === "completed" ? 100 : Math.min(99.9, rawPercent),
      speed: downloaded / elapsedSeconds,
      ...(error ? { error } : {})
    })
  }

  try {
    const { url, size: expectedSize, sha256: expectedSha256 } = update
    if (!url.startsWith("https://")) throw new Error("更新下载地址无效。")
    if (!Number.isSafeInteger(expectedSize) || expectedSize <= 0) throw new Error("安装包大小校验信息无效。")
    if (!/^[A-F0-9]{64}$/.test(expectedSha256)) throw new Error("安装包 SHA-256 校验信息无效。")
    await rm(output, { force: true })
    report("starting")
    const response = await fetchChecked(url, { signal: controller.signal })
    if (!response.body) throw new Error("更新文件没有可下载内容。")
    total = Number.parseInt(response.headers.get("content-length") || "0", 10) || 0
    startedAt = Date.now()
    report("downloading")
    const hash = createHash("sha256")
    const meter = new Transform({
      transform(chunk, _encoding, callback) {
        downloaded += chunk.length
        hash.update(chunk)
        const now = Date.now()
        if (now - lastReportedAt >= 100) {
          lastReportedAt = now
          report("downloading")
        }
        callback(null, chunk)
      }
    })
    await pipeline(Readable.fromWeb(response.body as never), meter, createWriteStream(output))
    if (controller.signal.aborted) throw new DOMException("更新下载已取消。", "AbortError")
    if (downloaded !== expectedSize) throw new Error(`安装包大小校验失败：预期 ${expectedSize}，实际 ${downloaded}。`)
    const actualSha256 = hash.digest("hex").toUpperCase()
    if (actualSha256 !== expectedSha256) throw new Error("安装包 SHA-256 校验失败，已取消安装。")
    if (!total) total = downloaded
    report("completed")
    spawn(output, [], { detached: true, stdio: "ignore", windowsHide: false }).unref()
    setTimeout(() => app.quit(), 300)
  } catch (reason) {
    await rm(output, { force: true }).catch(() => undefined)
    if (controller.signal.aborted) {
      report("cancelled")
      throw new Error("更新下载已取消。")
    }
    const message = reason instanceof Error ? reason.message : String(reason)
    report("failed", message)
    throw reason
  } finally {
    if (activeDownloadController === controller) activeDownloadController = null
  }
}

export { isNewerVersion }

export function cancelUpdateDownload(): boolean {
  if (!activeDownloadController) return false
  activeDownloadController.abort()
  return true
}
