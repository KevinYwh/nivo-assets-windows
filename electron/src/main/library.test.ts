import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises"
import { dirname, join } from "node:path"
import { tmpdir } from "node:os"
import { describe, expect, it } from "vitest"
import { cachePathForAsset, commitImport, importAssetsDetailed, moveAssets, moveCategory, prepareImport, releaseAndRemoveCategory, removeAssets, renameAsset, renameCategory, reorderCategories, retryFilesystemMutation, saveAssetMetadata, saveBrowserAsset, saveColorAsset, scanLibrary, setPinned } from "./library"

describe("library service", () => {
  it("persists ratings and tags without replacing existing source metadata", async () => {
    const root = await mkdtemp(join(tmpdir(), "nivo-assets-metadata-"))
    const assetPath = join(root, "产品图.png")
    const source = {
      pageUrl: "https://example.com/product",
      imageUrl: "https://example.com/product.png",
      pageTitle: "产品页面",
      collectedAt: "2026-08-27T08:00:00.000Z"
    }
    await writeFile(assetPath, "png")
    await writeFile(`${assetPath}.nivo.json`, JSON.stringify(source))

    let state = await saveAssetMetadata(root, {
      path: assetPath,
      rating: 4,
      tags: [" 产品 ", "夏季", "产品", "  夏季  "]
    })
    expect(state.assets[0]).toMatchObject({ rating: 4, tags: ["产品", "夏季"], source })
    expect(JSON.parse(await readFile(`${assetPath}.nivo.json`, "utf8"))).toMatchObject({ ...source, rating: 4, tags: ["产品", "夏季"] })

    state = await saveAssetMetadata(root, { path: assetPath, rating: 0, tags: [] })
    expect(state.assets[0]).toMatchObject({ rating: 0, tags: [], source })
    expect(JSON.parse(await readFile(`${assetPath}.nivo.json`, "utf8"))).toEqual(source)
  })

  it("does not truncate libraries with more than 200 assets", async () => {
    const root = await mkdtemp(join(tmpdir(), "nivo-assets-large-"))
    await mkdir(join(root, "批量收藏"))
    await Promise.all(Array.from({ length: 260 }, (_, index) =>
      writeFile(join(root, "批量收藏", `素材-${String(index).padStart(3, "0")}.png`), "png")
    ))

    const state = await scanLibrary(root)

    expect(state.assets).toHaveLength(260)
    expect(new Set(state.assets.map((asset) => asset.path)).size).toBe(260)
  })

  it("scans categories and preserves FlowSpace pin metadata", async () => {
    const root = await mkdtemp(join(tmpdir(), "nivo-assets-"))
    await mkdir(join(root, "品牌"))
    await writeFile(join(root, "hero.png"), "png")
    await writeFile(join(root, "品牌", "logo.svg"), "<svg/>")
    await writeFile(join(root, ".flowspace_pinned.json"), JSON.stringify({ pinned: ["hero.png"] }))
    const state = await scanLibrary(root)
    expect(state.categories).toEqual(["品牌"])
    expect(state.assets).toHaveLength(2)
    expect(state.assets.find((asset) => asset.name === "hero.png")?.pinned).toBe(true)
  })

  it("supports nested categories for scanning, moving and renaming", async () => {
    const root = await mkdtemp(join(tmpdir(), "nivo-assets-"))
    await mkdir(join(root, "音频", "自然", "海浪"), { recursive: true })
    await mkdir(join(root, "音频", "自然", "火焰"), { recursive: true })
    await writeFile(join(root, "音频", "自然", "海浪", "浪花.wav"), "wave")
    await writeFile(join(root, "待分类.wav"), "wave")

    let state = await scanLibrary(root)
    expect(state.categories).toEqual(["音频", "音频/自然", "音频/自然/海浪", "音频/自然/火焰"])
    expect(state.assets.find((asset) => asset.name === "浪花.wav")?.category).toBe("音频/自然/海浪")

    const loose = state.assets.find((asset) => asset.name === "待分类.wav")!
    state = await moveAssets(root, { paths: [loose.path], category: "音频/自然/火焰" })
    expect(state.assets.find((asset) => asset.name === "待分类.wav")?.category).toBe("音频/自然/火焰")

    state = await renameCategory(root, "音频", "声音")
    expect(state.categories).toEqual(["声音", "声音/自然", "声音/自然/海浪", "声音/自然/火焰"])
    expect(state.assets.every((asset) => asset.category.startsWith("声音/"))).toBe(true)
  })

  it("creates, edits and scans portable color assets", async () => {
    const root = await mkdtemp(join(tmpdir(), "nivo-assets-"))
    await mkdir(join(root, "品牌"))
    let state = await saveColorAsset(root, { name: "品牌金", value: "#c98a2e", note: "主按钮", category: "品牌" })
    const color = state.assets.find((asset) => asset.kind === "color")!
    expect(color).toMatchObject({ name: "品牌金.nivo-color", category: "品牌", color: { value: "#C98A2E", note: "主按钮" } })

    state = await saveColorAsset(root, { path: color.path, name: "Nivo 金", value: "DAA13A", note: "标题点缀", category: "品牌", cmyk: { c: 0, m: 26, y: 73, k: 15, profile: "FOGRA39" }, standards: [{ system: "Pantone", code: "PANTONE 7555 C", variant: "Coated", note: "铜版纸" }, { system: "RAL", code: "RAL 1036", variant: "RAL Classic", note: "金属表面" }] })
    expect(state.assets.find((asset) => asset.kind === "color")).toMatchObject({ name: "Nivo 金.nivo-color", color: { value: "#DAA13A", note: "标题点缀", cmyk: { c: 0, m: 26, y: 73, k: 15, profile: "FOGRA39" }, standards: [{ system: "Pantone", code: "PANTONE 7555 C" }, { system: "RAL", code: "RAL 1036" }] } })
    await expect(saveColorAsset(root, { name: "错误", value: "red", category: "品牌" })).rejects.toThrow("十六进制色号")
    await expect(saveColorAsset(root, { name: "错误四色", value: "#FFFFFF", category: "品牌", cmyk: { c: 0, m: 120, y: 0, k: 0, profile: "" } })).rejects.toThrow("0–100")
  })

  it("moves, renames and updates pin sidecars", async () => {
    const root = await mkdtemp(join(tmpdir(), "nivo-assets-"))
    await mkdir(join(root, "品牌"))
    const source = join(root, "hero.png")
    await writeFile(source, "png")
    await setPinned(root, { path: source, pinned: true })
    let state = await moveAssets(root, { paths: [source], category: "品牌" })
    const moved = state.assets[0]
    expect(moved.category).toBe("品牌")
    expect(moved.pinned).toBe(true)
    state = await renameAsset(root, { path: moved.path, newName: "主视觉" })
    expect(state.assets[0].name).toBe("主视觉.png")
    expect(JSON.parse(await readFile(join(root, "品牌", ".flowspace_pinned.json"), "utf8")).pinned).toEqual(["主视觉.png"])
  })

  it("imports supported files into a category and creates unique names", async () => {
    const root = await mkdtemp(join(tmpdir(), "nivo-assets-"))
    const sourceDir = await mkdtemp(join(tmpdir(), "nivo-source-"))
    const source = join(sourceDir, "hero.png")
    const vectorSource = join(sourceDir, "logo.ai")
    const pdfSource = join(sourceDir, "reference.pdf")
    await writeFile(source, "png")
    await writeFile(vectorSource, "ai")
    await writeFile(pdfSource, "%PDF-1.4")
    const first = await importAssetsDetailed(root, "产品视频", [source, vectorSource, pdfSource])
    const second = await importAssetsDetailed(root, "产品视频", [source])
    expect(first.imported.map((asset) => asset.name)).toEqual(["hero.png", "logo.ai", "reference.pdf"])
    expect(first.imported.find((asset) => asset.name === "logo.ai")?.kind).toBe("vector")
    expect(first.imported.find((asset) => asset.name === "reference.pdf")?.kind).toBe("pdf")
    expect(second.imported.map((asset) => asset.name)).toEqual(["hero (1).png"])
    expect(second.state.categories).toContain("产品视频")
    expect(second.state.assets.filter((asset) => asset.category === "产品视频")).toHaveLength(4)
  })

  it("reports unsupported formats, self copies and invalid sources", async () => {
    const root = await mkdtemp(join(tmpdir(), "nivo-assets-"))
    const sourceDir = await mkdtemp(join(tmpdir(), "nivo-source-"))
    const unsupported = join(sourceDir, "notes.txt")
    const existing = join(root, "hero.png")
    const missing = join(sourceDir, "missing.png")
    await writeFile(unsupported, "text")
    await writeFile(existing, "png")
    const result = await importAssetsDetailed(root, "未分类", [unsupported, existing, missing])
    expect(result.imported).toHaveLength(0)
    expect(result.skipped.map((item) => item.reason)).toContain("不支持的素材格式。")
    expect(result.skipped.map((item) => item.reason)).toContain("来源文件已在目标分类中。")
    expect(result.failures).toHaveLength(1)
    expect(result.failures[0].path).toBe(missing)
  })

  it("saves browser images with source metadata and keeps sidecars in sync", async () => {
    const root = await mkdtemp(join(tmpdir(), "nivo-assets-"))
    await mkdir(join(root, "灵感"))
    const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0])
    const source = {
      pageUrl: "https://example.com/work",
      imageUrl: "https://cdn.example.com/hero.png?size=large",
      pageTitle: "Example inspiration",
      collectedAt: "2026-07-10T01:02:03.000Z"
    }
    const saved = await saveBrowserAsset(root, "灵感", "主视觉?.jpeg", "image/png", png, source)
    expect(saved.asset.name).toBe("主视觉.png")
    expect(saved.asset.source).toEqual(source)

    const renamedState = await renameAsset(root, { path: saved.asset.path, newName: "网页主视觉" })
    const renamed = renamedState.assets.find((asset) => asset.name === "网页主视觉.png")!
    expect(renamed.source?.pageUrl).toBe(source.pageUrl)

    const movedState = await moveAssets(root, { paths: [renamed.path], category: "未分类" })
    const moved = movedState.assets.find((asset) => asset.name === "网页主视觉.png")!
    expect(JSON.parse(await readFile(`${moved.path}.nivo.json`, "utf8"))).toEqual(source)

    await removeAssets(root, [moved.path])
    await expect(readFile(`${moved.path}.nivo.json`, "utf8")).rejects.toThrow()
  })

  it("rejects unsupported or mismatched browser image content", async () => {
    const root = await mkdtemp(join(tmpdir(), "nivo-assets-"))
    const source = { pageUrl: "", imageUrl: "", pageTitle: "", collectedAt: new Date().toISOString() }
    await expect(saveBrowserAsset(root, "未分类", "fake.png", "image/png", Buffer.from("not png"), source))
      .rejects.toThrow("图片内容与声明格式不一致")
    await expect(saveBrowserAsset(root, "未分类", "photo.avif", "image/avif", Buffer.from("avif"), source))
      .rejects.toThrow("不支持的图片格式")
  })

  it("persists category order and keeps the position when renaming", async () => {
    const root = await mkdtemp(join(tmpdir(), "nivo-assets-"))
    await mkdir(join(root, "甲"))
    await mkdir(join(root, "乙"))
    await mkdir(join(root, "丙"))
    expect((await reorderCategories(root, ["丙", "甲", "乙"])).categories).toEqual(["丙", "甲", "乙"])
    expect((await renameCategory(root, "甲", "设计")).categories).toEqual(["丙", "设计", "乙"])
    expect((await scanLibrary(root)).categories).toEqual(["丙", "设计", "乙"])
  })

  it("moves only the renamed category caches and preserves unrelated thumbnails", async () => {
    const root = await mkdtemp(join(tmpdir(), "nivo-assets-"))
    const sourceCategory = join(root, "旧分类")
    const otherCategory = join(root, "其他分类")
    await mkdir(sourceCategory)
    await mkdir(otherCategory)
    const renamedAsset = join(sourceCategory, "renamed.png")
    const unrelatedAsset = join(otherCategory, "unrelated.png")
    await writeFile(renamedAsset, Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
    await writeFile(unrelatedAsset, Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
    const renamedThumbnail = cachePathForAsset(root, renamedAsset, "thumbnail")
    const unrelatedThumbnail = cachePathForAsset(root, unrelatedAsset, "thumbnail")
    await mkdir(dirname(renamedThumbnail), { recursive: true })
    await writeFile(renamedThumbnail, "renamed-thumbnail", "utf8")
    await writeFile(unrelatedThumbnail, "unrelated-thumbnail", "utf8")

    await renameCategory(root, "旧分类", "新分类")

    const nextRenamedAsset = join(root, "新分类", "renamed.png")
    expect(await readFile(cachePathForAsset(root, nextRenamedAsset, "thumbnail"), "utf8")).toBe("renamed-thumbnail")
    expect(await readFile(unrelatedThumbnail, "utf8")).toBe("unrelated-thumbnail")
    await expect(readFile(renamedThumbnail, "utf8")).rejects.toThrow()
  })

  it("moves generated images into the separated cache hierarchy", async () => {
    const root = await mkdtemp(join(tmpdir(), "nivo-assets-"))
    const asset = join(root, "hero.png")
    const legacyThumbnail = `${asset}.electron.thumb.png`
    const legacyPalette = `${asset}.electron.palette.thumb.png`
    await writeFile(asset, Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
    await writeFile(legacyThumbnail, "thumbnail", "utf8")
    await writeFile(legacyPalette, "palette", "utf8")

    await scanLibrary(root)

    const thumbnail = cachePathForAsset(root, asset, "thumbnail")
    const palette = cachePathForAsset(root, asset, "palette")
    expect(await readFile(thumbnail, "utf8")).toBe("thumbnail")
    expect(await readFile(palette, "utf8")).toBe("palette")
    await expect(readFile(legacyThumbnail, "utf8")).rejects.toThrow()
    await expect(readFile(legacyPalette, "utf8")).rejects.toThrow()

    await mkdir(join(root, "归档"))
    await moveAssets(root, { paths: [asset], category: "归档" })
    await expect(readFile(thumbnail, "utf8")).rejects.toThrow()
    await expect(readFile(palette, "utf8")).rejects.toThrow()
  })

  it("supports a recycle-bin remover for assets and their sidecars", async () => {
    const root = await mkdtemp(join(tmpdir(), "nivo-assets-"))
    const path = join(root, "asset.png")
    await writeFile(path, Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
    await writeFile(`${path}.nivo.json`, "{}", "utf8")
    await writeFile(`${path}.electron.palette.thumb.png`, "palette", "utf8")
    const recycled: string[] = []
    await removeAssets(root, [path], async (target) => { recycled.push(target); await rm(target, { force: true }) })
    expect(recycled).toContain(path)
    expect(recycled).toContain(`${path}.nivo.json`)
    expect(recycled).toContain(`${path}.electron.palette.thumb.png`)
  })

  it("retries transient Windows filesystem locks", async () => {
    let attempts = 0
    const result = await retryFilesystemMutation(async () => {
      attempts += 1
      if (attempts < 2) throw Object.assign(new Error("busy"), { code: "EPERM" })
      return "renamed"
    })
    expect(result).toBe("renamed")
    expect(attempts).toBe(2)
  })

  it("moves an entire category subtree between arbitrary parents", async () => {
    const root = await mkdtemp(join(tmpdir(), "nivo-assets-tree-"))
    await mkdir(join(root, "产品", "视频", "竖版"), { recursive: true })
    await mkdir(join(root, "归档"), { recursive: true })
    await writeFile(join(root, "产品", "视频", "竖版", "片头.mp4"), "video")

    const state = await moveCategory(root, { source: "产品/视频", targetParent: "归档" })
    expect(state.categories).toContain("归档/视频/竖版")
    expect(state.assets.find((asset) => asset.name === "片头.mp4")?.category).toBe("归档/视频/竖版")
    await expect(moveCategory(root, { source: "归档", targetParent: "归档/视频" })).rejects.toThrow("自身")
  })

  it("releases nested category assets into uncategorized before removing the tree", async () => {
    const root = await mkdtemp(join(tmpdir(), "nivo-assets-release-"))
    await mkdir(join(root, "活动", "视频"), { recursive: true })
    await writeFile(join(root, "同名.png"), "root")
    const nested = join(root, "活动", "视频", "同名.png")
    await writeFile(nested, "nested")
    await writeFile(`${nested}.nivo.json`, JSON.stringify({ pageUrl: "https://example.com", imageUrl: "https://example.com/a.png", pageTitle: "a", collectedAt: "2026-01-01T00:00:00Z" }))
    await setPinned(root, { path: nested, pinned: true })

    const state = await releaseAndRemoveCategory(root, "活动", (path) => rm(path, { recursive: true, force: true }))
    const released = state.assets.find((asset) => asset.name === "同名 (1).png")
    expect(released).toMatchObject({ category: "未分类", pinned: true })
    expect(released?.source?.pageUrl).toBe("https://example.com")
    expect(state.categories).not.toContain("活动")
  })

  it("finds exact duplicates across the library and applies skip, coexist and overwrite", async () => {
    const root = await mkdtemp(join(tmpdir(), "nivo-assets-dedupe-"))
    const sourceRoot = await mkdtemp(join(tmpdir(), "nivo-assets-source-"))
    await mkdir(join(root, "已有"), { recursive: true })
    await mkdir(join(root, "导入"), { recursive: true })
    await writeFile(join(root, "已有", "旧名称.png"), "same-content")
    const source = join(sourceRoot, "新名称.png")
    await writeFile(source, "same-content")

    let plan = await prepareImport(root, "导入", [source])
    expect(plan.items[0].conflict).toMatchObject({ kinds: ["duplicate"] })
    let result = await commitImport(root, plan, [{ sourcePath: source, action: "skip" }])
    expect(result.imported).toHaveLength(0)

    plan = await prepareImport(root, "导入", [source])
    result = await commitImport(root, plan, [{ sourcePath: source, action: "coexist" }])
    expect(result.state.assets).toHaveLength(2)

    plan = await prepareImport(root, "导入", [source])
    result = await commitImport(root, plan, [{ sourcePath: source, action: "overwrite" }])
    expect(result.failures).toHaveLength(0)
    expect(result.state.assets).toHaveLength(1)
    expect(result.state.assets[0]).toMatchObject({ category: "导入", name: "新名称.png" })
  })

  it("detects duplicate content within the same import batch", async () => {
    const root = await mkdtemp(join(tmpdir(), "nivo-assets-batch-dedupe-"))
    const sourceRoot = await mkdtemp(join(tmpdir(), "nivo-assets-batch-source-"))
    const first = join(sourceRoot, "first.png")
    const second = join(sourceRoot, "second.png")
    await writeFile(first, "identical")
    await writeFile(second, "identical")
    const plan = await prepareImport(root, "未分类", [first, second])
    expect(plan.items[0].conflict).toBeUndefined()
    expect(plan.items[1].conflict).toMatchObject({ kinds: ["duplicate"], incomingPaths: [first] })
  })

  it("distinguishes a same-name conflict from an exact duplicate", async () => {
    const root = await mkdtemp(join(tmpdir(), "nivo-assets-name-conflict-"))
    const sourceRoot = await mkdtemp(join(tmpdir(), "nivo-assets-name-source-"))
    await writeFile(join(root, "hero.png"), "old")
    const source = join(sourceRoot, "hero.png")
    await writeFile(source, "new")
    const plan = await prepareImport(root, "未分类", [source])
    expect(plan.items[0].conflict).toMatchObject({ kinds: ["name"], existingPaths: [join(root, "hero.png")] })
  })

})
