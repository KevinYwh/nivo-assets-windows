import { app, BrowserWindow, dialog, ipcMain, Menu, nativeTheme, net, protocol, safeStorage, screen, shell, Tray } from "electron"
import { existsSync, watch, type FSWatcher } from "node:fs"
import { fileURLToPath, pathToFileURL } from "node:url"
import { basename, dirname, extname, join, resolve } from "node:path"
import { createConnection } from "node:net"
import { createHash } from "node:crypto"
import Store from "electron-store"
import type { MultilingualProject } from "../shared/multilingual"
import type {AIRecognitionInput, AISettings} from "../shared/multilingual"
import {DeepSeekClient} from "./deepseek"
import {DeepSeekTranslationClient} from "./deepseekTranslation"
import {defaultBrandTranslationRules,validateBrandTranslationRules,type BrandTranslationRules} from "../shared/brandTranslation"
import {fetchBrandRulesRelease,DEFAULT_BRAND_RULES_URL} from "./brandRulesFeed"
import type {TranslationInput, TranslationPreferences} from "../shared/translation"
import { rangeResponse } from "./assetRange"
import {changePlugin,ensureAeClosed,inspectAePlugin,listAeTargets,pluginSource} from "./aePlugins"
import {downloadPluginMedia,fetchPluginPage,tryPluginMedia} from "./pluginPage"
import {mkdtemp,readdir,rm,rmdir} from "node:fs/promises"
import {tmpdir} from "node:os"
import {savePluginInfo,storePluginMedia} from "./library"
import type {AePluginInfo} from "../shared/types"
import { cachePathForAsset, commitImport, importAssetsDetailed, moveAssets, moveCategory, prepareImport, releaseAndRemoveCategory, removeAssets, renameAsset, renameCategory, reorderCategories, saveAssetMetadata, saveColorAsset, scanLibrary, setPinned } from "./library"
import { cancelLibraryTransfer, defaultLibraryPackageName, exportLibraryPackage, importLibraryPackage, inspectLibraryPackage } from "./libraryTransfer"
import { getSettings, migrateLegacySettings, updateSettings } from "./settings"
import { PythonBridge } from "./pythonBridge"
import { BatchExportController } from "./batchExport"
import { DEFAULT_TAG_PREFERENCES, migrateDefaultTagSuffix, validateTagPreferences, type TagPreferences } from "../shared/imageTags"
import type { ExportApp, ExportOptions, ExportPlan, ExportScan } from "../shared/batchExport"
import { cancelUpdateDownload, checkForUpdates, downloadAndInstallUpdate } from "./updater"
import type { CategoryMovePayload, ImportDecision, ImportPlan, UpdateInfo } from "../shared/types"
import { deferUpdateReminder, getUpdateReminderState } from "./updateReminder"
import {
  NativeCaptureHost, isAllowedNativeOrigin, nativeOriginFromArgs, nativePipeFromArgs,
  runNativeMessagingHost, runNativeMessagingTransport
} from "./nativeMessaging"
import {
  getBrowserIntegrationStatus, openBrowserExtensionFolder, openExtensionManager,
  recordNativeActivity, repairBrowserIntegration
} from "./nativeIntegration"
import type { AppSettings, BackendRequest, MovePayload, PinPayload, RenamePayload, SaveAssetMetadataPayload, SaveColorPayload, StartupSettings } from "../shared/types"

