import { createWriteStream } from "node:fs"
import { mkdtemp, mkdir, readFile, readdir, rm, stat, utimes, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { afterEach, describe, expect, it } from "vitest"
import { ZipArchive } from "archiver"
import { cancelLibraryTransfer, exportLibraryPackage, importLibraryPackage, inspectLibraryPackage } from "./libraryTransfer"
import { scanLibrary, savePluginInfo, storePluginMedia } from "./library"

const temporaryPaths: string[] = []

async function temporaryDirectory(): Promise<string> {
  const path = await mkdtemp(join(tmpdir(), "nivo-transfer-"))
  temporaryPaths.push(path)
  return path
}

async function writeZip(path: string, entries: Array<{ name: string; value: string; store?: boolean }>): Promise<void> {
  const output = createWriteStream(path)
  const archive = new ZipArchive({ zlib: { level: 1 } })
  const completion = new Promise<void>((resolve, reject) => {
    output.on("close", resolve)
    output.on("error", reject)
    archive.on("error", reject)
  })
  archive.pipe(output)
  for (const entry of entries) archive.append(entry.value, { name: entry.name, store: entry.store })
  await archive.finalize()
  await completion
}

afterEach(async () => {
  await Promise.all(temporaryPaths.splice(0).map((path) => rm(path, { recursive: true, force: true })))
})

describe("library package migration", () => {
  it("round-trips private plugin media without counting it as a library asset", async () => {
    const workspace=await temporaryDirectory(),root=join(workspace,"应用库"),destination=join(workspace,"恢复位置")
    await mkdir(root);await mkdir(destination)
    const plugin=join(root,"示例.aex"),video=join(workspace,"视频.mp4")
    await writeFile(plugin,"plugin");await writeFile(video,"video")
    const media=await storePluginMedia(root,video)
    await savePluginInfo(root,plugin,{title:"示例",description:"",productUrl:"",downloadUrl:"",image:"",video:"",attachments:[],media:{video:media.name}})
    const packagePath=join(workspace,"backup.nivo-library")
    const exported=await exportLibraryPackage(root,packagePath,"3.0.12")
    expect(exported.manifest).toMatchObject({formatVersion:2,assetCount:1,categoryCount:0})
    const imported=await importLibraryPackage(packagePath,destination)
    const restored=await scanLibrary(imported.path)
    expect(restored.assets).toHaveLength(1)
    expect(await readFile(restored.assets[0].pluginMedia![0].path,"utf8")).toBe("video")
  })
  it("round-trips assets, empty categories, order, pins and source metadata while excluding caches", async () => {
    const workspace = await temporaryDirectory()
    const root = join(workspace, "我的素材库")
    const destination = join(workspace, "恢复位置")
    const category = join(root, "灵感")
    const emptyCategory = join(root, "空分类")
    await mkdir(root, { recursive: true })
    await Promise.all([mkdir(category), mkdir(emptyCategory), mkdir(destination)])
    await writeFile(join(root, "首页.png"), Buffer.from([1, 2, 3]))
    await writeFile(join(root, "品牌金.nivo-color"), JSON.stringify({ format: "nivo-color", formatVersion: 1, value: "#C98A2E", note: "主色" }))
    const originalModifiedAt = new Date("2024-05-06T07:08:10.000Z")
    await utimes(join(root, "首页.png"), originalModifiedAt, originalModifiedAt)
    await writeFile(join(category, "网页收藏.webp"), Buffer.from([4, 5, 6, 7]))
    await writeFile(join(category, "网页收藏.webp.nivo.json"), JSON.stringify({
      pageUrl: "https://example.com/page",
      imageUrl: "https://example.com/image.webp",
      pageTitle: "来源页面",
      collectedAt: "2026-07-22T01:02:03.000Z"
    }))
    await writeFile(join(root, ".flowspace_pinned.json"), JSON.stringify({ pinned: ["首页.png"] }))
    await writeFile(join(category, ".flowspace_pinned.json"), JSON.stringify({ pinned: ["网页收藏.webp"] }))
    await writeFile(join(root, ".nivo-library.json"), JSON.stringify({ categoryOrder: ["空分类", "灵感"] }))
    await writeFile(join(root, "首页.thumb.png"), Buffer.from([9]))
    await writeFile(join(category, "网页收藏.webp.electron.palette.thumb.png"), Buffer.from([9]))
    await mkdir(join(root, ".nivo", "cache", "thumbnails"), { recursive: true })
    await writeFile(join(root, ".nivo", "cache", "thumbnails", "generated.png"), Buffer.from([9]))
    await writeFile(join(root, "孤立.png.nivo.json"), "{}")

    const packagePath = join(workspace, "素材迁移.nivo-library")
    const exported = await exportLibraryPackage(root, packagePath, "2.0.5")
    expect(exported.manifest).toMatchObject({ assetCount: 3, categoryCount: 2, libraryName: "我的素材库" })
    const inspected = await inspectLibraryPackage(packagePath)
    expect(inspected.packagePath).toBe(packagePath)

    const imported = await importLibraryPackage(packagePath, destination)
    const restored = await scanLibrary(imported.path)
    expect(restored.categories).toEqual(["空分类", "灵感"])
    expect(restored.assets).toHaveLength(3)
    expect(restored.assets.find((asset) => asset.kind === "color")?.color).toEqual({ value: "#C98A2E", note: "主色", cmyk: undefined, standards: [] })
    expect(restored.assets.filter((asset) => asset.kind !== "color").every((asset) => asset.pinned)).toBe(true)
    expect(restored.assets.find((asset) => asset.name === "网页收藏.webp")?.source?.pageTitle).toBe("来源页面")
    const restoredModifiedAt = (await stat(join(imported.path, "首页.png"))).mtime
    expect(Math.abs(restoredModifiedAt.getTime() - originalModifiedAt.getTime())).toBeLessThan(2_100)
    await expect(stat(join(imported.path, "首页.thumb.png"))).rejects.toThrow()
    await expect(stat(join(imported.path, "灵感", "网页收藏.webp.electron.palette.thumb.png"))).rejects.toThrow()
    await expect(stat(join(imported.path, ".nivo", "cache", "thumbnails", "generated.png"))).rejects.toThrow()
    await expect(stat(join(imported.path, "孤立.png.nivo.json"))).rejects.toThrow()

    const importedAgain = await importLibraryPackage(packagePath, destination)
    expect(importedAgain.path).toMatch(/我的素材库 \(1\)$/)
  })

  it("round-trips nested and empty subcategories", async () => {
    const workspace = await temporaryDirectory()
    const root = join(workspace, "声音素材库")
    const destination = join(workspace, "恢复位置")
    await mkdir(join(root, "音频", "自然", "海浪"), { recursive: true })
    await mkdir(join(root, "音频", "自然", "火焰"), { recursive: true })
    await mkdir(destination)
    await writeFile(join(root, "音频", "自然", "海浪", "海浪.wav"), "wave")

    const packagePath = join(workspace, "嵌套分类.nivo-library")
    const exported = await exportLibraryPackage(root, packagePath, "2.1.1")
    expect(exported.manifest).toMatchObject({ assetCount: 1, categoryCount: 4 })

    const imported = await importLibraryPackage(packagePath, destination)
    const restored = await scanLibrary(imported.path)
    expect(restored.categories).toEqual(["音频", "音频/自然", "音频/自然/海浪", "音频/自然/火焰"])
    expect(restored.assets[0]).toMatchObject({ name: "海浪.wav", category: "音频/自然/海浪" })
  })

  it("rejects path traversal and cleans an invalid partial import", async () => {
    const workspace = await temporaryDirectory()
    const destination = join(workspace, "恢复位置")
    await mkdir(destination)
    const packagePath = join(workspace, "恶意.nivo-library")
    const manifest = JSON.stringify({
      format: "nivo-library", formatVersion: 1, createdAt: new Date().toISOString(), appVersion: "2.0.5",
      libraryName: "测试", assetCount: 1, categoryCount: 0, totalBytes: 4
    })
    await writeZip(packagePath, [
      { name: "manifest.json", value: manifest },
      { name: "../escape.txt", value: "evil" }
    ])
    await expect(inspectLibraryPackage(packagePath)).rejects.toThrow(/路径|结构|越界/)
    await expect(importLibraryPackage(packagePath, destination)).rejects.toThrow()
    expect((await readdir(destination)).filter((name) => name.startsWith(".nivo-import-"))).toEqual([])
    await expect(readFile(join(workspace, "escape.txt"))).rejects.toThrow()
  })

  it("rejects newer package format versions", async () => {
    const workspace = await temporaryDirectory()
    const packagePath = join(workspace, "未来版本.nivo-library")
    await writeZip(packagePath, [{
      name: "manifest.json",
      value: JSON.stringify({
        format: "nivo-library", formatVersion: 3, createdAt: new Date().toISOString(), appVersion: "9.0.0",
        libraryName: "未来素材库", assetCount: 0, categoryCount: 0, totalBytes: 0
      })
    }])
    await expect(inspectLibraryPackage(packagePath)).rejects.toThrow("迁移包版本过新")
  })
  it("detects CRC corruption and removes the incomplete import", async () => {
    const workspace = await temporaryDirectory()
    const destination = join(workspace, "恢复位置")
    const packagePath = join(workspace, "损坏.nivo-library")
    await mkdir(destination)
    const marker = "nivo-unique-corruption-marker"
    await writeZip(packagePath, [
      {
        name: "manifest.json",
        value: JSON.stringify({
          format: "nivo-library", formatVersion: 1, createdAt: new Date().toISOString(), appVersion: "2.0.5",
          libraryName: "损坏测试", assetCount: 1, categoryCount: 0, totalBytes: marker.length
        }),
        store: true
      },
      { name: "library/损坏.png", value: marker, store: true }
    ])
    const bytes = await readFile(packagePath)
    const markerOffset = bytes.indexOf(Buffer.from(marker))
    expect(markerOffset).toBeGreaterThan(-1)
    bytes[markerOffset] ^= 0xff
    await writeFile(packagePath, bytes)

    await expect(importLibraryPackage(packagePath, destination)).rejects.toThrow("校验失败")
    expect((await readdir(destination)).filter((name) => name.startsWith(".nivo-import-"))).toEqual([])
  })

  it("cancels export and import without leaving partial files", async () => {
    const workspace = await temporaryDirectory()
    const root = join(workspace, "大素材库")
    const destination = join(workspace, "恢复位置")
    const packagePath = join(workspace, "大素材库.nivo-library")
    await Promise.all([mkdir(root), mkdir(destination)])
    await writeFile(join(root, "长视频.mp4"), Buffer.alloc(8 * 1024 * 1024, 7))

    let exportCancelled = false
    await expect(exportLibraryPackage(root, packagePath, "2.0.5", (progress) => {
      if (!exportCancelled && progress.status === "transferring") {
        exportCancelled = true
        cancelLibraryTransfer()
      }
    })).rejects.toThrow("操作已取消")
    await expect(stat(packagePath)).rejects.toThrow()
    expect((await readdir(workspace)).some((name) => name.includes(".partial-"))).toBe(false)

    await exportLibraryPackage(root, packagePath, "2.0.5")
    let importCancelled = false
    await expect(importLibraryPackage(packagePath, destination, (progress) => {
      if (!importCancelled && progress.status === "transferring") {
        importCancelled = true
        cancelLibraryTransfer()
      }
    })).rejects.toThrow("操作已取消")
    expect((await readdir(destination)).filter((name) => name.startsWith(".nivo-import-"))).toEqual([])
  })

})
