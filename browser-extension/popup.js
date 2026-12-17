const state = document.querySelector("#service-state")
const repairPanel = document.querySelector("#repair-panel")
const libraryPanel = document.querySelector("#library-panel")
const categorySelect = document.querySelector("#category")
const message = document.querySelector("#message")
const shortcutCtrl = document.querySelector("#shortcut-ctrl")
const shortcutAlt = document.querySelector("#shortcut-alt")
const shortcutShift = document.querySelector("#shortcut-shift")
const shortcutState = document.querySelector("#shortcut-state")
const shortcutSaveButton = document.querySelector("#shortcut-save-button")
const shortcutTestButton = document.querySelector("#shortcut-test-button")

function setState(text, kind) {
  state.textContent = text
  state.className = `state ${kind}`
}

const normalizeShortcut = NivoShortcut.normalize

async function loadShortcutSettings() {
  const stored = await chrome.storage.local.get("shortcut")
  const shortcut = normalizeShortcut(stored.shortcut)
  shortcutCtrl.checked = shortcut.ctrl
  shortcutAlt.checked = shortcut.alt
  shortcutShift.checked = shortcut.shift
  await chrome.storage.local.set({ shortcut })
  shortcutState.textContent = "快捷组合已从浏览器存储读取"
  shortcutState.className = "shortcut-state ready"
}

async function saveShortcut() {
  message.textContent = ""
  if (!shortcutCtrl.checked && !shortcutAlt.checked && !shortcutShift.checked) {
    shortcutAlt.checked = true
    message.textContent = "至少选择一个修饰键，已恢复为 Alt。"
  }
  const shortcut = { version: 2, ctrl: shortcutCtrl.checked, alt: shortcutAlt.checked, shift: shortcutShift.checked }
  shortcutSaveButton.disabled = true
  try {
    await chrome.storage.local.set({ shortcut })
    const verified = normalizeShortcut((await chrome.storage.local.get("shortcut")).shortcut)
    if (verified.ctrl !== shortcut.ctrl || verified.alt !== shortcut.alt || verified.shift !== shortcut.shift) throw new Error("快捷配置写入后校验失败。")
    shortcutState.textContent = "已保存，所有已打开网页立即生效"
    shortcutState.className = "shortcut-state ready"
  } catch (error) {
    shortcutState.textContent = error instanceof Error ? error.message : String(error)
    shortcutState.className = "shortcut-state error"
  } finally {
    shortcutSaveButton.disabled = false
  }
}

async function initializeNative() {
  libraryPanel.hidden = true
  repairPanel.hidden = true
  if (NivoCapture.maintenance) {
    document.querySelector("#shortcut-panel").hidden = true
    setState(NivoCapture.message, "maintenance")
    return
  }
  let client
  try {
    client = new NivoNative.NativeClient()
    const status = await client.request("status")
    if (status.maintenance) { setState("桌面端版本仍停用收藏，请更新 Nivo Assets。", "maintenance"); return }
    if (!status.libraryConfigured) { setState("请先在 Nivo Assets 选择素材库。", "maintenance"); return }
    const library = await client.request("library")
    if (!library.configured) { setState("请先在 Nivo Assets 选择素材库。", "maintenance"); return }
    const {category} = await chrome.storage.local.get("category")
    categorySelect.replaceChildren(...library.categories.map((name) => new Option(name, name)))
    categorySelect.value = library.categories.includes(category) ? category : "未分类"
    if (category !== categorySelect.value) await chrome.storage.local.set({category:categorySelect.value})
    libraryPanel.hidden = false
    setState("已连接 Nivo Assets", "ready")
  } catch {
    setState("未连接 Nivo Assets", "error")
    repairPanel.hidden = false
  } finally { client?.disconnect() }
}

async function testCurrentPage() {
  shortcutTestButton.disabled = true
  shortcutState.className = "shortcut-state"
  shortcutState.textContent = "正在检查当前网页…"
  try {
    const [tab] = await chrome.tabs.query({active:true,currentWindow:true})
    if (!tab?.id || !/^https?:\/\//i.test(tab.url || "")) throw new Error("此页面不支持快捷收藏，请切到普通网页的图片上测试。")
    const ping = () => chrome.tabs.sendMessage(tab.id,{type:"nivo-shortcut-ping"},{frameId:0}).catch(() => null)
    let response = await ping()
    if (!response?.ready) {
      try {
        await chrome.scripting.executeScript({target:{tabId:tab.id},files:["shortcut.js","content-script.js"]})
      } catch { throw new Error("无法在此网页启动快捷收藏。请检查扩展的站点访问权限，或换一个普通网页测试。") }
      response = await ping()
    }
    if (!response?.ready) throw new Error("网页未响应，刷新此标签页后再检查。")
    const {ctrl,alt,shift} = response.shortcut
    const keys = [ctrl&&"Ctrl",alt&&"Alt",shift&&"Shift"].filter(Boolean).join("＋")
    shortcutState.textContent = `当前网页已就绪：在图片上按 ${keys}＋右键。`
    shortcutState.className = "shortcut-state ready"
  } catch (error) {
    shortcutState.textContent = error instanceof Error ? error.message : String(error)
    shortcutState.className = "shortcut-state error"
  } finally { shortcutTestButton.disabled = false }
}

categorySelect.addEventListener("change", () => void chrome.storage.local.set({ category: categorySelect.value }))
shortcutSaveButton.addEventListener("click", () => void saveShortcut())
shortcutTestButton.addEventListener("click", () => void testCurrentPage())
for (const control of [shortcutCtrl, shortcutAlt, shortcutShift]) control.addEventListener("change", () => void saveShortcut())

if (!NivoCapture.maintenance) void loadShortcutSettings()
void initializeNative()