const currentDirectory = dirname(fileURLToPath(import.meta.url))
const bridge = new PythonBridge()
if (process.env.ELECTRON_RENDERER_URL) bridge.watchDevelopmentSources()
const batchExportController = new BatchExportController()
const batchExportPlans = new Map<string, ExportPlan>()
const tagStore = new Store<{preferences: TagPreferences; suffixDefaultVersion: number}>({name: "nivo-image-tags", defaults: {preferences: DEFAULT_TAG_PREFERENCES, suffixDefaultVersion: 0}})
if (tagStore.get("suffixDefaultVersion") < 1) {
  tagStore.set("preferences", migrateDefaultTagSuffix(tagStore.get("preferences")))
  tagStore.set("suffixDefaultVersion", 1)
}
type ExportPreferences = Pick<ExportOptions, "scope" | "format" | "directory" | "appendLanguage" | "languageFolders">
const exportStore = new Store<{preferences: ExportPreferences}>({name: "nivo-batch-export", defaults: {preferences: {scope: "languages", format: "jpg", directory: "", appendLanguage: false, languageFolders: true}}})
const multilingualProjects = new Store<{ projects: Record<string, MultilingualProject> }>({name: "nivo-multilingual-projects", defaults: {projects: {}}})
const aiStore = new Store<{cipher:string;enabled:boolean;consent:boolean}>({name:"nivo-deepseek",defaults:{cipher:"",enabled:false,consent:false}})
let sessionAIKey=""
function aiKey():string {
  if(sessionAIKey)return sessionAIKey
  try{return aiStore.get("cipher")&&safeStorage.isEncryptionAvailable()?safeStorage.decryptString(Buffer.from(aiStore.get("cipher"),"base64")):""}catch{return ""}
}
function aiStatus():AISettings {const configured=Boolean(aiKey());return {configured,enabled:configured&&aiStore.get("enabled")&&aiStore.get("consent"),consent:aiStore.get("consent"),persistent:Boolean(aiStore.get("cipher"))&&safeStorage.isEncryptionAvailable(),model:"deepseek-flash"}}
const deepseek=new DeepSeekClient(aiKey)
const translationStore = new Store<{preferences: TranslationPreferences; cache: Record<string, unknown>}>({
  name: "nivo-translation",
  defaults: {preferences: {targetLanguages: ["DE", "ES", "FR", "IT", "NL", "PT"], protectedTerms: []}, cache: {}}
})
const brandRulesStore=new Store<{rules:BrandTranslationRules}>({name:"nivo-translation-brand",defaults:{rules:defaultBrandTranslationRules()}})
function brandTranslationRules():BrandTranslationRules {return validateBrandTranslationRules(brandRulesStore.get("rules"))}
const translationCache = {...translationStore.get("cache")}
let translationCacheTimer: ReturnType<typeof setTimeout> | undefined
function flushTranslationCache(): void {
  if (translationCacheTimer) clearTimeout(translationCacheTimer)
  translationCacheTimer = undefined
  while (Object.keys(translationCache).length > 2048 || Buffer.byteLength(JSON.stringify(translationCache), "utf8") > 4_000_000) {
    const oldest = Object.keys(translationCache)[0]
    if (!oldest) break
    delete translationCache[oldest]
  }
  try {translationStore.set("cache", translationCache)} catch {/* A local cache failure must not discard valid translations. */}
}
const translationClient = new DeepSeekTranslationClient(aiKey, fetch, {
  get: (key) => translationCache[key],
  set: (key, value) => {
    // Translation text stays local; never include credentials or PSD paths.
    if (typeof value !== "string" && (!value || typeof value !== "object" || typeof (value as {text?:unknown}).text !== "string")) return
    if (JSON.stringify(value).length > 40_000) return
    translationCache[key] = value
    while (Object.keys(translationCache).length > 2048) {
      delete translationCache[Object.keys(translationCache)[0]]
    }
    // Batch disk writes instead of serializing the entire cache per layer.
    if (!translationCacheTimer) {
      translationCacheTimer = setTimeout(flushTranslationCache, 500)
      translationCacheTimer.unref?.()
    }
  }
},brandTranslationRules)
app.on("before-quit", () => {if (translationCacheTimer) flushTranslationCache()})
let mainWindow: BrowserWindow | null = null
let tray: Tray | null = null
let quitting = false
let libraryWatcher: FSWatcher | null = null
let libraryChangeTimer: NodeJS.Timeout | null = null
const startupHiddenArg = "--startup-hidden"

app.setName("Nivo Assets")
app.setAppUserModelId("Nivo.Assets.Electron")

function getStartupSettings(): StartupSettings {
  if (process.platform !== "win32") return { supported: false, enabled: false, openAtLogin: false }
  const settings = app.getLoginItemSettings({ args: [startupHiddenArg] })
  return { supported: true, enabled: Boolean(settings.openAtLogin), openAtLogin: Boolean(settings.openAtLogin) }
}

function setStartupSettings(enabled: boolean): StartupSettings {
  if (process.platform !== "win32") {
    return { supported: false, enabled: false, openAtLogin: false, ok: false, error: "开机启动仅支持 Windows 桌面版。" }
  }
  app.setLoginItemSettings({ openAtLogin: Boolean(enabled), path: process.execPath, args: enabled ? [startupHiddenArg] : [] })
  return { ...getStartupSettings(), ok: true }
}

function resourcePath(name: string): string {
  return resolve(app.getAppPath(), "resources", name)
}

protocol.registerSchemesAsPrivileged([
  { scheme: "nivo-asset", privileges: { secure: true, standard: true, supportFetchAPI: true, stream: true } }
])

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1534,
    height: 898,
    minWidth: 960,
    minHeight: 640,
    show: true,
    autoHideMenuBar: true,
    frame: false,
    backgroundColor: nativeTheme.shouldUseDarkColors ? "#0f1012" : "#e9eaed",
    icon: resourcePath("NivoAssets_AppIcon.ico"),
    title: "Nivo Assets",
    webPreferences: {
      preload: join(currentDirectory, "../preload/index.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })

  mainWindow.webContents.on("did-fail-load", (_event, code, description, url) => {
    console.error("Renderer load failed", { code, description, url })
  })
  mainWindow.webContents.on("console-message", (_event, level, message, line, sourceId) => {
    if (level >= 2) console.error("Renderer console", { level, message, line, sourceId })
  })
  mainWindow.webContents.on("preload-error", (_event, preloadPath, error) => {
    console.error("Preload failed", { preloadPath, error })
  })
  const publishMaximizedState = (): void => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send("window:maximizedChanged", mainWindow.isMaximized())
  }
  mainWindow.on("maximize", publishMaximizedState)
  mainWindow.on("unmaximize", publishMaximizedState)
  mainWindow.on("closed", () => { mainWindow = null })
  if (process.env.ELECTRON_RENDERER_URL) mainWindow.loadURL(process.env.ELECTRON_RENDERER_URL)
  else mainWindow.loadFile(join(currentDirectory, "../renderer/index.html"))
}

function showMainWindow(): void {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow()
    return
  }
  if (mainWindow.isMinimized()) mainWindow.restore()
  mainWindow.show()
  mainWindow.focus()
}

