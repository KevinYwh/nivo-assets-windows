import { randomUUID } from "node:crypto"
import { appendFile, mkdir, readFile, rm } from "node:fs/promises"
import { join } from "node:path"
import { tmpdir } from "node:os"
import type { AssetSourceMetadata } from "../shared/types"
import { saveBrowserAsset, scanLibrary } from "./library"

export const NATIVE_HOST_NAME = "com.nivo.assets"
export const NIVO_EXTENSION_ID = "flilpochanhekjfoclnbgdmnhdgcghbp"
export const NIVO_EXTENSION_ORIGIN = `chrome-extension://${NIVO_EXTENSION_ID}/`
export const NATIVE_CHUNK_BYTES = 512 * 1024
export const MAX_NATIVE_IMAGE_BYTES = 64 * 1024 * 1024
const MAX_NATIVE_MESSAGE_BYTES = 2 * 1024 * 1024

export interface NativeRequest {
  id: string
  method: "status" | "library" | "begin" | "chunk" | "commit" | "cancel"
  params?: Record<string, unknown>
}

export type NativeResponse =
  | { id: string; ok: true; result: unknown }
  | { id: string; ok: false; error: { message: string } }

interface UploadSession {
  id: string
  path: string
  nextIndex: number
  received: number
  declaredSize: number
  category: string
  filename: string
  mimeType: string
  source: AssetSourceMetadata
}

interface NativeCaptureHostOptions {
  getLibraryRoot(): string
  uploadDirectory?: string
  onActivity?(): void
  maintenance?: boolean
}

function text(value: unknown, maxLength: number): string {
  return typeof value === "string" ? value.trim().slice(0, maxLength) : ""
}

function integer(value: unknown): number {
  const parsed = Number(value)
  return Number.isSafeInteger(parsed) ? parsed : -1
}

export function isAllowedNativeOrigin(value: string): boolean {
  return value === NIVO_EXTENSION_ORIGIN || value === NIVO_EXTENSION_ORIGIN.slice(0, -1)
}

export function nativeOriginFromArgs(args: string[]): string {
  return args.find((value) => /^chrome-extension:\/\/[a-p]{32}\/?$/.test(value)) || ""
}

export function nativePipeFromArgs(args: string[]): string {
  const value = args.find((argument) => argument.startsWith("--nivo-native-pipe=")) || ""
  const name = value.slice("--nivo-native-pipe=".length)
  return /^[a-zA-Z0-9-]{1,100}$/.test(name) ? name : ""
}

export function encodeNativeMessage(value: unknown): Buffer {
  const body = Buffer.from(JSON.stringify(value), "utf8")
  const header = Buffer.allocUnsafe(4)
  header.writeUInt32LE(body.length, 0)
  return Buffer.concat([header, body])
}

export class NativeMessageDecoder {
  private buffer = Buffer.alloc(0)

  push(chunk: Buffer): unknown[] {
    this.buffer = Buffer.concat([this.buffer, chunk])
    const values: unknown[] = []
    while (this.buffer.length >= 4) {
      const length = this.buffer.readUInt32LE(0)
      if (length > MAX_NATIVE_MESSAGE_BYTES) throw new Error("Native Messaging 消息超过 2 MB 限制。")
      if (this.buffer.length < length + 4) break
      const body = this.buffer.subarray(4, length + 4)
      this.buffer = this.buffer.subarray(length + 4)
      values.push(JSON.parse(body.toString("utf8")))
    }
    return values
  }
}

export class NativeCaptureHost {
  private readonly sessions = new Map<string, UploadSession>()
  private readonly getLibraryRoot: () => string
  private readonly uploadDirectory: string
  private readonly onActivity?: () => void
  private readonly maintenance: boolean

  constructor(options: NativeCaptureHostOptions) {
    this.getLibraryRoot = options.getLibraryRoot
    this.uploadDirectory = options.uploadDirectory || join(tmpdir(), "nivo-native-messaging")
    this.onActivity = options.onActivity
    this.maintenance = Boolean(options.maintenance)
  }

  async handle(request: NativeRequest): Promise<NativeResponse> {
    const id = typeof request?.id === "string" ? request.id : ""
    try {
      if (!id || typeof request.method !== "string") throw new Error("Native Messaging 请求格式无效。")
      this.onActivity?.()
      const params = request.params || {}
      if (request.method === "status") {
        return { id, ok: true, result: { host: NATIVE_HOST_NAME, libraryConfigured: Boolean(this.getLibraryRoot()), maintenance: this.maintenance } }
      }
      if (this.maintenance && request.method !== "cancel") throw new Error("浏览器收藏功能维护中，请等待后续版本恢复。")
      if (request.method === "library") {
        const root = this.getLibraryRoot()
        const state = root ? await scanLibrary(root) : { categories: [] }
        return { id, ok: true, result: { configured: Boolean(root), categories: ["未分类", ...state.categories] } }
      }
      if (request.method === "begin") return { id, ok: true, result: await this.begin(params) }
      if (request.method === "chunk") return { id, ok: true, result: await this.chunk(params) }
      if (request.method === "commit") return { id, ok: true, result: await this.commit(params) }
      if (request.method === "cancel") return { id, ok: true, result: await this.cancel(params) }
      throw new Error("不支持的 Native Messaging 方法。")
    } catch (error) {
      return { id, ok: false, error: { message: error instanceof Error ? error.message : String(error) } }
    }
  }

