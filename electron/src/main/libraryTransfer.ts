import { ZipArchive, type ArchiverError, type ProgressData } from "archiver"
import yauzl, { type Entry, type ZipFile } from "yauzl"
import { createWriteStream } from "node:fs"
import { lstat, mkdir, readdir, rename, rm, stat, utimes } from "node:fs/promises"
import { basename, dirname, extname, isAbsolute, join, posix, relative, resolve } from "node:path"
import { randomUUID } from "node:crypto"
import { pipeline } from "node:stream/promises"
import { crc32 } from "node:zlib"
import type {
  LibraryExportResult,
  LibraryImportResult,
  LibraryPackageManifest,
  LibraryTransferProgress
} from "../shared/types"
import { isPluginMediaFile, pluginMediaDirectory, scanLibrary, validAssetExtensions } from "./library"

const packageFormat = "nivo-library" as const
const formatVersion = 2 as const
const manifestEntryName = "manifest.json"
const libraryPrefix = "library/"
const maxManifestBytes = 1024 * 1024
const maxEntries = 1_000_000
const suspiciousRatio = 500
const suspiciousRatioMinimum = 10 * 1024 * 1024

interface PackageFile {
  path: string
  archivePath: string
  size: number
  modifiedAt: Date
  asset: boolean
}

interface ArchiveManifest extends LibraryPackageManifest {
  fileModifiedAt?: Record<string, string>
}

type ProgressReporter = (progress: LibraryTransferProgress) => void

let activeController: AbortController | null = null

function abortError(): Error {
  const error = new Error("操作已取消。")
  error.name = "AbortError"
  return error
}

function ensureNotAborted(signal: AbortSignal): void {
  if (signal.aborted) throw abortError()
}

