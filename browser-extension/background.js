importScripts("native-client.js", "shortcut.js")

const MENU_ID = "nivo-assets-save-image"
const MAX_IMAGE_BYTES = 64 * 1024 * 1024

async function ensureDefaults() {
  const stored = await chrome.storage.local.get(["shortcut", "category"])
  await chrome.storage.local.set({
    shortcut: NivoShortcut.normalize(stored.shortcut),
    category: stored.category || "未分类"
  })
}

function createMenu() {
  chrome.contextMenus.removeAll(() => {
    if (!NivoCapture.maintenance) chrome.contextMenus.create({ id: MENU_ID, title: "收藏图片到 Nivo Assets", contexts: ["image"] })
  })
}

chrome.runtime.onInstalled.addListener(() => { createMenu(); if (!NivoCapture.maintenance) void ensureDefaults() })
chrome.runtime.onStartup.addListener(createMenu)
if (!NivoCapture.maintenance) void ensureDefaults()

function publishStatus(tabId, frameId, status) {
  if (!tabId) return Promise.resolve()
  const options = Number.isInteger(frameId) ? { frameId } : undefined
  return chrome.tabs.sendMessage(tabId, { type: "nivo-collection-status", ...status }, options).catch(() => undefined)
}

function filenameFromUrl(value, fallback) {
  try {
    const name = decodeURIComponent(new URL(value).pathname.split("/").filter(Boolean).pop() || "")
    if (name) return name
  } catch {}
  return `${fallback || "browser-image"}.png`
}

function base64(bytes) {
  let binary = ""
  for (let offset = 0; offset < bytes.length; offset += 0x8000) binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000))
  return btoa(binary)
}

async function collectImage(info, tab, operationId, frameId) {
  if (NivoCapture.maintenance) throw new Error(NivoCapture.message)
  await publishStatus(tab?.id, frameId, { operationId, state: "reading", message: "正在读取图片…" })
  if (!info.srcUrl) throw new Error("没有找到图片地址。")
  const imageUrl = new URL(info.srcUrl)
  if (!["http:", "https:"].includes(imageUrl.protocol) || imageUrl.username || imageUrl.password) throw new Error("这张图片没有可直接收藏的网页地址，请先保存到本地再导入。")
  let response
  try {
    response = await fetch(imageUrl.href, { credentials: "omit", cache: "no-store", signal: AbortSignal.timeout(30000) })
  } catch {
    throw new Error("无法读取该图片，站点可能使用受保护的 Blob、Canvas 或防盗链。")
  }
  if (!response.ok) throw new Error(`图片下载失败 (${response.status})。`)
  const mimeType = (response.headers.get("content-type") || "").split(";")[0].trim().toLowerCase()
  if (!mimeType.startsWith("image/")) throw new Error("目标响应不是图片。")
  const tooLarge = "图片超过 64 MB，未执行收藏。"
  if (Number(response.headers.get("content-length")) > MAX_IMAGE_BYTES) throw new Error(tooLarge)
  const reader = response.body?.getReader()
  if (!reader) throw new Error("图片内容为空。")
  const chunks = []
  let size = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.length
      if (size > MAX_IMAGE_BYTES) throw new Error(tooLarge)
      chunks.push(value)
    }
  } catch (error) {
    await reader.cancel().catch(() => undefined)
    throw error
  } finally { reader.releaseLock() }
  if (!size) throw new Error("图片内容为空。")
  const bytes = new Uint8Array(size)
  let position = 0
  for (const chunk of chunks) { bytes.set(chunk, position); position += chunk.length }
  const { category = "未分类" } = await chrome.storage.local.get("category")
  await publishStatus(tab?.id, frameId, { operationId, state: "uploading", message: `正在保存到「${category}」…`, detail: filenameFromUrl(info.srcUrl, tab?.title), progress: 0 })
  const client = new NivoNative.NativeClient()
  let uploadId = ""
  try {
    const begun = await client.request("begin", {
      size: bytes.length,
      category,
      filename: filenameFromUrl(info.srcUrl, tab?.title),
      mimeType,
      pageUrl: info.pageUrl || tab?.url || "",
      imageUrl: info.srcUrl,
      pageTitle: tab?.title || "",
      collectedAt: new Date().toISOString()
    })
    uploadId = begun.uploadId
    for (let offset = 0, index = 0; offset < bytes.length; offset += begun.chunkBytes, index += 1) {
      const chunk = bytes.subarray(offset, offset + begun.chunkBytes)
      await client.request("chunk", { uploadId, index, data: base64(chunk) })
      const progress = Math.round(Math.min(bytes.length, offset + chunk.length) / bytes.length * 100)
      await publishStatus(tab?.id, frameId, { operationId, state: "uploading", message: `正在保存到「${category}」…`, detail: `上传进度 ${progress}%`, progress })
    }
    return (await client.request("commit", { uploadId })).asset
  } catch (error) {
    if (uploadId) await client.request("cancel", { uploadId }).catch(() => undefined)
    throw error
  } finally {
    client.disconnect()
  }
}

function collectWithFeedback(info, tab, operationId, frameId) {
  return collectImage(info, tab, operationId, frameId).then(async (asset) => {
    await publishStatus(tab?.id, frameId, { operationId, state: "success", message: "已收藏到 Nivo Assets", detail: `${asset.name} · ${asset.category}` })
    return { ok: true, asset }
  }).catch(async (error) => {
    const message = error instanceof Error ? error.message : String(error)
    await publishStatus(tab?.id, frameId, { operationId, state: "error", message: "Nivo Assets 收藏失败", detail: message })
    return { ok: false, error: message }
  })
}

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId === MENU_ID) void collectWithFeedback(info, tab, crypto.randomUUID(), info.frameId)
})

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type !== "nivo-collect-image" || !sender.tab) return false
  const operationId = typeof message.operationId === "string" ? message.operationId.slice(0, 64) : crypto.randomUUID()
  void collectWithFeedback({ srcUrl: String(message.srcUrl || "").slice(0, 16384), pageUrl: String(message.pageUrl || "").slice(0, 16384) }, sender.tab, operationId, sender.frameId).then(sendResponse)
  return true
})