  async cleanup(): Promise<void> {
    const files = [...this.sessions.values()].map((session) => rm(session.path, { force: true }))
    this.sessions.clear()
    await Promise.allSettled(files)
  }

  private async begin(params: Record<string, unknown>): Promise<{ uploadId: string; chunkBytes: number }> {
    if (this.sessions.size >= 2) throw new Error("同时上传的图片过多。")
    const declaredSize = integer(params.size)
    if (declaredSize <= 0 || declaredSize > MAX_NATIVE_IMAGE_BYTES) throw new Error("图片大小必须在 64 MB 以内。")
    const uploadId = randomUUID()
    await mkdir(this.uploadDirectory, { recursive: true })
    const path = join(this.uploadDirectory, `${uploadId}.part`)
    const collectedAt = text(params.collectedAt, 64)
    this.sessions.set(uploadId, {
      id: uploadId,
      path,
      nextIndex: 0,
      received: 0,
      declaredSize,
      category: text(params.category, 128) || "未分类",
      filename: text(params.filename, 256) || "browser-image",
      mimeType: text(params.mimeType, 128),
      source: {
        pageUrl: text(params.pageUrl, 8192),
        imageUrl: text(params.imageUrl, 8192),
        pageTitle: text(params.pageTitle, 512),
        collectedAt: collectedAt && !Number.isNaN(Date.parse(collectedAt)) ? collectedAt : new Date().toISOString()
      }
    })
    return { uploadId, chunkBytes: NATIVE_CHUNK_BYTES }
  }

  private async chunk(params: Record<string, unknown>): Promise<{ received: number }> {
    const uploadId = text(params.uploadId, 64)
    const session = this.sessions.get(uploadId)
    if (!session) throw new Error("上传会话不存在或已过期。")
    const index = integer(params.index)
    if (index !== session.nextIndex) throw new Error(`上传分块顺序错误，期望 ${session.nextIndex}。`)
    const encoded = text(params.data, Math.ceil(NATIVE_CHUNK_BYTES * 4 / 3) + 16)
    const data = Buffer.from(encoded, "base64")
    if (!data.length || data.length > NATIVE_CHUNK_BYTES) throw new Error("上传分块无效。")
    if (session.received + data.length > session.declaredSize) throw new Error("上传内容超过声明大小。")
    await appendFile(session.path, data)
    session.received += data.length
    session.nextIndex += 1
    return { received: session.received }
  }

  private async commit(params: Record<string, unknown>): Promise<{ asset: unknown }> {
    const uploadId = text(params.uploadId, 64)
    const session = this.sessions.get(uploadId)
    if (!session) throw new Error("上传会话不存在或已过期。")
    if (session.received !== session.declaredSize) throw new Error("图片上传不完整。")
    try {
      const data = await readFile(session.path)
      const result = await saveBrowserAsset(
        this.getLibraryRoot(), session.category, session.filename, session.mimeType, data, session.source
      )
      return { asset: result.asset }
    } finally {
      this.sessions.delete(uploadId)
      await rm(session.path, { force: true })
    }
  }

  private async cancel(params: Record<string, unknown>): Promise<{ cancelled: boolean }> {
    const uploadId = text(params.uploadId, 64)
    const session = this.sessions.get(uploadId)
    if (!session) return { cancelled: false }
    this.sessions.delete(uploadId)
    await rm(session.path, { force: true })
    return { cancelled: true }
  }
}

export async function runNativeMessagingTransport(
  host: NativeCaptureHost,
  input: NodeJS.ReadableStream,
  output: NodeJS.WritableStream
): Promise<void> {
  const decoder = new NativeMessageDecoder()
  let chain = Promise.resolve()
  input.on("data", (chunk: Buffer) => {
    try {
      for (const value of decoder.push(Buffer.from(chunk))) {
        chain = chain.then(async () => {
          const response = await host.handle(value as NativeRequest)
          output.write(encodeNativeMessage(response))
        })
      }
    } catch (error) {
      process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`)
      process.exitCode = 1
      if ("destroy" in input && typeof input.destroy === "function") input.destroy()
    }
  })
  await new Promise<void>((resolve) => input.once("end", resolve))
  await chain
  await host.cleanup()
}

export function runNativeMessagingHost(host: NativeCaptureHost): Promise<void> {
  return runNativeMessagingTransport(host, process.stdin, process.stdout)
}