function cleanLibraryName(value: string): string {
  const cleaned = value.replace(/[<>:"/\\|?*\u0000-\u001f]/g, " ").replace(/[. ]+$/g, "").trim().slice(0, 100)
  return cleaned || "Nivo Assets 素材库"
}

function isCacheFile(name: string): boolean {
  const lower = name.toLowerCase()
  return lower.endsWith(".thumb.png") || lower.endsWith(".wave.png") ||
    lower.endsWith(".electron.thumb.png") || lower.endsWith(".electron.palette.thumb.png")
}

function persistentFile(name: string): boolean {
  const lower = name.toLowerCase()
  return validAssetExtensions.has(extname(lower)) || lower === ".nivo-library.json" ||
    lower === ".flowspace_pinned.json" || lower.endsWith(".nivo.json")
}

function archivePathFor(root: string, path: string): string {
  return libraryPrefix + relative(root, path).split("\\").join("/")
}

async function collectLibrary(root: string, signal: AbortSignal): Promise<{ files: PackageFile[]; categories: string[] }> {
  const rootPath = resolve(root)
  const rootMetadata = await stat(rootPath).catch(() => null)
  if (!rootMetadata?.isDirectory()) throw new Error("素材库目录不存在或无法访问。")
  const categories: string[] = []
  const files: PackageFile[] = []

  const collectDirectory = async (directory: string, category?: string): Promise<void> => {
    ensureNotAborted(signal)
    const entries = await readdir(directory, { withFileTypes: true })
    const assetNames = new Set(
      entries
        .filter((entry) => entry.isFile() && validAssetExtensions.has(extname(entry.name).toLowerCase()))
        .map((entry) => entry.name.toLowerCase())
    )
    for (const entry of entries) {
      ensureNotAborted(signal)
      const source = join(directory, entry.name)
      if (entry.isSymbolicLink()) throw new Error("素材库包含不支持的符号链接：" + entry.name)
      if (!entry.isFile() || isCacheFile(entry.name) || !persistentFile(entry.name)) continue
      if (category && entry.name.toLowerCase() === ".nivo-library.json") continue
      if (entry.name.toLowerCase().endsWith(".nivo.json") && !assetNames.has(entry.name.slice(0, -10).toLowerCase())) continue
      const metadata = await lstat(source)
      if (!metadata.isFile()) continue
      files.push({
        path: source,
        archivePath: archivePathFor(rootPath, source),
        size: metadata.size,
        modifiedAt: metadata.mtime,
        asset: validAssetExtensions.has(extname(entry.name).toLowerCase())
      })
    }
    if (category) categories.push(category)
    for (const entry of entries) {
      ensureNotAborted(signal)
      if (!entry.isDirectory() || entry.name.startsWith(".")) continue
      const childCategory = category ? category + "/" + entry.name : entry.name
      await collectDirectory(join(directory, entry.name), childCategory)
    }
  }

  await collectDirectory(rootPath)
  return { files, categories }
}

function startTransfer(): AbortController {
  if (activeController) throw new Error("已有素材库迁移任务正在进行。")
  activeController = new AbortController()
  return activeController
}

function finishTransfer(controller: AbortController): void {
  if (activeController === controller) activeController = null
}

export function cancelLibraryTransfer(): boolean {
  if (!activeController) return false
  activeController.abort()
  return true
}

function reportProgress(
  report: ProgressReporter,
  operation: "export" | "import",
  status: LibraryTransferProgress["status"],
  processed: number,
  total: number,
  startedAt: number,
  currentFile = "",
  error?: string
): void {
  const elapsed = Math.max((Date.now() - startedAt) / 1000, .001)
  report({
    operation,
    status,
    currentFile,
    processed,
    total,
    percent: total > 0 ? Math.min(100, Math.round(processed / total * 100)) : 0,
    speed: processed / elapsed,
    error
  })
}

export async function exportLibraryPackage(
  root: string,
  outputPath: string,
  appVersion: string,
  report: ProgressReporter = () => undefined
): Promise<LibraryExportResult> {
  const controller = startTransfer()
  const { signal } = controller
  const startedAt = Date.now()
  const temporaryOutput = outputPath + ".partial-" + randomUUID()
  let processed = 0
  let total = 0
  try {
    reportProgress(report, "export", "preparing", 0, 0, startedAt)
    const { files, categories } = await collectLibrary(root, signal)
    const snapshot = await scanLibrary(root)
    const attachments = new Set(snapshot.assets.flatMap(asset => (asset.pluginMedia ?? []).map(media => media.path))
      .filter(path => dirname(resolve(path)) === join(resolve(root), pluginMediaDirectory) && isPluginMediaFile(basename(path))))
    for (const path of attachments) {
      ensureNotAborted(signal)
      const metadata = await lstat(path)
      if (!metadata.isFile()) throw new Error("素材库插件附件已变化，请重新备份。")
      files.push({path, archivePath:archivePathFor(resolve(root),path), size:metadata.size, modifiedAt:metadata.mtime, asset:false})
    }
    total = files.reduce((sum, file) => sum + file.size, 0)
    const manifest: ArchiveManifest = {
      format: packageFormat,
      formatVersion: attachments.size ? formatVersion : 1,
      createdAt: new Date().toISOString(),
      appVersion,
      libraryName: cleanLibraryName(basename(resolve(root))),
      assetCount: attachments.size ? snapshot.assets.length : files.filter((file) => file.asset).length,
      categoryCount: attachments.size ? snapshot.categories.length : categories.length,
      totalBytes: attachments.size ? total : files.filter((file) => file.asset).reduce((sum, file) => sum + file.size, 0),
      fileModifiedAt: Object.fromEntries(files.map((file) => [file.archivePath, file.modifiedAt.toISOString()]))
    }
    await mkdir(dirname(outputPath), { recursive: true })
    const output = createWriteStream(temporaryOutput, { flags: "wx" })
    const archive = new ZipArchive({ zlib: { level: 1 } })
    let currentFile = ""
    const abort = (): void => {
      archive.abort()
      output.destroy()
    }
    signal.addEventListener("abort", abort, { once: true })
    const completion = new Promise<void>((resolvePromise, reject) => {
      output.on("close", resolvePromise)
      output.on("error", reject)
      archive.on("error", reject)
      archive.on("warning", (warning: ArchiverError) => {
        if (warning.code !== "ENOENT") reject(warning)
      })
      archive.on("entry", (entry) => { currentFile = entry.name })
      archive.on("progress", (progress: ProgressData) => {
        processed = Math.min(total, progress.fs.processedBytes)
        reportProgress(report, "export", "transferring", processed, total, startedAt, currentFile)
      })
    })
    archive.pipe(output)
    archive.append(JSON.stringify(manifest, null, 2), { name: manifestEntryName, date: new Date(manifest.createdAt) })
    for (const category of categories) archive.append("", { name: libraryPrefix + category + "/" })
    for (const file of files) {
      ensureNotAborted(signal)
      archive.file(file.path, { name: file.archivePath, date: file.modifiedAt })
    }
    void archive.finalize().catch(() => undefined)
    await completion
    signal.removeEventListener("abort", abort)
    ensureNotAborted(signal)
    await rm(outputPath, { force: true })
    await rename(temporaryOutput, outputPath)
    reportProgress(report, "export", "completed", total, total, startedAt)
    return { path: outputPath, manifest }
  } catch (reason) {
    await rm(temporaryOutput, { force: true }).catch(() => undefined)
    const error = signal.aborted ? abortError() : reason instanceof Error ? reason : new Error(String(reason))
    reportProgress(report, "export", signal.aborted ? "cancelled" : "failed", processed, total, startedAt, "", error.message)
    throw error
  } finally {
    finishTransfer(controller)
  }
}

function openZip(path: string): Promise<ZipFile> {
  return new Promise((resolvePromise, reject) => {
    yauzl.open(path, { lazyEntries: true, validateEntrySizes: true, autoClose: false }, (error, zip) => {
      if (error || !zip) reject(error || new Error("无法打开迁移包。"))
      else resolvePromise(zip)
    })
  })
}

function listEntries(zip: ZipFile, signal?: AbortSignal): Promise<Entry[]> {
  return new Promise((resolvePromise, reject) => {
    const entries: Entry[] = []
    zip.on("entry", (entry) => {
      try {
        if (signal) ensureNotAborted(signal)
        validateEntry(entry)
        entries.push(entry)
        if (entries.length > maxEntries) throw new Error("迁移包文件数量异常。")
        zip.readEntry()
      } catch (error) {
        reject(error)
      }
    })
    zip.on("end", () => resolvePromise(entries))
    zip.on("error", reject)
    zip.readEntry()
  })
}

function verifyCrc(entry: Entry, checksum: number): void {
  if ((checksum >>> 0) !== (entry.crc32 >>> 0)) throw new Error("迁移包文件校验失败，内容可能已损坏：" + entry.fileName)
}

function readZipEntry(zip: ZipFile, entry: Entry, limit: number): Promise<Buffer> {
  return new Promise((resolvePromise, reject) => {
    zip.openReadStream(entry, (error, stream) => {
      if (error || !stream) return reject(error || new Error("无法读取迁移包内容。"))
      const chunks: Buffer[] = []
      let size = 0
      let checksum = 0
      stream.on("data", (chunk: Buffer) => {
        size += chunk.length
        if (size > limit) stream.destroy(new Error("迁移包清单过大。"))
        else {
          checksum = crc32(chunk, checksum)
          chunks.push(chunk)
        }
      })
      stream.on("error", reject)
      stream.on("end", () => {
        try {
          verifyCrc(entry, checksum)
          resolvePromise(Buffer.concat(chunks))
        } catch (reason) {
          reject(reason)
        }
      })
    })
  })
}

function safeEntryName(name: string): string {
  if (!name || name.includes("\\") || name.includes("\0") || isAbsolute(name) || /^[a-z]:/i.test(name)) {
    throw new Error("迁移包包含不安全路径。")
  }
  const normalized = posix.normalize(name)
  if (normalized === ".." || normalized.startsWith("../") || normalized.includes("/../")) {
    throw new Error("迁移包包含越界路径。")
  }
  return normalized
}

function validArchiveCategory(value: string): boolean {
  return Boolean(value && value !== "全部" && value !== "未分类" && !value.startsWith(".") && !/[\/:*?"<>|]/.test(value))
}

function validateLibraryEntry(name: string): void {
  if (!name.startsWith(libraryPrefix)) return
  const relativeName = name.slice(libraryPrefix.length)
  if (!relativeName) return
  const directory = relativeName.endsWith("/")
  const parts = relativeName.replace(/\/$/, "").split("/")
  if(parts[0] === pluginMediaDirectory){
    if((directory && parts.length === 1)||(!directory && parts.length === 2 && isPluginMediaFile(parts[1]))) return
    throw new Error("迁移包插件附件路径无效。")
  }
  if (directory) {
    if (parts.length < 1 || parts.length > 32 || parts.some((part) => !validArchiveCategory(part))) {
      throw new Error("迁移包分类结构无效。")
    }
    return
  }
  const categoryParts = parts.slice(0, -1)
  if (parts.length < 1 || parts.length > 33 || categoryParts.some((part) => !validArchiveCategory(part))) {
    throw new Error("迁移包素材目录层级无效。")
  }
  const fileName = parts[parts.length - 1]
  const lower = fileName.toLowerCase()
  if (isCacheFile(fileName) || !persistentFile(fileName)) throw new Error("迁移包包含不支持的文件。")
  if (lower === ".nivo-library.json" && parts.length !== 1) throw new Error("迁移包分类配置位置无效。")
}

function validateEntry(entry: Entry): string {
  const name = safeEntryName(entry.fileName)
  const unixMode = entry.externalFileAttributes >>> 16
  if ((unixMode & 0o170000) === 0o120000) throw new Error("迁移包包含不支持的符号链接。")
  if (entry.uncompressedSize >= suspiciousRatioMinimum &&
      entry.uncompressedSize / Math.max(entry.compressedSize, 1) > suspiciousRatio) {
    throw new Error("迁移包包含异常压缩内容。")
  }
  if (name !== manifestEntryName && !name.startsWith(libraryPrefix)) throw new Error("迁移包目录结构无效。")
  validateLibraryEntry(name)
  return name
}

function validManifest(value: unknown): ArchiveManifest {
  const manifest = value as Partial<ArchiveManifest>
  if (manifest?.format !== packageFormat) throw new Error("这不是 Nivo Assets 素材库迁移包。")
  if (manifest.formatVersion !== 1 && manifest.formatVersion !== formatVersion) throw new Error("迁移包版本过新，请先升级 Nivo Assets。")
  if (typeof manifest.libraryName !== "string" || !manifest.libraryName.trim() ||
      typeof manifest.createdAt !== "string" || Number.isNaN(Date.parse(manifest.createdAt)) ||
      typeof manifest.appVersion !== "string" || !Number.isInteger(manifest.assetCount) || Number(manifest.assetCount) < 0 ||
      !Number.isInteger(manifest.categoryCount) || Number(manifest.categoryCount) < 0 ||
      typeof manifest.totalBytes !== "number" || !Number.isSafeInteger(manifest.totalBytes) || manifest.totalBytes < 0) {
    throw new Error("迁移包清单无效或已损坏。")
  }
  const fileModifiedAt = manifest.fileModifiedAt
  if (fileModifiedAt !== undefined && (typeof fileModifiedAt !== "object" || fileModifiedAt === null || Array.isArray(fileModifiedAt) ||
      Object.entries(fileModifiedAt).some(([name, date]) => {
        try {
          return !name.startsWith(libraryPrefix) || safeEntryName(name) !== name || typeof date !== "string" || Number.isNaN(Date.parse(date))
        } catch {
          return true
        }
      }))) throw new Error("迁移包文件时间信息无效。")
  return {
    format: packageFormat,
    formatVersion: manifest.formatVersion,
    createdAt: manifest.createdAt,
    appVersion: manifest.appVersion,
    libraryName: cleanLibraryName(manifest.libraryName),
    assetCount: Number(manifest.assetCount),
    categoryCount: Number(manifest.categoryCount),
    totalBytes: manifest.totalBytes,
    ...(fileModifiedAt ? { fileModifiedAt } : {})
  }
}

async function inspectInternal(packagePath: string, signal?: AbortSignal): Promise<ArchiveManifest> {
  const zip = await openZip(packagePath)
  try {
    const entries = await listEntries(zip, signal)
    const manifests = entries.filter((entry) => entry.fileName === manifestEntryName)
    if (manifests.length !== 1 || manifests[0].uncompressedSize > maxManifestBytes) throw new Error("迁移包缺少有效清单。")
    const raw = await readZipEntry(zip, manifests[0], maxManifestBytes)
    return validManifest(JSON.parse(raw.toString("utf8")))
  } finally {
    zip.close()
  }
}

export async function inspectLibraryPackage(packagePath: string): Promise<LibraryPackageManifest> {
  const metadata = await stat(packagePath).catch(() => null)
  if (!metadata?.isFile()) throw new Error("迁移包不存在或无法读取。")
  const manifest = await inspectInternal(packagePath)
  return { ...manifest, packagePath }
}

async function uniqueDirectory(parent: string, requestedName: string): Promise<string> {
  const name = cleanLibraryName(requestedName)
  let index = 1
  let candidate = join(parent, name)
  while (await stat(candidate).then(() => true).catch(() => false)) candidate = join(parent, name + " (" + index++ + ")")
  return candidate
}

function openEntryStream(zip: ZipFile, entry: Entry): Promise<NodeJS.ReadableStream> {
  return new Promise((resolvePromise, reject) => {
    zip.openReadStream(entry, (error, stream) => {
      if (error || !stream) reject(error || new Error("无法读取迁移包文件。"))
      else resolvePromise(stream)
    })
  })
}

export async function importLibraryPackage(
  packagePath: string,
  destinationParent: string,
  report: ProgressReporter = () => undefined
): Promise<LibraryImportResult> {
  const controller = startTransfer()
  const { signal } = controller
  const startedAt = Date.now()
  let tempPath = ""
  let processed = 0
  let total = 0
  try {
    reportProgress(report, "import", "validating", 0, 0, startedAt)
    const manifest = await inspectInternal(packagePath, signal)
    const parentMetadata = await stat(destinationParent).catch(() => null)
    if (!parentMetadata?.isDirectory()) throw new Error("目标保存位置不存在或无法访问。")
    const finalPath = await uniqueDirectory(destinationParent, manifest.libraryName)
    tempPath = join(destinationParent, ".nivo-import-" + randomUUID())
    await mkdir(tempPath, { recursive: false })

    const zip = await openZip(packagePath)
    try {
      const entries = await listEntries(zip, signal)
      const fileEntries = entries.filter((entry) => !entry.fileName.endsWith("/") && entry.fileName.startsWith(libraryPrefix))
      total = fileEntries.reduce((sum, entry) => sum + entry.uncompressedSize, 0)
      const expectedMaximum = manifest.totalBytes + Math.max(16 * 1024 * 1024, manifest.assetCount * 1024 * 1024)
      if (total > expectedMaximum) throw new Error("迁移包内容大小与清单不一致。")
      for (const entry of entries) {
        ensureNotAborted(signal)
        const name = validateEntry(entry)
        if (!name.startsWith(libraryPrefix)) continue
        const relativeName = name.slice(libraryPrefix.length)
        if (!relativeName) continue
        const target = resolve(tempPath, ...relativeName.split("/"))
        const distance = relative(tempPath, target)
        if (!distance || distance.startsWith("..") || isAbsolute(distance)) throw new Error("迁移包包含越界路径。")
        if (name.endsWith("/")) {
          await mkdir(target, { recursive: true })
          continue
        }
        await mkdir(dirname(target), { recursive: true })
        const source = await openEntryStream(zip, entry)
        let checksum = 0
        source.on("data", (chunk: Buffer) => {
          checksum = crc32(chunk, checksum)
          processed += chunk.length
          reportProgress(report, "import", "transferring", processed, total, startedAt, relativeName)
        })
        const stop = (): void => (source as NodeJS.ReadableStream & { destroy(error?: Error): void }).destroy(abortError())
        signal.addEventListener("abort", stop, { once: true })
        try {
          await pipeline(source, createWriteStream(target, { flags: "wx" }))
        } finally {
          signal.removeEventListener("abort", stop)
        }
        verifyCrc(entry, checksum)
        const recordedModifiedAt = manifest.fileModifiedAt?.[name]
        const modifiedAt = recordedModifiedAt ? new Date(recordedModifiedAt) : entry.getLastModDate()
        await utimes(target, modifiedAt, modifiedAt).catch(() => undefined)
      }
    } finally {
      zip.close()
    }

    ensureNotAborted(signal)
    reportProgress(report, "import", "finalizing", processed, total, startedAt)
    const restored = await scanLibrary(tempPath, manifest.formatVersion === 1)
    if (restored.assets.length !== manifest.assetCount || restored.categories.length !== manifest.categoryCount) {
      throw new Error("迁移包恢复结果与清单不一致。")
    }
    await rename(tempPath, finalPath)
    tempPath = ""
    reportProgress(report, "import", "completed", total, total, startedAt)
    return { path: finalPath, manifest }
  } catch (reason) {
    if (tempPath) await rm(tempPath, { recursive: true, force: true }).catch(() => undefined)
    const error = signal.aborted ? abortError() : reason instanceof Error ? reason : new Error(String(reason))
    reportProgress(report, "import", signal.aborted ? "cancelled" : "failed", processed, total, startedAt, "", error.message)
    throw error
  } finally {
    finishTransfer(controller)
  }
}

export function defaultLibraryPackageName(root: string, date = new Date()): string {
  return cleanLibraryName(basename(resolve(root))) + "_" + date.toISOString().slice(0, 10) + ".nivo-library"
}
