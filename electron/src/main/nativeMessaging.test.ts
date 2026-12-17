import { mkdtemp, mkdir, readFile, readdir } from "node:fs/promises"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { describe, expect, it } from "vitest"
import {
  NativeCaptureHost, NativeMessageDecoder, NIVO_EXTENSION_ORIGIN,
  encodeNativeMessage, isAllowedNativeOrigin, nativeOriginFromArgs, nativePipeFromArgs
} from "./nativeMessaging"

const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0])

describe("Native Messaging framing", () => {
  it("decodes partial and consecutive length-prefixed messages", () => {
    const first = encodeNativeMessage({ id: "1", method: "status" })
    const second = encodeNativeMessage({ id: "2", method: "library" })
    const decoder = new NativeMessageDecoder()
    expect(decoder.push(first.subarray(0, 3))).toEqual([])
    expect(decoder.push(Buffer.concat([first.subarray(3), second]))).toEqual([
      { id: "1", method: "status" }, { id: "2", method: "library" }
    ])
  })

  it("accepts only the fixed extension origin", () => {
    expect(isAllowedNativeOrigin(NIVO_EXTENSION_ORIGIN)).toBe(true)
    expect(isAllowedNativeOrigin("chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/")).toBe(false)
    expect(nativeOriginFromArgs(["app.exe", NIVO_EXTENSION_ORIGIN, "123"])).toBe(NIVO_EXTENSION_ORIGIN)
    expect(nativePipeFromArgs(["app.exe", "--nivo-native-pipe=nivo-assets-123"])).toBe("nivo-assets-123")
    expect(nativePipeFromArgs(["app.exe", "--nivo-native-pipe=../../bad"])).toBe("")
  })
})

describe("NativeCaptureHost", () => {
  it("rejects browser uploads while maintenance mode is enabled", async () => {
    const root = await mkdtemp(join(tmpdir(), "nivo-native-maintenance-"))
    const host = new NativeCaptureHost({ getLibraryRoot: () => root, maintenance: true })
    const status = await host.handle({ id: "status", method: "status", params: {} })
    expect(status.ok && (status.result as { maintenance: boolean }).maintenance).toBe(true)
    const begin = await host.handle({ id: "begin", method: "begin", params: { size: 8 } })
    expect(begin.ok).toBe(false)
    expect(!begin.ok && begin.error.message).toContain("维护中")
  })

  it("uploads chunks, saves the image and source sidecar", async () => {
    const root = await mkdtemp(join(tmpdir(), "nivo-native-library-"))
    const uploads = await mkdtemp(join(tmpdir(), "nivo-native-upload-"))
    await mkdir(join(root, "灵感"))
    const host = new NativeCaptureHost({ getLibraryRoot: () => root, uploadDirectory: uploads })
    const begun = await host.handle({ id: "1", method: "begin", params: {
      size: png.length, category: "灵感", filename: "网页图.jpeg", mimeType: "image/png",
      pageUrl: "https://example.com", imageUrl: "https://example.com/a.png", pageTitle: "Example"
    } })
    expect(begun.ok).toBe(true)
    const uploadId = (begun as { ok: true; result: { uploadId: string } }).result.uploadId
    expect((await host.handle({ id: "2", method: "chunk", params: { uploadId, index: 0, data: png.toString("base64") } })).ok).toBe(true)
    const committed = await host.handle({ id: "3", method: "commit", params: { uploadId } })
    expect(committed.ok).toBe(true)
    expect(await readFile(join(root, "灵感", "网页图.png"))).toEqual(png)
    const metadata = JSON.parse(await readFile(join(root, "灵感", "网页图.png.nivo.json"), "utf8"))
    expect(metadata.pageUrl).toBe("https://example.com")
  })

  it("rejects out-of-order chunks and removes abandoned temporary files", async () => {
    const root = await mkdtemp(join(tmpdir(), "nivo-native-library-"))
    const uploads = await mkdtemp(join(tmpdir(), "nivo-native-upload-"))
    const host = new NativeCaptureHost({ getLibraryRoot: () => root, uploadDirectory: uploads })
    const begun = await host.handle({ id: "1", method: "begin", params: { size: png.length, filename: "a.png", mimeType: "image/png" } })
    const uploadId = (begun as { ok: true; result: { uploadId: string } }).result.uploadId
    const response = await host.handle({ id: "2", method: "chunk", params: { uploadId, index: 1, data: png.toString("base64") } })
    expect(response.ok).toBe(false)
    await host.cleanup()
    expect(await readdir(uploads)).toEqual([])
  })
})