function createTray(): void {
  if (tray) return
  tray = new Tray(resourcePath("NivoAssets_AppIcon.ico"))
  tray.setToolTip("Nivo Assets")
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: "打开 Nivo Assets", click: showMainWindow },
    { type: "separator" },
    {
      label: "退出",
      click: () => {
        quitting = true
        app.quit()
      }
    }
  ]))
  tray.on("click", showMainWindow)
}

function watchLibrary(): void {
  libraryWatcher?.close()
  libraryWatcher = null
  const root = getSettings().libraryPath
  if (!root || !existsSync(root)) return
  try {
    libraryWatcher = watch(root, { recursive: true }, (_eventType, filename) => {
      const changedPath = String(filename || "").replace(/\\/g, "/")
      if (changedPath === ".nivo" || changedPath.startsWith(".nivo/")) return
      if (libraryChangeTimer) clearTimeout(libraryChangeTimer)
      libraryChangeTimer = setTimeout(() => mainWindow?.webContents.send("library:changed"), 350)
    })
  } catch (error) {
    console.error("Library watcher failed", error)
  }
}

async function withLibraryMutation<T>(operation: () => Promise<T>): Promise<T> {
  libraryWatcher?.close()
  libraryWatcher = null
  if (libraryChangeTimer) clearTimeout(libraryChangeTimer)
  try {
    return await operation()
  } finally {
    watchLibrary()
  }
}

