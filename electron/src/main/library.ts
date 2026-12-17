import { copyFile, lstat, mkdir, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises"
import { createReadStream } from "node:fs"
import { createHash, randomUUID } from "node:crypto"
import {publicPageUrl} from "./pluginPage"
import {pluginSource} from "./aePlugins"
import { basename, dirname, extname, isAbsolute, join, parse, relative, resolve } from "node:path"
import type {
  AssetInfo,
  AePluginInfo,
  AssetKind,
  ColorAssetData,
  ColorCmykData,
  ColorStandardData,
  AssetSourceMetadata,
  CategoryMovePayload,
  ImportDecision,
  ImportFailure,
  ImportPlan,
  ImportPlanItem,
  ImportResult,
  ImportSkipped,
  LibraryState,
  MovePayload,
  PinPayload,
  RenamePayload,
  SaveAssetMetadataPayload,
  SaveColorPayload
} from "../shared/types"

interface BrowserAssetSaveResult {
  state: LibraryState
  asset: AssetInfo
}

export const validAssetExtensions = new Set([
  ".png", ".jpg", ".jpeg", ".webp", ".bmp", ".gif", ".svg", ".ai", ".pdf", ".psd", ".psb",
  ".mp4", ".mov", ".avi", ".webm", ".mp3", ".wav", ".m4a", ".aac", ".nivo-color", ".aex"
])
const videoExtensions = new Set([".mp4", ".mov", ".avi", ".webm"])
const audioExtensions = new Set([".mp3", ".wav", ".m4a", ".aac"])
export const pluginMediaDirectory = ".nivo-plugin-media"
const pluginMediaExtensions = new Set([".png", ".jpg", ".jpeg", ".webp", ".gif", ".mp4", ".mov", ".webm"])
export const isPluginMediaFile = (name: string) => /^[a-f0-9]{64}\.[a-z0-9]+$/.test(name) && pluginMediaExtensions.has(extname(name))
const legacyPluginMediaCategory = "插件宣传素材"
const libraryConfigName = ".nivo-library.json"

interface LibraryConfig { categoryOrder?: string[] }

async function readLibraryConfig(root: string): Promise<LibraryConfig> {
  try {
    const value = JSON.parse(await readFile(join(root, libraryConfigName), "utf8")) as LibraryConfig
    return { categoryOrder: Array.isArray(value.categoryOrder) ? value.categoryOrder.filter((item) => typeof item === "string") : [] }
  } catch {
    return { categoryOrder: [] }
  }
}

async function writeCategoryOrder(root: string, categories: string[]): Promise<void> {
  await writeFile(join(root, libraryConfigName), JSON.stringify({ categoryOrder: categories }, null, 2), "utf8")
}

function validCategoryName(value: string): boolean {
  const name = value.trim()
  return Boolean(name && name !== "全部" && name !== "未分类" && !name.startsWith(".") && !/[\\/:*?"<>|]/.test(name))
}

function kindFor(extension: string): AssetKind {
  if (extension === ".aex") return "ae-plugin"
  if (extension === ".nivo-color") return "color"
  if (extension === ".svg" || extension === ".ai") return "vector"
  if (extension === ".pdf") return "pdf"
  if (extension === ".psd" || extension === ".psb") return "psd"
  if (videoExtensions.has(extension)) return "video"
  if (audioExtensions.has(extension)) return "audio"
  if (validAssetExtensions.has(extension)) return "image"
  return "other"
}

function pinnedFile(directory: string): string {
  return join(directory, ".flowspace_pinned.json")
}

function metadataFile(path: string): string {
  return `${path}.nivo.json`
}

interface AssetSidecarMetadata {
  plugin?:AePluginInfo
  source?: AssetSourceMetadata
  rating: number
  tags: string[]
}

function cleanPluginInfo(value:Partial<AePluginInfo>):AePluginInfo{
  const trim=(v:unknown,max:number)=>typeof v==="string"?v.trim().slice(0,max):""
  const link=(v:unknown)=>{const s=trim(v,2048);return s?publicPageUrl(s).href:""}
  const media: AePluginInfo["media"] = {}
  for (const kind of ["image", "video"] as const) {
    const name = value.media?.[kind]
    if (typeof name === "string" && isPluginMediaFile(name) && kindFor(extname(name)) === kind) media[kind] = name
  }
  return {title:trim(value.title,160),description:trim(value.description,2000),productUrl:link(value.productUrl),downloadUrl:link(value.downloadUrl),image:link(value.image),video:link(value.video),
    ...(Object.keys(media).length ? {media} : {}),
    attachments:Array.isArray(value.attachments)?[...new Set(value.attachments.filter(item=>typeof item==="string"&&item.length<=1024&&!isAbsolute(item)&&!item.split(/[\\/]/).includes("..")))].slice(0,24):[]}
}

export async function storePluginMedia(root: string, file: string): Promise<{kind: "image" | "video"; name: string}> {
  const extension = extname(file).toLowerCase()
  if (!pluginMediaExtensions.has(extension) || !(await lstat(file)).isFile()) throw new Error("不支持此宣传素材格式。")
  const kind = videoExtensions.has(extension) ? "video" : "image"
  const directory = join(root, pluginMediaDirectory)
  await mkdir(directory, { recursive: true })
  if (!(await lstat(directory)).isDirectory()) throw new Error("插件附件目录不可用。")
  const name = await sha256File(file) + (extension === ".jpeg" ? ".jpg" : extension)
  const target = join(directory, name)
  const existing = await lstat(target).catch(() => null)
  if (existing && !existing.isFile()) throw new Error("插件附件路径不可用。")
  if (!existing) {
    const staged = join(directory, randomUUID() + ".tmp")
    try {
      await copyFile(file, staged)
      if (await sha256File(staged) !== name.slice(0,64)) throw new Error("宣传文件已变化，请重试。")
      await rename(staged, target)
    } finally { await rm(staged, { force: true }) }
  }
  return {kind, name}
}

export async function savePluginInfo(root:string,path:string,value:AePluginInfo):Promise<LibraryState>{
  const source=await pluginSource(root,path),sidecar=metadataFile(source)
  const existing=await readFile(sidecar,"utf8").then(raw=>JSON.parse(raw)).catch(()=>({}))
  const info=cleanPluginInfo({...value,media:{...existing.plugin?.media,...value.media}})
  const stage=sidecar+"."+randomUUID()+".tmp"
  try{
    await writeFile(stage,JSON.stringify({...existing,plugin:info},null,2),{encoding:"utf8",flag:"wx"})
    await rename(stage,sidecar)
  }finally{await rm(stage,{force:true})}
  return scanLibrary(root)
}

function normalizeAssetTags(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  const seen = new Set<string>()
  return value.flatMap((item) => {
    const tag = typeof item === "string" ? item.trim().replace(/\s+/g, " ").slice(0, 40) : ""
    const key = tag.toLocaleLowerCase()
    if (!tag || seen.has(key)) return []
    seen.add(key)
    return [tag]
  }).slice(0, 32)
}

async function readAssetMetadata(path: string): Promise<AssetSidecarMetadata> {
  try {
    const value = JSON.parse(await readFile(metadataFile(path), "utf8")) as Partial<AssetSourceMetadata> & { rating?: unknown; tags?: unknown; plugin?:AePluginInfo }
    const source = value && typeof value.pageUrl === "string" && typeof value.imageUrl === "string" &&
      typeof value.pageTitle === "string" && typeof value.collectedAt === "string" ? {
        pageUrl: value.pageUrl,
        imageUrl: value.imageUrl,
        pageTitle: value.pageTitle,
        collectedAt: value.collectedAt
      } : undefined
    return {
      source,
      plugin: value.plugin ? cleanPluginInfo(value.plugin) : undefined,
      rating: Math.max(0, Math.min(5, Math.round(Number(value.rating) || 0))),
      tags: normalizeAssetTags(value.tags)
    }
  } catch {
    return { rating: 0, tags: [] }
  }
}

function normalizeCmyk(value: unknown): ColorCmykData | undefined {
  if (!value || typeof value !== "object") return undefined
  const source = value as Partial<ColorCmykData>
  const channels = [source.c, source.m, source.y, source.k].map(Number)
  if (channels.some((channel) => !Number.isFinite(channel) || channel < 0 || channel > 100)) return undefined
  return { c: channels[0], m: channels[1], y: channels[2], k: channels[3], profile: String(source.profile || "").trim().slice(0, 100) }
}

function normalizeStandards(value: unknown): ColorStandardData[] {
  if (!Array.isArray(value)) return []
  return value.slice(0, 24).flatMap((item) => {
    if (!item || typeof item !== "object") return []
    const source = item as Partial<ColorStandardData>
    const code = String(source.code || "").trim().slice(0, 100)
    if (!code) return []
    const system = ["Pantone", "RAL", "其他"].includes(String(source.system)) ? source.system as ColorStandardData["system"] : "其他"
    return [{ system, code, variant: String(source.variant || "").trim().slice(0, 100), note: String(source.note || "").trim().slice(0, 200) }]
  })
}

async function readColorAsset(path: string): Promise<ColorAssetData | undefined> {
  try {
    const data = JSON.parse(await readFile(path, "utf8")) as { value?: unknown; note?: unknown; cmyk?: unknown; standards?: unknown }
    const value = normalizeColor(String(data.value ?? ""))
    return {
      value,
      note: typeof data.note === "string" ? data.note.slice(0, 500) : "",
      cmyk: normalizeCmyk(data.cmyk),
      standards: normalizeStandards(data.standards)
    }
  } catch {
    return undefined
  }
}

function normalizeColor(value: string): string {
  const compact = value.trim().replace(/^#/, "")
  const expanded = /^[0-9a-f]{3}$/i.test(compact) ? compact.split("").map((part) => part + part).join("") : compact
  if (!/^[0-9a-f]{6}$/i.test(expanded)) throw new Error("请输入有效的 3 位或 6 位十六进制色号。")
  return "#" + expanded.toUpperCase()
}

function safeColorName(value: string, color: string): string {
  const cleaned = value.replace(/[<>:"/\\|?*\u0000-\u001f]/g, " ").replace(/[. ]+$/g, "").replace(/\s+/g, " ").trim().slice(0, 80)
  return cleaned || color.slice(1)
}

async function readPinned(directory: string): Promise<Set<string>> {
  try {
    const raw = JSON.parse(await readFile(pinnedFile(directory), "utf8")) as { pinned?: string[] }
    return new Set(Array.isArray(raw.pinned) ? raw.pinned : [])
  } catch {
    return new Set()
  }
}

async function writePinned(directory: string, names: Set<string>): Promise<void> {
  await writeFile(pinnedFile(directory), JSON.stringify({ pinned: [...names] }, null, 2), "utf8")
}

function assertInside(root: string, candidate: string): void {
  const base = resolve(root)
  const target = resolve(candidate)
  const distance = relative(base, target)
  if (distance && (distance.startsWith("..") || isAbsolute(distance))) throw new Error("目标路径不在素材库内。")
}

function normalizeCategoryPath(value: string): string {
  const normalized = value.trim().replace(/\\/g, "/").replace(/\/+$/g, "")
  const segments = normalized.split("/")
  if (!segments.length || segments.some((segment) => !validCategoryName(segment))) throw new Error("分类路径无效。")
  return segments.join("/")
}

function validCategoryPath(value: string): boolean {
  if (value === "未分类") return true
  try { normalizeCategoryPath(value); return true } catch { return false }
}

export function categoryDirectory(root: string, category: string): string {
  if (category === "未分类") return resolve(root)
  const normalized = normalizeCategoryPath(category)
  const target = join(root, ...normalized.split("/"))
  assertInside(root, target)
  return target
}

async function uniquePath(target: string): Promise<string> {
  const parts = parse(target)
  let index = 1
  let candidate = target
  while (true) {
    try {
      await stat(candidate)
      candidate = join(parts.dir, `${parts.name} (${index++})${parts.ext}`)
    } catch {
      return candidate
    }
  }
}

const retryableFilesystemCodes = new Set(["EPERM", "EBUSY", "ENOTEMPTY"])

function wait(milliseconds: number): Promise<void> {
  return new Promise((resolvePromise) => setTimeout(resolvePromise, milliseconds))
}

export async function retryFilesystemMutation<T>(operation: () => Promise<T>): Promise<T> {
  const delays = [0, 80, 180, 360, 700]
  let lastError: unknown
  for (const delay of delays) {
    if (delay) await wait(delay)
    try {
      return await operation()
    } catch (error) {
      lastError = error
      const code = error && typeof error === "object" && "code" in error ? String((error as { code?: unknown }).code) : ""
      if (!retryableFilesystemCodes.has(code)) throw error
    }
  }
  const detail = lastError instanceof Error ? lastError.message : String(lastError)
  throw new Error(`分类中的文件正在被其他程序或预览占用，请关闭相关文件后重试。${detail ? `\n${detail}` : ""}`)
}

interface FingerprintEntry { size: number; modifiedAt: number; sha256: string }
interface FingerprintIndex { version: 1; files: Record<string, FingerprintEntry> }
const fingerprintIndexName = ".nivo/fingerprints.json"

function fingerprintKey(root: string, path: string): string {
  return relative(resolve(root), resolve(path)).split("\\").join("/")
}

async function readFingerprintIndex(root: string): Promise<FingerprintIndex> {
  try {
    const parsed = JSON.parse(await readFile(join(root, fingerprintIndexName), "utf8")) as Partial<FingerprintIndex>
    return { version: 1, files: parsed.files && typeof parsed.files === "object" ? parsed.files : {} }
  } catch {
    return { version: 1, files: {} }
  }
}

async function writeFingerprintIndex(root: string, index: FingerprintIndex): Promise<void> {
  const target = join(root, fingerprintIndexName)
  await mkdir(dirname(target), { recursive: true })
  await writeFile(target, JSON.stringify(index), "utf8")
}

async function sha256File(path: string): Promise<string> {
  const hash = createHash("sha256")
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer)
  return hash.digest("hex")
}

async function fingerprintFor(root: string, path: string, index: FingerprintIndex): Promise<string> {
  const metadata = await stat(path)
  const key = fingerprintKey(root, path)
  const cached = index.files[key]
  if (cached && cached.size === metadata.size && cached.modifiedAt === metadata.mtimeMs && cached.sha256) return cached.sha256
  const sha256 = await sha256File(path)
  index.files[key] = { size: metadata.size, modifiedAt: metadata.mtimeMs, sha256 }
  return sha256
}

function removeFingerprint(root: string, path: string, index: FingerprintIndex): void {
  delete index.files[fingerprintKey(root, path)]
}

export type LibraryCacheKind = "thumbnail" | "palette" | "waveform" | "video-poster"

const cacheDirectories: Record<LibraryCacheKind, string> = { thumbnail: "thumbnails", palette: "palettes", waveform: "waveforms", "video-poster": "video-posters-v1" }

const cacheDirectoryName = ".nivo"

export function cachePathForAsset(root: string, path: string, kind: LibraryCacheKind): string {
  assertInside(root, path)
  const assetKey = relative(resolve(root), resolve(path)).split("\\").join("/")
  const digest = createHash("sha256").update(assetKey).digest("hex").slice(0, 24)
  return join(root, cacheDirectoryName, "cache", cacheDirectories[kind], digest + ".png")
}

function legacyCacheCandidates(path: string): Array<{ path: string; kind: LibraryCacheKind }> {
  const parsed = parse(path)
  return [
    { path: `${path}.electron.thumb.png`, kind: "thumbnail" },
    { path: `${path}.electron.palette.thumb.png`, kind: "palette" },
    { path: join(parsed.dir, `${parsed.name}.thumb.png`), kind: "thumbnail" },
    { path: join(parsed.dir, `${parsed.name}.wave.png`), kind: "waveform" }
  ]
}

async function existingAssetCaches(root: string, path: string): Promise<string[]> {
  const candidates = [
    ...legacyCacheCandidates(path).map((entry) => entry.path),
    cachePathForAsset(root, path, "thumbnail"),
    cachePathForAsset(root, path, "video-poster"),
    cachePathForAsset(root, path, "palette"),
    cachePathForAsset(root, path, "waveform")
  ]
  const found: string[] = []
  for (const candidate of new Set(candidates)) {
    try {
      await stat(candidate)
      found.push(candidate)
    } catch {
      // Cache is optional and can always be regenerated.
    }
  }
  return found
}

async function migrateLegacyCaches(root: string, path: string): Promise<void> {
  for (const legacy of legacyCacheCandidates(path)) {
    try {
      await stat(legacy.path)
    } catch {
      continue
    }
    const target = cachePathForAsset(root, path, legacy.kind)
    await mkdir(dirname(target), { recursive: true })
    try {
      await stat(target)
      await rm(legacy.path, { force: true })
    } catch {
      await rename(legacy.path, target)
    }
  }
}

async function removeAssetCaches(
  root: string,
  path: string,
  removeItem: (path: string) => Promise<void> = (target) => rm(target, { force: true })
): Promise<void> {
  for (const cache of await existingAssetCaches(root, path)) await removeItem(cache)
}

async function migrateAssetCaches(root: string, sourcePath: string, targetPath: string): Promise<void> {
  for (const kind of ["thumbnail", "video-poster", "palette", "waveform"] as const) {
    const source = cachePathForAsset(root, sourcePath, kind)
    const target = cachePathForAsset(root, targetPath, kind)
    if (source === target || !await stat(source).catch(() => null)) continue
    try {
      await mkdir(dirname(target), { recursive: true })
      await rm(target, { force: true })
      await retryFilesystemMutation(() => rename(source, target))
    } catch {
      // Generated caches are optional. If one cache cannot be moved, only the
      // affected asset will regenerate it; unrelated library caches stay valid.
      await rm(target, { force: true }).catch(() => undefined)
    }
  }
}

async function migrateCategoryCaches(
  root: string,
  assets: AssetInfo[],
  sourceCategory: string,
  targetCategory: string
): Promise<void> {
  await Promise.all(assets
    .filter((asset) => asset.category === sourceCategory || asset.category.startsWith(sourceCategory + "/"))
    .map((asset) => {
      const nextCategory = targetCategory + asset.category.slice(sourceCategory.length)
      return migrateAssetCaches(root, asset.path, join(categoryDirectory(root, nextCategory), asset.name))
    }))
}

export async function clearLibraryCache(root: string): Promise<void> {
  if (!root) return
  const cacheRoot = join(root, cacheDirectoryName, "cache")
  assertInside(root, cacheRoot)
  await rm(cacheRoot, { recursive: true, force: true })
}

async function sidecars(path: string): Promise<string[]> {
  const candidate = metadataFile(path)
  try {
    await stat(candidate)
    return [candidate]
  } catch {
    return []
  }
}

function sidecarTarget(source: string, target: string, sidecar: string): string {
  if (sidecar === metadataFile(source)) return metadataFile(target)
  return join(dirname(target), basename(sidecar).replace(parse(source).name, parse(target).name))
}

export async function scanLibrary(root: string, legacyCounts = false): Promise<LibraryState> {
  if (!root) return { root: "", categories: [], assets: [] }
  const configuredOrder = (await readLibraryConfig(root)).categoryOrder || []
  const order = new Map(configuredOrder.map((name, index) => [name, index]))
  const categories: string[] = []
  const directories: Array<{ path: string; category: string }> = [{ path: root, category: "未分类" }]

  const discover = async (directory: string, parent = ""): Promise<void> => {
    const entries = await readdir(directory, { withFileTypes: true })
    const children = entries
      .filter((entry) => entry.isDirectory() && !entry.name.startsWith("."))
      .map((entry) => ({ name: entry.name, category: parent ? parent + "/" + entry.name : entry.name }))
      .sort((a, b) => {
        const aOrder = order.get(a.category)
        const bOrder = order.get(b.category)
        if (aOrder !== undefined || bOrder !== undefined) return (aOrder ?? Number.MAX_SAFE_INTEGER) - (bOrder ?? Number.MAX_SAFE_INTEGER)
        return a.name.localeCompare(b.name, "zh-Hans-CN")
      })
    for (const child of children) {
      const path = join(directory, child.name)
      categories.push(child.category)
      directories.push({ path, category: child.category })
      await discover(path, child.category)
    }
  }

  await discover(root)
  const assets = (await Promise.all(directories.map(async (directory) => {
    const [pinned, children] = await Promise.all([
      readPinned(directory.path),
      readdir(directory.path, { withFileTypes: true })
    ])
    const fileNames = new Set(children.filter((entry) => entry.isFile()).map((entry) => entry.name))
    const candidates = children.filter((entry) => {
      if (!entry.isFile() || entry.name.endsWith(".thumb.png") || entry.name.endsWith(".wave.png")) return false
      return validAssetExtensions.has(extname(entry.name).toLowerCase())
    })
    return Promise.all(candidates.map(async (entry): Promise<AssetInfo> => {
      const extension = extname(entry.name).toLowerCase()
      const path = join(directory.path, entry.name)
      // Only inspect legacy cache paths when an old adjacent cache is actually present.
      // This avoids several failed filesystem calls per asset in large libraries.
      if (legacyCacheCandidates(path).some((candidate) => fileNames.has(basename(candidate.path)))) {
        await migrateLegacyCaches(root, path)
      }
      const kind = kindFor(extension)
      const [metadata, assetMetadata, color] = await Promise.all([
        stat(path),
        fileNames.has(basename(metadataFile(path))) ? readAssetMetadata(path) : Promise.resolve({ rating: 0, tags: [] } as AssetSidecarMetadata),
        kind === "color" ? readColorAsset(path) : Promise.resolve(undefined)
      ])
      return {
        path,
        name: entry.name,
        stem: parse(entry.name).name,
        extension,
        category: directory.category,
        kind,
        size: metadata.size,
        modifiedAt: metadata.mtimeMs,
        pinned: pinned.has(entry.name),
        rating: assetMetadata.rating,
        tags: assetMetadata.tags,
        previewUrl: kind === "psd" || kind === "ae-plugin" ? "" : "nivo-asset://local/" + encodeURIComponent(path),
        source: assetMetadata.source,
        plugin: kind === "ae-plugin" ? assetMetadata.plugin : undefined,
        color
      }
    }))
  }))).flat()
  assets.sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.modifiedAt - a.modifiedAt)
  if (legacyCounts) return { root, categories, assets }

  const relativeKey = (value: string) => value.replace(/\\/g, "/").toLowerCase()
  const legacy = new Map(assets.filter(row => row.category === legacyPluginMediaCategory && (row.kind === "image" || row.kind === "video"))
    .map(row => [relativeKey(relative(root, row.path)), row]))
  const hidden = new Set<string>()
  const privateDirectory = join(root, pluginMediaDirectory)
  const privateDirectoryOk = (await lstat(privateDirectory).catch(() => null))?.isDirectory()
  await Promise.all(assets.filter(asset => asset.plugin).map(async asset => {
    const slots: Partial<Record<"image" | "video", AssetInfo>> = {}
    for (const attachment of asset.plugin!.attachments) {
      const row = legacy.get(relativeKey(attachment))
      if (row && (row.kind === "image" || row.kind === "video")) {
        hidden.add(row.path)
        slots[row.kind] = row
      }
    }
    if (privateDirectoryOk) for (const kind of ["image", "video"] as const) {
      const entry = asset.plugin!.media?.[kind]
      if (!entry) continue
      const path = join(privateDirectory, entry), metadata = await lstat(path).catch(() => null)
      if (!metadata?.isFile()) continue
      const name = kind === "video" ? "宣传视频" : "宣传海报"
      slots[kind] = {path, name, kind, stem:name, extension:extname(entry), category:"", size:metadata.size,
        modifiedAt:metadata.mtimeMs, pinned:false, rating:0, tags:[], previewUrl:"nivo-asset://local/"+encodeURIComponent(path)}
    }
    asset.pluginMedia = Object.values(slots)
  }))
  const visible = assets.filter(asset => !hidden.has(asset.path))
  const hideLegacyCategory = hidden.size > 0 && !visible.some(asset => asset.category === legacyPluginMediaCategory)
    && !categories.some(category => category.startsWith(legacyPluginMediaCategory + "/"))
  return {root, categories:hideLegacyCategory ? categories.filter(category => category !== legacyPluginMediaCategory) : categories, assets:visible}
}


const browserImageTypes = new Map<string, string>([
  ["image/png", ".png"],
  ["image/jpeg", ".jpg"],
  ["image/webp", ".webp"],
  ["image/gif", ".gif"],
  ["image/bmp", ".bmp"],
  ["image/svg+xml", ".svg"]
])

function detectedImageExtension(data: Uint8Array, mimeType: string): string {
  const type = mimeType.split(";", 1)[0].trim().toLowerCase()
  const expected = browserImageTypes.get(type)
  if (!expected) throw new Error("不支持的图片格式。")
  const ascii = (start: number, end: number) => Buffer.from(data.subarray(start, end)).toString("ascii")
  const valid = expected === ".png" ? data.length >= 8 && Buffer.from(data.subarray(0, 8)).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
    : expected === ".jpg" ? data.length >= 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff
    : expected === ".webp" ? data.length >= 12 && ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP"
    : expected === ".gif" ? data.length >= 6 && ["GIF87a", "GIF89a"].includes(ascii(0, 6))
    : expected === ".bmp" ? data.length >= 2 && ascii(0, 2) === "BM"
    : /<svg(?:\s|>)/i.test(Buffer.from(data.subarray(0, Math.min(data.length, 4096))).toString("utf8"))
  if (!valid) throw new Error("图片内容与声明格式不一致。")
  return expected
}

function safeBrowserFilename(requested: string, extension: string): string {
  const originalStem = parse(requested || "browser-image").name
  const cleaned = originalStem
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, " ")
    .replace(/[. ]+$/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120)
  const reserved = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(cleaned)
  return `${!cleaned || reserved ? "browser-image" : cleaned}${extension}`
}

function validBrowserCategory(category: string): boolean {
  return validCategoryPath(category)
}

export async function saveBrowserAsset(
  root: string,
  category: string,
  filename: string,
  mimeType: string,
  data: Uint8Array,
  source: AssetSourceMetadata
): Promise<BrowserAssetSaveResult> {
  if (!root) throw new Error("请先在 Nivo Assets 中选择素材库。")
  if (!validBrowserCategory(category)) throw new Error("目标分类无效。")
  if (data.byteLength === 0 || data.byteLength > 64 * 1024 * 1024) throw new Error("图片大小必须在 64 MB 以内。")
  const extension = detectedImageExtension(data, mimeType)
  const targetDirectory = categoryDirectory(root, category)
  assertInside(root, targetDirectory)
  if (category !== "未分类") {
    const targetMetadata = await stat(targetDirectory).catch(() => null)
    if (!targetMetadata?.isDirectory()) throw new Error("目标分类不存在，请在扩展中重新选择。")
  }
  await mkdir(targetDirectory, { recursive: true })
  const target = await uniquePath(join(targetDirectory, safeBrowserFilename(filename, extension)))
  await writeFile(target, data)
  try {
    await writeFile(metadataFile(target), JSON.stringify(source, null, 2), "utf8")
  } catch (error) {
    await rm(target, { force: true })
    throw error
  }
  const state = await scanLibrary(root)
  const asset = state.assets.find((item) => item.path.toLowerCase() === target.toLowerCase())
  if (!asset) throw new Error("图片已保存，但素材库刷新失败。")
  return { state, asset }
}

export async function saveColorAsset(root: string, payload: SaveColorPayload): Promise<LibraryState> {
  if (!root) throw new Error("请先选择素材库。")
  const color = normalizeColor(payload.value)
  const category = payload.category === "未分类" ? "未分类" : payload.category.trim()
  if (!validBrowserCategory(category)) throw new Error("目标分类无效。")
  const targetDirectory = categoryDirectory(root, category)
  assertInside(root, targetDirectory)
  const targetMetadata = await stat(targetDirectory).catch(() => null)
  if (!targetMetadata?.isDirectory()) throw new Error("目标分类不存在。")
  const name = safeColorName(payload.name, color)
  const cmyk = payload.cmyk === undefined ? undefined : normalizeCmyk(payload.cmyk)
  if (payload.cmyk !== undefined && !cmyk) throw new Error("CMYK 数值必须在 0–100 之间。")
  const standards = normalizeStandards(payload.standards)
  const document = JSON.stringify({
    format: "nivo-color",
    formatVersion: 2,
    value: color,
    note: String(payload.note || "").trim().slice(0, 500),
    cmyk,
    standards,
    updatedAt: new Date().toISOString()
  }, null, 2) + "\n"

  if (payload.path) {
    assertInside(root, payload.path)
    if (extname(payload.path).toLowerCase() !== ".nivo-color") throw new Error("只能编辑颜色素材。")
    if (dirname(payload.path).toLowerCase() !== targetDirectory.toLowerCase()) throw new Error("请使用“移动到分类”调整颜色分类。")
    let target = payload.path
    if (parse(payload.path).name !== name) {
      const renamed = await renameAsset(root, { path: payload.path, newName: name })
      target = renamed.assets.find((asset) => asset.kind === "color" && asset.category === category && asset.stem === name)?.path || join(targetDirectory, name + ".nivo-color")
    }
    await writeFile(target, document, "utf8")
    return scanLibrary(root)
  }

  const target = await uniquePath(join(targetDirectory, name + ".nivo-color"))
  await writeFile(target, document, "utf8")
  return scanLibrary(root)
}

export async function importAssets(root: string, category: string, paths: string[]): Promise<LibraryState> {
  const result = await importAssetsDetailed(root, category, paths)
  return result.state
}

export async function prepareImport(root: string, category: string, paths: string[]): Promise<ImportPlan> {
  const targetDirectory = categoryDirectory(root, category)
  assertInside(root, targetDirectory)
  await mkdir(targetDirectory, { recursive: true })
  const library = await scanLibrary(root)
  const fingerprintIndex = await readFingerprintIndex(root)
  const assetsBySize = new Map<number, AssetInfo[]>()
  for (const asset of library.assets) assetsBySize.set(asset.size, [...(assetsBySize.get(asset.size) || []), asset])
  const incomingByHash = new Map<string, string[]>()
  const items: ImportPlanItem[] = []
  const skipped: ImportSkipped[] = []
  const failures: ImportFailure[] = []

  for (const source of paths) {
    try {
      const sourcePath = resolve(source)
      const extension = extname(sourcePath).toLowerCase()
      if (!validAssetExtensions.has(extension)) {
        skipped.push({ path: source, reason: "不支持的素材格式。" })
        continue
      }
      const sourceMetadata = await stat(sourcePath)
      if (!sourceMetadata.isFile()) {
        skipped.push({ path: source, reason: "来源不是文件。" })
        continue
      }
      const requestedTarget = join(targetDirectory, basename(sourcePath))
      assertInside(root, requestedTarget)
      if (resolve(requestedTarget).toLowerCase() === sourcePath.toLowerCase()) {
        skipped.push({ path: source, reason: "来源文件已在目标分类中。" })
        continue
      }
      const sha256 = await sha256File(sourcePath)
      const duplicatePaths: string[] = []
      for (const candidate of assetsBySize.get(sourceMetadata.size) || []) {
        if (await fingerprintFor(root, candidate.path, fingerprintIndex) === sha256) duplicatePaths.push(candidate.path)
      }
      const sameNameMetadata = await stat(requestedTarget).catch(() => null)
      const sameNamePath = sameNameMetadata?.isFile() ? requestedTarget : ""
      const incomingPaths = incomingByHash.get(sha256) || []
      const kinds: Array<"duplicate" | "name"> = []
      if (duplicatePaths.length || incomingPaths.length) kinds.push("duplicate")
      if (sameNamePath && !duplicatePaths.some((path) => path.toLowerCase() === sameNamePath.toLowerCase())) kinds.push("name")
      const existingPaths = [...new Set([...duplicatePaths, ...(sameNamePath ? [sameNamePath] : [])])]
      items.push({
        sourcePath,
        sourceName: basename(sourcePath),
        size: sourceMetadata.size,
        modifiedAt: sourceMetadata.mtimeMs,
        sha256,
        requestedTarget,
        conflict: kinds.length ? { kinds, existingPaths, incomingPaths } : undefined
      })
      incomingByHash.set(sha256, [...incomingPaths, sourcePath])
    } catch (error) {
      failures.push({ path: source, reason: error instanceof Error ? error.message : String(error) })
    }
  }
  await writeFingerprintIndex(root, fingerprintIndex)
  return { root: resolve(root), category, items, skipped, failures }
}

async function copyOptionalSidecar(source: string, target: string): Promise<void> {
  const sourceSidecar = metadataFile(source)
  try {
    await stat(sourceSidecar)
    await copyFile(sourceSidecar, metadataFile(target))
  } catch {
    // Source metadata is optional.
  }
}

export async function commitImport(root: string, plan: ImportPlan, decisions: ImportDecision[]): Promise<ImportResult> {
  if (resolve(plan.root).toLowerCase() !== resolve(root).toLowerCase()) throw new Error("导入计划与当前素材库不一致，请重新导入。")
  const targetDirectory = categoryDirectory(root, plan.category)
  await mkdir(targetDirectory, { recursive: true })
  const decisionBySource = new Map(decisions.map((decision) => [resolve(decision.sourcePath).toLowerCase(), decision.action]))
  const importedPaths: string[] = []
  const skipped = [...plan.skipped]
  const failures = [...plan.failures]
  const fingerprintIndex = await readFingerprintIndex(root)
  const stateBefore = await scanLibrary(root)
  const pinnedBefore = new Set(stateBefore.assets.filter((asset) => asset.pinned).map((asset) => asset.path.toLowerCase()))

  for (const item of plan.items) {
    const action = item.conflict ? decisionBySource.get(resolve(item.sourcePath).toLowerCase()) || "skip" : "coexist"
    if (action === "skip") {
      skipped.push({ path: item.sourcePath, reason: "用户选择跳过重复素材。" })
      continue
    }
    const stagingDirectory = join(root, cacheDirectoryName, "staging", `${Date.now()}-${process.pid}-${Math.random().toString(16).slice(2)}`)
    const stagedSource = join(stagingDirectory, basename(item.sourcePath))
    const backups: Array<{ original: string; backup: string }> = []
    let finalTarget = item.requestedTarget
    let installedFinal = false
    try {
      const current = await stat(item.sourcePath)
      if (current.size !== item.size || current.mtimeMs !== item.modifiedAt || await sha256File(item.sourcePath) !== item.sha256) {
        throw new Error("来源文件在确认期间发生变化，请重新导入。")
      }
      await mkdir(stagingDirectory, { recursive: true })
      await copyFile(item.sourcePath, stagedSource)
      if (await sha256File(stagedSource) !== item.sha256) throw new Error("暂存文件校验失败。")
      await copyOptionalSidecar(item.sourcePath, stagedSource)

      if (action === "overwrite") {
        const liveState = await scanLibrary(root)
        const liveDuplicates: string[] = []
        for (const candidate of liveState.assets.filter((asset) => asset.size === item.size)) {
          if (await fingerprintFor(root, candidate.path, fingerprintIndex) === item.sha256) liveDuplicates.push(candidate.path)
        }
        const existingPaths = [...new Set([...(item.conflict?.existingPaths || []), ...liveDuplicates])]
          .filter((path) => resolve(path).toLowerCase() !== resolve(stagedSource).toLowerCase())
        for (const existing of existingPaths) {
          assertInside(root, existing)
          const metadata = await stat(existing).catch(() => null)
          if (!metadata?.isFile()) continue
          await removeAssetCaches(root, existing)
          const backup = join(stagingDirectory, `backup-${backups.length}-${basename(existing)}`)
          await retryFilesystemMutation(() => rename(existing, backup))
          backups.push({ original: existing, backup })
          const existingSidecar = metadataFile(existing)
          const sidecarMetadata = await stat(existingSidecar).catch(() => null)
          if (sidecarMetadata?.isFile()) {
            const sidecarBackup = backup + ".nivo.json"
            await retryFilesystemMutation(() => rename(existingSidecar, sidecarBackup))
            backups.push({ original: existingSidecar, backup: sidecarBackup })
          }
          removeFingerprint(root, existing, fingerprintIndex)
        }
      } else {
        finalTarget = await uniquePath(finalTarget)
      }

      await mkdir(dirname(finalTarget), { recursive: true })
      await retryFilesystemMutation(() => rename(stagedSource, finalTarget))
      installedFinal = true
      const stagedSidecar = metadataFile(stagedSource)
      if (await stat(stagedSidecar).catch(() => null)) await retryFilesystemMutation(() => rename(stagedSidecar, metadataFile(finalTarget)))
      const finalMetadata = await stat(finalTarget)
      fingerprintIndex.files[fingerprintKey(root, finalTarget)] = { size: finalMetadata.size, modifiedAt: finalMetadata.mtimeMs, sha256: item.sha256 }

      const shouldRemainPinned = backups.some(({ original }) => pinnedBefore.has(original.toLowerCase()))
      for (const { original } of backups) {
        if (original.endsWith(".nivo.json")) continue
        const pins = await readPinned(dirname(original))
        if (pins.delete(basename(original))) await writePinned(dirname(original), pins)
      }
      if (shouldRemainPinned) {
        const pins = await readPinned(dirname(finalTarget))
        pins.add(basename(finalTarget))
        await writePinned(dirname(finalTarget), pins)
      }
      importedPaths.push(finalTarget)
      await rm(stagingDirectory, { recursive: true, force: true })
    } catch (error) {
      if (installedFinal) {
        await rm(finalTarget, { force: true }).catch(() => undefined)
        await rm(metadataFile(finalTarget), { force: true }).catch(() => undefined)
      }
      for (const entry of [...backups].reverse()) {
        if (await stat(entry.backup).catch(() => null)) {
          await mkdir(dirname(entry.original), { recursive: true })
          await retryFilesystemMutation(() => rename(entry.backup, entry.original)).catch(() => undefined)
        }
      }
      await rm(stagingDirectory, { recursive: true, force: true }).catch(() => undefined)
      failures.push({ path: item.sourcePath, reason: error instanceof Error ? error.message : String(error) })
    }
  }
  await writeFingerprintIndex(root, fingerprintIndex)
  const state = await scanLibrary(root)
  const imported = importedPaths
    .map((path) => state.assets.find((asset) => asset.path.toLowerCase() === path.toLowerCase()))
    .filter((asset): asset is AssetInfo => Boolean(asset))
  return { state, imported, skipped, failures }
}

export async function importAssetsDetailed(root: string, category: string, paths: string[]): Promise<ImportResult> {
  const plan = await prepareImport(root, category, paths)
  const decisions = plan.items.filter((item) => item.conflict).map((item) => ({ sourcePath: item.sourcePath, action: "coexist" as const }))
  return commitImport(root, plan, decisions)
}

export async function moveAssets(root: string, payload: MovePayload): Promise<LibraryState> {
  const targetDirectory = categoryDirectory(root, payload.category)
  assertInside(root, targetDirectory)
  await mkdir(targetDirectory, { recursive: true })
  const fingerprintIndex = await readFingerprintIndex(root)
  for (const source of payload.paths) {
    assertInside(root, source)
    if (dirname(source).toLowerCase() === targetDirectory.toLowerCase()) continue
    const sourcePinned = await readPinned(dirname(source))
    const targetPinned = await readPinned(targetDirectory)
    const wasPinned = sourcePinned.delete(basename(source))
    const target = await uniquePath(join(targetDirectory, basename(source)))
    await removeAssetCaches(root, source)
    await removeAssetCaches(root, target)
    const previousFingerprint = fingerprintIndex.files[fingerprintKey(root, source)]
    await retryFilesystemMutation(() => rename(source, target))
    for (const cache of await sidecars(source)) {
      const cacheTarget = sidecarTarget(source, target, cache)
      await rename(cache, cacheTarget)
    }
    if (wasPinned) targetPinned.add(basename(target))
    await writePinned(dirname(source), sourcePinned)
    await writePinned(targetDirectory, targetPinned)
    removeFingerprint(root, source, fingerprintIndex)
    if (previousFingerprint) fingerprintIndex.files[fingerprintKey(root, target)] = previousFingerprint
  }
  await writeFingerprintIndex(root, fingerprintIndex)
  return scanLibrary(root)
}

export async function renameAsset(root: string, payload: RenamePayload): Promise<LibraryState> {
  assertInside(root, payload.path)
  const oldName = basename(payload.path)
  const extension = extname(oldName)
  const requested = payload.newName.trim()
  if (!requested || requested.includes("\\") || requested.includes("/")) throw new Error("素材名称无效。")
  const nextName = requested.toLowerCase().endsWith(extension.toLowerCase()) ? requested : `${requested}${extension}`
  const nextPath = join(dirname(payload.path), nextName)
  assertInside(root, nextPath)
  try {
    await stat(nextPath)
    throw new Error("同名素材已存在。")
  } catch (error) {
    if (error instanceof Error && error.message === "同名素材已存在。") throw error
  }
  await removeAssetCaches(root, payload.path)
  await removeAssetCaches(root, nextPath)
  const fingerprintIndex = await readFingerprintIndex(root)
  const previousFingerprint = fingerprintIndex.files[fingerprintKey(root, payload.path)]
  await retryFilesystemMutation(() => rename(payload.path, nextPath))
  for (const cache of await sidecars(payload.path)) {
    await rename(cache, sidecarTarget(payload.path, nextPath, cache))
  }
  const pinned = await readPinned(dirname(payload.path))
  if (pinned.delete(oldName)) {
    pinned.add(nextName)
    await writePinned(dirname(payload.path), pinned)
  }
  removeFingerprint(root, payload.path, fingerprintIndex)
  if (previousFingerprint) fingerprintIndex.files[fingerprintKey(root, nextPath)] = previousFingerprint
  await writeFingerprintIndex(root, fingerprintIndex)
  return scanLibrary(root)
}

export async function setPinned(root: string, payload: PinPayload): Promise<LibraryState> {
  assertInside(root, payload.path)
  const directory = dirname(payload.path)
  const pinned = await readPinned(directory)
  if (payload.pinned) pinned.add(basename(payload.path))
  else pinned.delete(basename(payload.path))
  await writePinned(directory, pinned)
  return scanLibrary(root)
}

export async function saveAssetMetadata(root: string, payload: SaveAssetMetadataPayload): Promise<LibraryState> {
  assertInside(root, payload.path)
  const asset = await stat(payload.path).catch(() => null)
  if (!asset?.isFile()) throw new Error("素材不存在，请刷新后重试。")
  const sidecar = metadataFile(payload.path)
  let existing: Record<string, unknown> = {}
  try {
    const parsed = JSON.parse(await readFile(sidecar, "utf8"))
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) existing = parsed as Record<string, unknown>
  } catch {
    // Missing or malformed optional metadata starts with a clean record.
  }
  const rating = Math.max(0, Math.min(5, Math.round(Number(payload.rating) || 0)))
  const tags = normalizeAssetTags(payload.tags)
  const next = { ...existing }
  if (rating) next.rating = rating; else delete next.rating
  if (tags.length) next.tags = tags; else delete next.tags
  if (Object.keys(next).length) await writeFile(sidecar, JSON.stringify(next, null, 2), "utf8")
  else await rm(sidecar, { force: true })
  return scanLibrary(root)
}

export async function removeAssets(root: string, paths: string[], removeItem: (path: string) => Promise<void> = (path) => rm(path, { force: true })): Promise<LibraryState> {
  const fingerprintIndex = await readFingerprintIndex(root)
  for (const path of paths) {
    assertInside(root, path)
    const pinned = await readPinned(dirname(path))
    pinned.delete(basename(path))
    await writePinned(dirname(path), pinned)
    await removeAssetCaches(root, path, removeItem)
    for (const sidecar of await sidecars(path)) await removeItem(sidecar)
    await removeItem(path)
    removeFingerprint(root, path, fingerprintIndex)
  }
  await writeFingerprintIndex(root, fingerprintIndex)
  return scanLibrary(root)
}

export async function renameCategory(root: string, oldName: string, newName: string): Promise<LibraryState> {
  const sourceCategory = normalizeCategoryPath(oldName)
  const requested = newName.trim()
  if (!validCategoryName(requested)) throw new Error("分类名称无效。")
  const parent = sourceCategory.split("/").slice(0, -1).join("/")
  const targetCategory = parent ? parent + "/" + requested : requested
  const source = categoryDirectory(root, sourceCategory)
  const target = categoryDirectory(root, targetCategory)
  await stat(source).catch(() => { throw new Error("分类不存在。") })
  await stat(target).then(() => { throw new Error("同名分类已存在。") }).catch((error) => {
    if (error instanceof Error && error.message === "同名分类已存在。") throw error
  })
  const currentState = await scanLibrary(root)
  const current = currentState.categories
  await retryFilesystemMutation(() => rename(source, target))
  await migrateCategoryCaches(root, currentState.assets, sourceCategory, targetCategory)
  const fingerprintIndex = await readFingerprintIndex(root)
  const nextFingerprints: Record<string, FingerprintEntry> = {}
  for (const [key, value] of Object.entries(fingerprintIndex.files)) {
    nextFingerprints[key === sourceCategory || key.startsWith(sourceCategory + "/")
      ? targetCategory + key.slice(sourceCategory.length)
      : key] = value
  }
  fingerprintIndex.files = nextFingerprints
  await writeFingerprintIndex(root, fingerprintIndex)
  await writeCategoryOrder(root, current.map((name) =>
    name === sourceCategory || name.startsWith(sourceCategory + "/")
      ? targetCategory + name.slice(sourceCategory.length)
      : name
  ))
  return scanLibrary(root)
}

export async function moveCategory(root: string, payload: CategoryMovePayload): Promise<LibraryState> {
  const sourceCategory = normalizeCategoryPath(payload.source)
  const targetParent = payload.targetParent ? normalizeCategoryPath(payload.targetParent) : ""
  if (targetParent === sourceCategory || targetParent.startsWith(sourceCategory + "/")) throw new Error("分类不能移动到自身或自身的子分类中。")
  const currentState = await scanLibrary(root)
  const current = currentState.categories
  if (!current.includes(sourceCategory)) throw new Error("分类不存在，请刷新后重试。")
  if (targetParent && !current.includes(targetParent)) throw new Error("目标父分类不存在，请刷新后重试。")
  if (payload.before && (payload.before.split("/").slice(0, -1).join("/") !== targetParent || !current.includes(payload.before))) {
    throw new Error("分类插入位置无效，请刷新后重试。")
  }

  const label = sourceCategory.split("/").at(-1)!
  const targetCategory = targetParent ? `${targetParent}/${label}` : label
  const source = categoryDirectory(root, sourceCategory)
  const target = categoryDirectory(root, targetCategory)
  if (targetCategory !== sourceCategory) {
    const targetMetadata = await stat(target).catch(() => null)
    if (targetMetadata) throw new Error("目标位置已存在同名分类。")
    await retryFilesystemMutation(() => rename(source, target))
    await migrateCategoryCaches(root, currentState.assets, sourceCategory, targetCategory)
  }

  const subtree = current.filter((name) => name === sourceCategory || name.startsWith(sourceCategory + "/"))
  const movedSubtree = subtree.map((name) => targetCategory + name.slice(sourceCategory.length))
  const remaining = current.filter((name) => !subtree.includes(name))
  let insertion = remaining.length
  if (payload.before) {
    insertion = remaining.indexOf(payload.before)
    if (insertion < 0) insertion = remaining.length
  } else if (targetParent) {
    const parentEnd = remaining.reduce((last, name, index) => (
      name === targetParent || name.startsWith(targetParent + "/") ? index + 1 : last
    ), remaining.indexOf(targetParent) + 1)
    insertion = Math.max(0, parentEnd)
  }
  remaining.splice(insertion, 0, ...movedSubtree)

  if (targetCategory !== sourceCategory) {
    const fingerprintIndex = await readFingerprintIndex(root)
    const nextFingerprints: Record<string, FingerprintEntry> = {}
    for (const [key, value] of Object.entries(fingerprintIndex.files)) {
      nextFingerprints[key === sourceCategory || key.startsWith(sourceCategory + "/")
        ? targetCategory + key.slice(sourceCategory.length)
        : key] = value
    }
    fingerprintIndex.files = nextFingerprints
    await writeFingerprintIndex(root, fingerprintIndex)
  }
  await writeCategoryOrder(root, remaining)
  return scanLibrary(root)
}

export async function releaseAndRemoveCategory(
  root: string,
  category: string,
  removeDirectory: (path: string) => Promise<void> = (path) => rm(path, { recursive: true, force: true })
): Promise<LibraryState> {
  const sourceCategory = normalizeCategoryPath(category)
  const sourceDirectory = categoryDirectory(root, sourceCategory)
  const state = await scanLibrary(root)
  if (!state.categories.includes(sourceCategory)) throw new Error("分类不存在，请刷新后重试。")
  const assets = state.assets.filter((asset) => asset.category === sourceCategory || asset.category.startsWith(sourceCategory + "/"))
  const rootPinsBefore = await readPinned(root)
  const rootPins = new Set(rootPinsBefore)
  const moved: Array<{ source: string; target: string }> = []
  const fingerprintIndex = await readFingerprintIndex(root)
  const fingerprintIndexBefore: FingerprintIndex = JSON.parse(JSON.stringify(fingerprintIndex))
  const remainingCategories = state.categories.filter((name) => name !== sourceCategory && !name.startsWith(sourceCategory + "/"))

  try {
    for (const asset of assets) {
      const target = await uniquePath(join(root, asset.name))
      await removeAssetCaches(root, asset.path)
      const previousFingerprint = fingerprintIndex.files[fingerprintKey(root, asset.path)]
      await retryFilesystemMutation(() => rename(asset.path, target))
      moved.push({ source: asset.path, target })
      const sourceSidecar = metadataFile(asset.path)
      const targetSidecar = metadataFile(target)
      if (await stat(sourceSidecar).catch(() => null)) {
        await retryFilesystemMutation(() => rename(sourceSidecar, targetSidecar))
        moved.push({ source: sourceSidecar, target: targetSidecar })
      }
      if (asset.pinned) rootPins.add(basename(target))
      removeFingerprint(root, asset.path, fingerprintIndex)
      if (previousFingerprint) fingerprintIndex.files[fingerprintKey(root, target)] = previousFingerprint
    }
    await writePinned(root, rootPins)
    await writeCategoryOrder(root, remainingCategories)
    await writeFingerprintIndex(root, fingerprintIndex)
    await removeDirectory(sourceDirectory)
  } catch (error) {
    for (const entry of [...moved].reverse()) {
      if (!await stat(entry.target).catch(() => null)) continue
      await mkdir(dirname(entry.source), { recursive: true })
      await retryFilesystemMutation(() => rename(entry.target, entry.source)).catch(() => undefined)
    }
    await writePinned(root, rootPinsBefore).catch(() => undefined)
    await writeCategoryOrder(root, state.categories).catch(() => undefined)
    await writeFingerprintIndex(root, fingerprintIndexBefore).catch(() => undefined)
    throw error
  }
  return scanLibrary(root)
}

export async function reorderCategories(root: string, categories: string[]): Promise<LibraryState> {
  const actual = (await scanLibrary(root)).categories
  const requested = categories.filter((name, index) => validCategoryPath(name) && categories.indexOf(name) === index && actual.includes(name))
  if (requested.length !== actual.length) throw new Error("分类顺序数据无效，请刷新后重试。")
  await writeCategoryOrder(root, requested)
  return scanLibrary(root)
}
