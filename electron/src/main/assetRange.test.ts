import { mkdtemp, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { describe, expect, it } from "vitest"
import { rangeResponse } from "./assetRange"

describe("asset byte ranges", () => {
  it("returns the requested media segment", async () => {
    const root = await mkdtemp(join(tmpdir(), "nivo-range-"))
    const path = join(root, "clip.mp4")
    await writeFile(path, Buffer.from("0123456789"))
    const response = await rangeResponse(path, "bytes=3-6", "GET")
    expect(response?.status).toBe(206)
    expect(response?.headers.get("content-range")).toBe("bytes 3-6/10")
    expect(response?.headers.get("accept-ranges")).toBe("bytes")
    expect(await response?.text()).toBe("3456")
  })

  it("rejects a range beyond the end of the file", async () => {
    const root = await mkdtemp(join(tmpdir(), "nivo-range-"))
    const path = join(root, "clip.mp4")
    await writeFile(path, Buffer.from("0123456789"))
    const response = await rangeResponse(path, "bytes=20-30", "GET")
    expect(response?.status).toBe(416)
    expect(response?.headers.get("content-range")).toBe("bytes */10")
  })

  it("opens media streams before returning them to the protocol handler", async () => {
    const root = await mkdtemp(join(tmpdir(), "nivo-range-"))
    const path = join(root, "clip.mov")
    await writeFile(path, Buffer.from("0123456789"))
    const response = await rangeResponse(path, "bytes=2-7", "GET")
    expect(response?.status).toBe(206)
    expect(await response?.text()).toBe("234567")
  })
})