function registerIpc(): void {
  ipcMain.handle("settings:get", () => getSettings())
  ipcMain.handle("settings:update", (_event, patch: Partial<AppSettings>) => {
    const result = updateSettings(patch)
    if (patch.libraryPath !== undefined) watchLibrary()
    return result
  })
  ipcMain.handle("window:setAlwaysOnTop", (_event, value: boolean) => {
    mainWindow?.setAlwaysOnTop(value)
    return mainWindow?.isAlwaysOnTop() ?? false
  })
  ipcMain.handle("window:minimize", (event) => {
    BrowserWindow.fromWebContents(event.sender)?.minimize()
  })
  ipcMain.handle("window:toggleMaximize", (event) => {
    const window = BrowserWindow.fromWebContents(event.sender)
    if (!window) return false
    if (window.isMaximized()) window.unmaximize()
    else window.maximize()
    return window.isMaximized()
  })
  ipcMain.handle("window:isMaximized", (event) => BrowserWindow.fromWebContents(event.sender)?.isMaximized() ?? false)
  ipcMain.handle("window:close", (event) => {
    BrowserWindow.fromWebContents(event.sender)?.close()
  })
  ipcMain.handle("window:ensureSize", (_event, requestedWidth: number, requestedHeight: number) => {
    if (!mainWindow || mainWindow.isDestroyed()) return { width: 0, height: 0 }
    const current = mainWindow.getBounds()
    if (mainWindow.isMaximized() || mainWindow.isFullScreen()) return { width: current.width, height: current.height }
    const workArea = screen.getDisplayMatching(current).workArea
    const width = Math.min(workArea.width, Math.max(current.width, Math.round(Number(requestedWidth) || current.width)))
    const height = Math.min(workArea.height, Math.max(current.height, Math.round(Number(requestedHeight) || current.height)))
    if (width !== current.width || height !== current.height) {
      const centerX = current.x + current.width / 2
      const centerY = current.y + current.height / 2
      const x = Math.max(workArea.x, Math.min(Math.round(centerX - width / 2), workArea.x + workArea.width - width))
      const y = Math.max(workArea.y, Math.min(Math.round(centerY - height / 2), workArea.y + workArea.height - height))
      mainWindow.setBounds({ x, y, width, height })
    }
    return { width, height }
  })
  ipcMain.handle("window:setTitleBarTheme", (_event, theme: "light" | "dark") => {
    mainWindow?.setBackgroundColor(theme === "dark" ? "#0f1012" : "#e9eaed")
  })
  ipcMain.handle("app:get-startup-settings", () => getStartupSettings())
  ipcMain.handle("app:set-startup-settings", (_event, enabled: boolean) => setStartupSettings(enabled))
  ipcMain.handle("app:get-version", () => app.getVersion())
  ipcMain.handle("system:darkMode", () => nativeTheme.shouldUseDarkColors)
  ipcMain.handle("system:openExternal", (_event, value: string) => {
    const url = new URL(value)
    if (!["http:", "https:"].includes(url.protocol)) throw new Error("来源链接无效。")
    return shell.openExternal(url.toString())
  })
  ipcMain.handle("library:choose", async () => {
    const result = await dialog.showOpenDialog(mainWindow!, { properties: ["openDirectory", "createDirectory"] })
    return result.canceled ? "" : result.filePaths[0]
  })
  ipcMain.handle("library:scan", (_event, root?: string) => scanLibrary(root || getSettings().libraryPath))
  ipcMain.handle("library:import", async (_event, root: string, category: string, paths?: string[]) => {
    let sources = paths ?? []
    if (!sources.length) {
      const result = await dialog.showOpenDialog(mainWindow!, { properties: ["openFile", "multiSelections"] })
      if (result.canceled) return { state: await scanLibrary(root), imported: [], skipped: [], failures: [] }
      sources = result.filePaths
    }
    return importAssetsDetailed(root, category, sources)
  })
  ipcMain.handle("library:prepareImport", async (_event, root: string, category: string, paths?: string[]) => {
    let sources = paths ?? []
    if (!sources.length) {
      const result = await dialog.showOpenDialog(mainWindow!, { properties: ["openFile", "multiSelections"] })
      if (result.canceled) return null
      sources = result.filePaths
    }
    return prepareImport(root, category, sources)
  })
  ipcMain.handle("library:commitImport", (_event, root: string, plan: ImportPlan, decisions: ImportDecision[]) =>
    withLibraryMutation(() => commitImport(root, plan, decisions)))
  ipcMain.handle("library:exportPackage", async (event, root: string) => {
    if (!root) throw new Error("请先选择素材库。")
    const result = await dialog.showSaveDialog(mainWindow!, {
      title: "导出素材库",
      defaultPath: join(app.getPath("documents"), defaultLibraryPackageName(root)),
      filters: [{ name: "Nivo Assets 素材库", extensions: ["nivo-library"] }]
    })
    if (result.canceled || !result.filePath) return null
    return exportLibraryPackage(root, result.filePath, app.getVersion(), (progress) => {
      if (!event.sender.isDestroyed()) event.sender.send("library:transferProgress", progress)
    })
  })
  ipcMain.handle("library:inspectPackage", async (_event, requestedPath?: string) => {
    let packagePath = requestedPath || ""
    if (!packagePath) {
      const result = await dialog.showOpenDialog(mainWindow!, {
        title: "选择素材库迁移包",
        properties: ["openFile"],
        filters: [{ name: "Nivo Assets 素材库", extensions: ["nivo-library"] }]
      })
      if (result.canceled || !result.filePaths[0]) return null
      packagePath = result.filePaths[0]
    }
    return inspectLibraryPackage(packagePath)
  })
  ipcMain.handle("library:importPackage", async (event, packagePath: string, requestedParent?: string) => {
    if (!packagePath) throw new Error("请先选择素材库迁移包。")
    let destinationParent = requestedParent || ""
    if (!destinationParent) {
      const result = await dialog.showOpenDialog(mainWindow!, {
        title: "选择素材库保存位置",
        properties: ["openDirectory", "createDirectory"]
      })
      if (result.canceled || !result.filePaths[0]) return null
      destinationParent = result.filePaths[0]
    }
    libraryWatcher?.close()
    libraryWatcher = null
    if (libraryChangeTimer) clearTimeout(libraryChangeTimer)
    try {
      const imported = await importLibraryPackage(packagePath, destinationParent, (progress) => {
        if (!event.sender.isDestroyed()) event.sender.send("library:transferProgress", progress)
      })
      updateSettings({ libraryPath: imported.path })
      watchLibrary()
      if (!event.sender.isDestroyed()) event.sender.send("library:changed")
      return imported
    } catch (error) {
      watchLibrary()
      throw error
    }
  })
  ipcMain.handle("library:cancelTransfer", () => cancelLibraryTransfer())
  ipcMain.handle("library:move", async (_event, root: string, payload: MovePayload) => {
    if (payload.paths.some((path) => [".mp4", ".mov", ".avi", ".webm"].includes(extname(path).toLowerCase()))) {
      // OpenCV thumbnail/inspection jobs live in the Python backend and can
      // retain a Windows file handle after the renderer has released <video>.
      // Wait for that process to exit before renaming the video on disk.
      await bridge.stop()
    }
    return withLibraryMutation(() => moveAssets(root, payload))
  })
  ipcMain.handle("library:rename", (_event, root: string, payload: RenamePayload) =>
    withLibraryMutation(() => renameAsset(root, payload)))
  ipcMain.handle("library:pin", (_event, root: string, payload: PinPayload) => setPinned(root, payload))
  ipcMain.handle("library:setMetadata", (_event, root: string, payload: SaveAssetMetadataPayload) =>
    withLibraryMutation(() => saveAssetMetadata(root, payload)))
  ipcMain.handle("library:remove", (_event, root: string, paths: string[]) =>
    withLibraryMutation(async()=>{
      const plugins=paths.filter(path=>extname(path).toLowerCase()===".aex")
      if(plugins.length){
        const targets=await listAeTargets()
        for(const path of plugins){
          const source=await pluginSource(root,path)
          for(const target of targets)if((await inspectAePlugin(target.path,source)).state==="active")throw new Error("请先停用已部署的 AE 插件，再移除素材库原件。")
        }
      }
      return removeAssets(root, paths, (path) => shell.trashItem(path))
    }))
  ipcMain.handle("library:categoryRename", (_event, root: string, oldName: string, newName: string) =>
    withLibraryMutation(() => renameCategory(root, oldName, newName)))
  ipcMain.handle("library:categoryMove", (_event, root: string, payload: CategoryMovePayload) =>
    withLibraryMutation(() => moveCategory(root, payload)))
  ipcMain.handle("library:categoryRemove", async (_event, root: string, category: string) => {
    if (!category || category === "全部" || category === "未分类") throw new Error("该分类不能删除。")
    return withLibraryMutation(() => releaseAndRemoveCategory(root, category, (path) => shell.trashItem(path)))
  })
  ipcMain.handle("library:categoryReorder", (_event, root: string, categories: string[]) => reorderCategories(root, categories))
  ipcMain.handle("library:saveColor", (_event, root: string, payload: SaveColorPayload) => saveColorAsset(root, payload))
  ipcMain.handle("library:open", async (_event, path: string) => {
    if(extname(path).toLowerCase()===".aex"){shell.showItemInFolder(path);return}
    const error = await shell.openPath(path)
    if (error) throw new Error(error)
  })
  const getPluginSource=(root:string,path:string)=>{
    if(!root||resolve(root)!==resolve(getSettings().libraryPath))throw new Error("素材库已切换。")
    return pluginSource(root,path)
  }
  ipcMain.handle("aePlugins:inspect",async(_event,root:string,path:string)=>{
    const source=await getPluginSource(root,path)
    return Promise.all((await listAeTargets()).map(async row=>({...row,state:(await inspectAePlugin(row.path,source)).state})))
  })
  ipcMain.handle("aePlugins:change",(_event,root:string,path:string,id:string,enable:boolean)=>withLibraryMutation(async()=>{
    if(typeof enable!=="boolean")throw new Error("插件操作无效。")
    const source=await getPluginSource(root,path),target=(await listAeTargets()).find(row=>row.id===id)
    if(!target)throw new Error("未找到对应 AE 版本的插件目录。")
    await ensureAeClosed()
    try{await changePlugin(target.path,source,enable)}catch(error){
      if(["EACCES","EPERM"].includes((error as NodeJS.ErrnoException).code||""))throw new Error("AE 插件目录没有写入权限，或文件正在使用。请关闭 AE，必要时以管理员身份启动 Assets 后再试。")
      throw error
    }
  }))
  ipcMain.handle("aePlugins:fetchPage",(_event,url:string)=>fetchPluginPage(url))
  ipcMain.handle("aePlugins:downloadMedia",async(_event,root:string,path:string,video:boolean,alternates?:string[])=>{
    const source=await getPluginSource(root,path)
    const initial=(await scanLibrary(root)).assets.find(row=>row.path===path)?.plugin
    const url=video?initial?.video:initial?.image
    if(!url)throw new Error("请先保存宣传图或视频链接。")
    const stage=await mkdtemp(join(tmpdir(),"nivo-plugin-media-"))
    try{
      const {file,url:loadedUrl}=await tryPluginMedia([url,...(Array.isArray(alternates)?alternates.slice(0,5):[])],(candidate,attempt,deadline)=>downloadPluginMedia(candidate,stage,video,attempt,deadline))
      return await withLibraryMutation(async()=>{
        await getPluginSource(root,source)
        const current=(await scanLibrary(root)).assets.find(row=>row.path===path)?.plugin
        if(!current||(video?current.video:current.image)!==url)throw new Error("插件资料已变化，请重新抓取。")
        const {kind,name}=await storePluginMedia(root,file)
        return savePluginInfo(root,source,{...current,[kind]:loadedUrl,media:{...current.media,[kind]:name}})
      })
    }finally{
      for(const file of await readdir(stage))await rm(join(stage,file),{force:true}).catch(()=>{})
      await rmdir(stage).catch(()=>{})
    }
  })
  ipcMain.handle("aePlugins:save",(_event,root:string,path:string,info:AePluginInfo)=>withLibraryMutation(async()=>{
    await getPluginSource(root,path);return savePluginInfo(root,path,{...info,media:undefined})
  }))
  ipcMain.handle("aePlugins:attach",async(_event,root:string,path:string)=>{
    await getPluginSource(root,path)
    const extensions=["png","jpg","jpeg","webp","gif","mp4","mov","webm"]
    const result=await dialog.showOpenDialog({title:"选择插件宣传图或视频（替换同类附件）",properties:["openFile"],filters:[{name:"宣传图或视频",extensions}]})
    if(result.canceled||!result.filePaths.length)return null
    return withLibraryMutation(async()=>{
      await getPluginSource(root,path)
      const library=await scanLibrary(root),asset=library.assets.find(row=>row.path===path)
      if(!asset)throw new Error("插件已移动，请重新选择。")
      const info:AePluginInfo=asset.plugin||{title:"",description:"",productUrl:"",downloadUrl:"",image:"",video:"",attachments:[]}
      const {kind,name}=await storePluginMedia(root,result.filePaths[0])
      return savePluginInfo(root,path,{...info,media:{...info.media,[kind]:name}})
    })
  })
  ipcMain.handle("library:reveal", (_event, path: string) => shell.showItemInFolder(path))
  ipcMain.handle("library:startDrag", (event, paths: string[]) => {
    if (!Array.isArray(paths)) return
    const files = [...new Set(paths.filter((path) => typeof path === "string" && existsSync(path)))]
    if (!files.length) return
    try {
      event.sender.startDrag({
        file: files[0],
        files,
        icon: resourcePath("NivoAssets_AppIcon.ico")
      })
    } catch (error) {
      console.error("Native asset drag failed", error)
      throw error
    }
  })
  ipcMain.handle("multilingual:chooseWorkbook", async () => {
    const options: Electron.OpenDialogOptions = {title: "选择多语种需求表", properties: ["openFile"], filters: [{name: "Excel 工作簿", extensions: ["xlsx"]}]}
    const result = await (mainWindow ? dialog.showOpenDialog(mainWindow, options) : dialog.showOpenDialog(options))
    return result.canceled ? "" : result.filePaths[0] || ""
  })
  ipcMain.handle("batchExport:scan", (_event, app: ExportApp, tokens: string[] = []) => batchExportController.exclusive(() => bridge.request<ExportScan>({method: "batchExport.scan", params: {app, tokens}})))
  ipcMain.handle("batchExport:prepare", async (_event, scanId: string, options: ExportOptions) => batchExportController.exclusive(async () => {
    if(options.tagging&&(!Array.isArray(options.tagging.boardIds)||options.tagging.boardIds.some(id=>!Number.isInteger(id))))throw new Error("标签画板选择无效。")
    const preset = options.tagging ? tagStore.get("preferences").presets.find(item => item.id === options.tagging!.presetId) : undefined
    if (options.tagging?.boardIds.length && !preset) throw new Error("标签预设已删除，请重新选择。")
    const resolvedOptions = {...options, tagging: options.tagging ? {boardIds: options.tagging.boardIds, keywords: preset?.keywords || []} : undefined}
    const plan = await bridge.request<ExportPlan>({method: "batchExport.prepare", params: {scanId, options: resolvedOptions}})
    while (batchExportPlans.size >= 10) batchExportPlans.delete(batchExportPlans.keys().next().value!)
    batchExportPlans.set(plan.planId, plan)
    exportStore.set("preferences", {scope: options.scope, format: options.format, directory: options.directory, appendLanguage: options.appendLanguage === true, languageFolders: options.languageFolders !== false})
    return plan
  }))
  ipcMain.handle("batchExport:execute", async (event, planId: string, overwrite: boolean) => {
    const plan = batchExportPlans.get(planId)
    if (!plan) throw new Error("导出预检已过期，请重新预检。")
    if (plan.conflicts.length && overwrite !== true) throw new Error("请先确认覆盖同名图片。")
    const result = await batchExportController.execute(plan, index => bridge.request<{path: string}>({method: "batchExport.item", params: {planId, index, overwrite: overwrite === true}}), value => {
      if (!event.sender.isDestroyed()) event.sender.send("batchExport:progress", value)
    })
    batchExportPlans.delete(planId)
    return result
  })
  ipcMain.handle("batchExport:cancel", () => batchExportController.cancel())
  ipcMain.handle("batchExport:loadPreferences", () => exportStore.get("preferences"))
  ipcMain.handle("imageTags:getPreferences", () => tagStore.get("preferences"))
  ipcMain.handle("imageTags:savePreferences", (_event, value: TagPreferences) => {
    const preferences = validateTagPreferences(value)
    tagStore.set("preferences", preferences)
    for (const window of BrowserWindow.getAllWindows()) if (!window.webContents.isDestroyed()) window.webContents.send("imageTags:changed", preferences)
    return preferences
  })
  ipcMain.handle("batchExport:savePreferences", (_event, value: ExportPreferences) => {
    if (!value || !["languages", "all", "selected"].includes(value.scope) || !["jpg", "png"].includes(value.format) || typeof value.directory !== "string" || value.directory.length > 32000) throw new Error("导出偏好无效。")
    if ((value.appendLanguage !== undefined && typeof value.appendLanguage !== "boolean") || (value.languageFolders !== undefined && typeof value.languageFolders !== "boolean")) throw new Error("文件命名或语种文件夹选项无效。")
    exportStore.set("preferences", {scope: value.scope, format: value.format, directory: value.directory, appendLanguage: value.appendLanguage === true, languageFolders: value.languageFolders !== false})
  })
  ipcMain.handle("batchExport:chooseDirectory", async () => {
    const options: Electron.OpenDialogOptions = {title: "选择批量导出文件夹", properties: ["openDirectory", "createDirectory"]}
    const result = await (mainWindow ? dialog.showOpenDialog(mainWindow, options) : dialog.showOpenDialog(options))
    return result.canceled ? "" : result.filePaths[0] || ""
  })
  ipcMain.handle("multilingual:aiStatus",()=>aiStatus())
  ipcMain.handle("multilingual:aiConfigure",(_event,patch:{key?:string;enabled?:boolean;consent?:boolean;clear?:boolean})=>{
    if(patch.clear){sessionAIKey="";aiStore.set({cipher:"",enabled:false,consent:false});return aiStatus()}
    if(patch.key!==undefined){
      const key=patch.key.trim();if(key.length<8||key.length>256||/[\r\n]/.test(key))throw new Error("密钥格式无效")
      if(safeStorage.isEncryptionAvailable()){aiStore.set("cipher",safeStorage.encryptString(key).toString("base64"));sessionAIKey=""}
      else {sessionAIKey=key;aiStore.set("cipher","")}
    }
    if(patch.consent!==undefined){aiStore.set("consent",patch.consent);if(!patch.consent)aiStore.set("enabled",false)}
    if(patch.enabled!==undefined){if(patch.enabled&&(!aiKey()||!aiStore.get("consent")))throw new Error("请先配置密钥并确认文案外发与计费说明");aiStore.set("enabled",patch.enabled)}
    return aiStatus()
  })
  ipcMain.handle("multilingual:aiTest",()=>deepseek.test())
  ipcMain.handle("multilingual:aiRecognize",(event,input:AIRecognitionInput)=>{
    if(!aiStatus().enabled||!aiStatus().consent)throw new Error("AI 辅助识别未启用")
    return deepseek.recognize(input,progress=>{if(!event.sender.isDestroyed())event.sender.send("multilingual:aiProgress",progress)})
  })
  ipcMain.handle("multilingual:aiCancel",(_event,jobId:string)=>deepseek.cancel(jobId))
  ipcMain.handle("translation:translate", async (event, input: TranslationInput) => {
    if (batchExportController.busy) throw new Error("批量导出正在处理，请稍后再生成。")
    if (!aiStatus().enabled || !aiStatus().consent) throw new Error("请先在设置 → AI 服务启用 DeepSeek，并确认文案外发与计费说明")
    const app = input?.scan?.app ?? "PS"
    if (app !== "PS" && app !== "AI") throw new Error("Adobe 应用无效；尚未发送翻译请求")
    const context = await bridge.request<{documentId: number; path: string}>({method: "multilingual.context", params: {app}})
    if (!input?.scan || context.documentId !== input.scan.documentId || context.path !== input.scan.path) throw new Error("当前 Adobe 文档已切换，请重新扫描；尚未发送翻译请求")
    return translationClient.translate(input, progress => {
      if (!event.sender.isDestroyed()) event.sender.send("translation:progress", progress)
    })
  })
  ipcMain.handle("translation:cancel", (_event, jobId: string) => translationClient.cancel(jobId))
  ipcMain.handle("translation:loadBrandRules",()=>brandTranslationRules())
  ipcMain.handle("translation:defaultBrandRules",()=>defaultBrandTranslationRules())
  ipcMain.handle("translation:checkBrandRules",()=>{
    const endpoint=process.env.NIVO_BRAND_RULES_URL?.trim()||DEFAULT_BRAND_RULES_URL
    if (!endpoint) throw new Error("未配置品牌规则地址，请设置 NIVO_BRAND_RULES_URL")
    return fetchBrandRulesRelease(endpoint)
  })
  ipcMain.handle("translation:saveBrandRules",(_event,value:unknown)=>{
    if(translationClient.busy)throw new Error("翻译正在进行，请等待完成或取消后再保存规则")
    const rules=validateBrandTranslationRules(value)
    brandRulesStore.set("rules",rules)
    for(const window of BrowserWindow.getAllWindows())if(!window.isDestroyed())window.webContents.send("translation:brandRulesChanged")
    return rules
  })
  ipcMain.handle("translation:loadPreferences", () => translationStore.get("preferences"))
  ipcMain.handle("translation:savePreferences", (_event, preferences: TranslationPreferences) => {
    if (!preferences || !Array.isArray(preferences.targetLanguages) || !Array.isArray(preferences.protectedTerms)) throw new Error("翻译设置格式无效")
    const targetLanguages = [...new Set(preferences.targetLanguages)]
    const protectedTerms = [...new Set(preferences.protectedTerms.map(term => typeof term === "string" ? term.trim() : ""))].filter(Boolean)
    if (targetLanguages.length > 18 || targetLanguages.some(code => typeof code !== "string" || !/^[A-Z]{2}(?:-[A-Z]{2})?$/.test(code) || code === "EN") || protectedTerms.length > 100 || protectedTerms.some(term => term.length > 200)) throw new Error("翻译语种或保护词超过允许范围")
    if(preferences.app!==undefined&&preferences.app!=="PS"&&preferences.app!=="AI")throw new Error("Adobe 应用无效")
    translationStore.set("preferences", {targetLanguages, protectedTerms,...(preferences.app?{app:preferences.app}:{})})
  })
  const projectKey = (path: string) => createHash("sha256").update(resolve(path).toLowerCase()).digest("hex")
  ipcMain.handle("multilingual:loadProject", (_event, path: string) => path ? multilingualProjects.get("projects")[projectKey(path)] || null : null)
  ipcMain.handle("multilingual:saveProject", (_event, path: string, project: MultilingualProject) => {
    if (!path) return
    multilingualProjects.set("projects", {...multilingualProjects.get("projects"), [projectKey(path)]: project})
  })
  ipcMain.handle("automaticTag:chooseImages", async () => {
    const options: Electron.OpenDialogOptions = {
      title: "选择需要自动标签的图片",
      properties: ["openFile", "multiSelections"],
      filters: [
        { name: "图片文件", extensions: ["jpg", "jpeg", "png", "webp", "bmp", "gif", "tif", "tiff", "psd", "psb"] },
        { name: "所有文件", extensions: ["*"] }
      ]
    }
    const result = await (mainWindow ? dialog.showOpenDialog(mainWindow, options) : dialog.showOpenDialog(options))
    return result.canceled ? [] : result.filePaths
  })
  ipcMain.handle("automaticTag:chooseOutputDirectory", async () => {
    const options: Electron.OpenDialogOptions = {
      title: "选择 JPG 输出位置",
      properties: ["openDirectory", "createDirectory"]
    }
    const result = await (mainWindow ? dialog.showOpenDialog(mainWindow, options) : dialog.showOpenDialog(options))
    return result.canceled ? "" : result.filePaths[0] ?? ""
  })
  ipcMain.handle("automaticTag:createPreview", async (_event, path: string) => {
    if (!path || !existsSync(path)) throw new Error("图片文件不存在。")
    const digest = createHash("sha256").update(path).digest("hex")
    const output = join(app.getPath("temp"), "NivoAssets", "auto-tag-previews", `${digest}.png`)
    const result = await bridge.request<{ path: string }>({
      method: "thumbnail.generate",
      params: { path, output, size: 360 }
    })
    return result.path
  })

  ipcMain.handle("backend:request", (_event, request: Omit<BackendRequest, "id">) => {
    if (request.method.startsWith("batchExport.")) throw new Error("请使用专用批量导出接口。")
    if (batchExportController.busy && /^(multilingual\.|photoshop\.|illustrator\.|adobe\.)/.test(request.method)) throw new Error("批量导出正在处理，不能同时生成或切换文档。")
    if (request.method !== "thumbnail.generate" && request.method !== "palette.extract") return bridge.request(request)
    const root = getSettings().libraryPath
    const params = request.params && typeof request.params === "object" ? request.params as Record<string, unknown> : {}
    const assetPath = typeof params.path === "string" ? params.path : ""
    if (!root || !assetPath) return bridge.request(request)
    const output = cachePathForAsset(root, assetPath, request.method === "thumbnail.generate" ? (params.videoPoster === true ? "video-poster" : "thumbnail") : "palette")
    return bridge.request({ ...request, params: { ...params, output } })
  })
  ipcMain.handle("updater:check", () => checkForUpdates())
  ipcMain.handle("updater:install", (event, update: UpdateInfo) => downloadAndInstallUpdate(update, (progress) => {
    if (!event.sender.isDestroyed()) event.sender.send("updater:progress", progress)
  }))
  ipcMain.handle("updater:cancel", () => cancelUpdateDownload())
  ipcMain.handle("updater:reminderState", () => getUpdateReminderState(app.getPath("userData")))
  ipcMain.handle("updater:defer", (_event, version: string) => deferUpdateReminder(app.getPath("userData"), version))
  ipcMain.handle("browserIntegration:status", () => getBrowserIntegrationStatus())
  ipcMain.handle("browserIntegration:repair", () => repairBrowserIntegration())
  ipcMain.handle("browserIntegration:openExtensionFolder", () => openBrowserExtensionFolder())
  ipcMain.handle("browserIntegration:openManager", (_event, browser: "chrome" | "edge") => openExtensionManager(browser))
}

