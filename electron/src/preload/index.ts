import { contextBridge, ipcRenderer, webUtils } from "electron"
import type { AppSettings, BackendRequest, CategoryMovePayload, ImportDecision, ImportPlan, LibraryTransferProgress, MovePayload, NivoApi, PinPayload, RenamePayload, SaveAssetMetadataPayload, SaveColorPayload, UpdateDownloadProgress, UpdateInfo } from "../shared/types"

const api: NivoApi = {
  imageTags: {
    getPreferences: () => ipcRenderer.invoke("imageTags:getPreferences"),
    savePreferences: value => ipcRenderer.invoke("imageTags:savePreferences", value),
    onChanged: callback => {
      const listener = (_event: Electron.IpcRendererEvent, value: import("../shared/imageTags").TagPreferences) => callback(value)
      ipcRenderer.on("imageTags:changed", listener)
      return () => ipcRenderer.removeListener("imageTags:changed", listener)
    }
  },
  batchExport: {
    scan: (app, tokens) => ipcRenderer.invoke("batchExport:scan", app, tokens),
    prepare: (scanId, options) => ipcRenderer.invoke("batchExport:prepare", scanId, options),
    execute: (planId, overwrite) => ipcRenderer.invoke("batchExport:execute", planId, overwrite),
    cancel: () => ipcRenderer.invoke("batchExport:cancel"),
    chooseDirectory: () => ipcRenderer.invoke("batchExport:chooseDirectory"),
    loadPreferences: () => ipcRenderer.invoke("batchExport:loadPreferences"),
    savePreferences: value => ipcRenderer.invoke("batchExport:savePreferences", value),
    onProgress: callback => {
      const listener = (_event: Electron.IpcRendererEvent, progress: import("../shared/batchExport").ExportProgress) => callback(progress)
      ipcRenderer.on("batchExport:progress", listener)
      return () => ipcRenderer.removeListener("batchExport:progress", listener)
    }
  },
  translation: {
    translate: (input) => ipcRenderer.invoke("translation:translate", input),
    cancel: (jobId) => ipcRenderer.invoke("translation:cancel", jobId),
    onProgress: (callback) => {
      const listener = (_event: Electron.IpcRendererEvent, progress: import("../shared/translation").TranslationProgress) => callback(progress)
      ipcRenderer.on("translation:progress", listener)
      return () => ipcRenderer.removeListener("translation:progress", listener)
    },
    loadPreferences: () => ipcRenderer.invoke("translation:loadPreferences"),
    savePreferences: (preferences) => ipcRenderer.invoke("translation:savePreferences", preferences)
  },
  ai: {
    loadTranslationRules:()=>ipcRenderer.invoke("translation:loadBrandRules"),
    saveTranslationRules:rules=>ipcRenderer.invoke("translation:saveBrandRules",rules),
    defaultTranslationRules:()=>ipcRenderer.invoke("translation:defaultBrandRules"),
    checkTranslationRules:()=>ipcRenderer.invoke("translation:checkBrandRules"),
    onTranslationRulesChanged:callback=>{const listener=()=>callback();ipcRenderer.on("translation:brandRulesChanged",listener);return()=>ipcRenderer.removeListener("translation:brandRulesChanged",listener)},
    status:()=>ipcRenderer.invoke("multilingual:aiStatus"),
    configure:(patch)=>ipcRenderer.invoke("multilingual:aiConfigure",patch),
    test:()=>ipcRenderer.invoke("multilingual:aiTest")
  },
  multilingual: {
    aiStatus:()=>ipcRenderer.invoke("multilingual:aiStatus"),
    aiConfigure:(patch)=>ipcRenderer.invoke("multilingual:aiConfigure",patch),
    aiTest:()=>ipcRenderer.invoke("multilingual:aiTest"),
    aiRecognize:(input)=>ipcRenderer.invoke("multilingual:aiRecognize",input),
    aiCancel:(jobId)=>ipcRenderer.invoke("multilingual:aiCancel",jobId),
    onAIProgress:(callback)=>{const listener=(_event:Electron.IpcRendererEvent,progress:import("../shared/multilingual").AIProgress)=>callback(progress);ipcRenderer.on("multilingual:aiProgress",listener);return ()=>ipcRenderer.removeListener("multilingual:aiProgress",listener)},
    chooseWorkbook: () => ipcRenderer.invoke("multilingual:chooseWorkbook"),
    loadProject: (path) => ipcRenderer.invoke("multilingual:loadProject", path),
    saveProject: (path, project) => ipcRenderer.invoke("multilingual:saveProject", path, project)
  },
  settings: {
    get: () => ipcRenderer.invoke("settings:get"),
    update: (patch: Partial<AppSettings>) => ipcRenderer.invoke("settings:update", patch)
  },
  window: {
    setAlwaysOnTop: (value: boolean) => ipcRenderer.invoke("window:setAlwaysOnTop", value),
    minimize: () => ipcRenderer.invoke("window:minimize"),
    toggleMaximize: () => ipcRenderer.invoke("window:toggleMaximize"),
    isMaximized: () => ipcRenderer.invoke("window:isMaximized"),
    close: () => ipcRenderer.invoke("window:close"),
    onMaximizedChanged: (callback: (maximized: boolean) => void) => {
      const listener = (_event: Electron.IpcRendererEvent, maximized: boolean): void => callback(maximized)
      ipcRenderer.on("window:maximizedChanged", listener)
      return () => ipcRenderer.removeListener("window:maximizedChanged", listener)
    },
    setTitleBarTheme: (theme: "light" | "dark") => ipcRenderer.invoke("window:setTitleBarTheme", theme),
    ensureSize: (width: number, height: number) => ipcRenderer.invoke("window:ensureSize", width, height)
  },
  startup: {
    get: () => ipcRenderer.invoke("app:get-startup-settings"),
    set: (enabled: boolean) => ipcRenderer.invoke("app:set-startup-settings", enabled)
  },
  library: {
    choose: () => ipcRenderer.invoke("library:choose"),
    scan: (root?: string) => ipcRenderer.invoke("library:scan", root),
    importFiles: (root: string, category: string, paths?: string[]) =>
      ipcRenderer.invoke("library:import", root, category, paths),
    prepareImport: (root: string, category: string, paths?: string[]) =>
      ipcRenderer.invoke("library:prepareImport", root, category, paths),
    commitImport: (root: string, plan: ImportPlan, decisions: ImportDecision[]) =>
      ipcRenderer.invoke("library:commitImport", root, plan, decisions),
    exportPackage: (root: string) => ipcRenderer.invoke("library:exportPackage", root),
    inspectPackage: (path?: string) => ipcRenderer.invoke("library:inspectPackage", path),
    importPackage: (path: string, destinationParent?: string) => ipcRenderer.invoke("library:importPackage", path, destinationParent),
    cancelTransfer: () => ipcRenderer.invoke("library:cancelTransfer"),
    onTransferProgress: (callback: (progress: LibraryTransferProgress) => void) => {
      const listener = (_event: Electron.IpcRendererEvent, progress: LibraryTransferProgress): void => callback(progress)
      ipcRenderer.on("library:transferProgress", listener)
      return () => ipcRenderer.removeListener("library:transferProgress", listener)
    },
    move: (root: string, payload: MovePayload) => ipcRenderer.invoke("library:move", root, payload),
    rename: (root: string, payload: RenamePayload) => ipcRenderer.invoke("library:rename", root, payload),
    setPinned: (root: string, payload: PinPayload) => ipcRenderer.invoke("library:pin", root, payload),
    setMetadata: (root: string, payload: SaveAssetMetadataPayload) => ipcRenderer.invoke("library:setMetadata", root, payload),
    remove: (root: string, paths: string[]) => ipcRenderer.invoke("library:remove", root, paths),
    renameCategory: (root: string, oldName: string, newName: string) => ipcRenderer.invoke("library:categoryRename", root, oldName, newName),
    moveCategory: (root: string, payload: CategoryMovePayload) => ipcRenderer.invoke("library:categoryMove", root, payload),
    removeCategory: (root: string, category: string) => ipcRenderer.invoke("library:categoryRemove", root, category),
    reorderCategories: (root: string, categories: string[]) => ipcRenderer.invoke("library:categoryReorder", root, categories),
    saveColor: (root: string, payload: SaveColorPayload) => ipcRenderer.invoke("library:saveColor", root, payload),
    open: (path: string) => ipcRenderer.invoke("library:open", path),
    reveal: (path: string) => ipcRenderer.invoke("library:reveal", path),
    startDrag: (paths: string[]) => ipcRenderer.invoke("library:startDrag", paths),
    assetUrl: (path: string) => `nivo-asset://local/${encodeURIComponent(path)}`,
    pathsFromFiles: (files: File[]) => files.map((file) => webUtils.getPathForFile(file)).filter(Boolean),
    onChanged: (callback: () => void) => {
      const listener = (): void => callback()
      ipcRenderer.on("library:changed", listener)
      return () => ipcRenderer.removeListener("library:changed", listener)
    }
  },
  automaticTag: {
    chooseImages: () => ipcRenderer.invoke("automaticTag:chooseImages"),
    chooseOutputDirectory: () => ipcRenderer.invoke("automaticTag:chooseOutputDirectory"),
    createPreview: (path: string) => ipcRenderer.invoke("automaticTag:createPreview", path)
  },
  aePlugins: {
    inspect:(root,path)=>ipcRenderer.invoke("aePlugins:inspect",root,path),
    change:(root,path,id,enable)=>ipcRenderer.invoke("aePlugins:change",root,path,id,enable),
    save:(root,path,info)=>ipcRenderer.invoke("aePlugins:save",root,path,info),
    attach:(root,path)=>ipcRenderer.invoke("aePlugins:attach",root,path),
    fetchPage:(url)=>ipcRenderer.invoke("aePlugins:fetchPage",url),
    downloadMedia:(root,path,video,alternates)=>ipcRenderer.invoke("aePlugins:downloadMedia",root,path,video,alternates)
  },
  backend: {
    request: <T>(request: Omit<BackendRequest, "id">) => ipcRenderer.invoke("backend:request", request) as Promise<T>
  },
  updater: {
    check: () => ipcRenderer.invoke("updater:check"),
    install: (update: UpdateInfo) => ipcRenderer.invoke("updater:install", update),
    cancel: () => ipcRenderer.invoke("updater:cancel"),
    reminderState: () => ipcRenderer.invoke("updater:reminderState"),
    defer: (version: string) => ipcRenderer.invoke("updater:defer", version),
    onProgress: (callback: (progress: UpdateDownloadProgress) => void) => {
      const listener = (_event: Electron.IpcRendererEvent, progress: UpdateDownloadProgress) => callback(progress)
      ipcRenderer.on("updater:progress", listener)
      return () => ipcRenderer.removeListener("updater:progress", listener)
    }
  },
  browserIntegration: {
    status: () => ipcRenderer.invoke("browserIntegration:status"),
    repair: () => ipcRenderer.invoke("browserIntegration:repair"),
    openExtensionFolder: () => ipcRenderer.invoke("browserIntegration:openExtensionFolder"),
    openManager: (browser: "chrome" | "edge") => ipcRenderer.invoke("browserIntegration:openManager", browser)
  },
  system: {
    version: () => ipcRenderer.invoke("app:get-version"),
    darkMode: () => ipcRenderer.invoke("system:darkMode"),
    openExternal: (url: string) => ipcRenderer.invoke("system:openExternal", url),
    onThemeChanged: (callback: (dark: boolean) => void) => {
      const listener = (_event: Electron.IpcRendererEvent, dark: boolean): void => callback(dark)
      ipcRenderer.on("system:themeChanged", listener)
      return () => ipcRenderer.removeListener("system:themeChanged", listener)
    }
  }
}

contextBridge.exposeInMainWorld("nivo", api)