const nativeOrigin = nativeOriginFromArgs(process.argv)
const nativePipe = nativePipeFromArgs(process.argv)
if (nativeOrigin) {
  app.whenReady().then(async () => {
    if (!isAllowedNativeOrigin(nativeOrigin)) throw new Error("此扩展无权连接 Nivo Assets。")
    await migrateLegacySettings()
    const host = new NativeCaptureHost({
      getLibraryRoot: () => process.env.NIVO_NATIVE_LIBRARY_PATH || getSettings().libraryPath,
      onActivity: () => void recordNativeActivity().catch(() => undefined),
      maintenance: true
    })
    if (nativePipe) {
      const socket = createConnection(`\\\\.\\pipe\\${nativePipe}`)
      await new Promise<void>((resolveConnection, reject) => {
        socket.once("connect", resolveConnection)
        socket.once("error", reject)
      })
      await runNativeMessagingTransport(host, socket, socket)
    } else {
      await runNativeMessagingHost(host)
    }
    app.quit()
  }).catch((error) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`)
    app.exit(1)
  })
} else {
  const hasLock = app.requestSingleInstanceLock()
  if (!hasLock) app.quit()
  else {
  Menu.setApplicationMenu(null)
  app.on("second-instance", (_event, argv) => {
    createTray()
    if (!argv.includes(startupHiddenArg)) showMainWindow()
  })

  app.whenReady().then(async () => {
    protocol.handle("nivo-asset", async (request) => {
      try {
        const url = new URL(request.url)
        let path = decodeURIComponent(`${url.hostname === "local" ? "" : url.hostname}${url.pathname}`)
        if (/^\/[A-Za-z]:[\\/]/.test(path)) path = path.slice(1)
        const range = request.headers.get("range")
        if (range) {
          const partial = await rangeResponse(path, range, request.method)
          if (partial) return partial
        }
        const response = await net.fetch(pathToFileURL(path).toString(), {
          method: request.method,
          headers: request.headers
        })
        const headers = new Headers(response.headers)
        headers.set("Access-Control-Allow-Origin", "*")
        headers.set("Accept-Ranges", "bytes")
        return new Response(response.body, { status: response.status, statusText: response.statusText, headers })
      } catch (error) {
        const code = error && typeof error === "object" && "code" in error ? String((error as { code?: unknown }).code) : ""
        if (code !== "ENOENT") console.error("Asset protocol request failed", error)
        return new Response(null, { status: code === "ENOENT" ? 404 : 500 })
      }
    })
    await migrateLegacySettings()
    registerIpc()
    nativeTheme.on("updated", () => mainWindow?.webContents.send("system:themeChanged", nativeTheme.shouldUseDarkColors))
    createTray()
    if (!process.argv.includes(startupHiddenArg)) createWindow()
    watchLibrary()
  })
  }
}

app.on("activate", showMainWindow)

app.on("window-all-closed", () => {
  if (quitting) app.quit()
})

app.on("will-quit", () => {
  bridge.closeDevelopmentWatcher()
  void bridge.stop()
  libraryWatcher?.close()
  tray?.destroy()
  tray = null
})
