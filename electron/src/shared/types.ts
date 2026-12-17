export type ThemeMode = "system" | "light" | "dark"
export type AssetKind = "image" | "video" | "audio" | "vector" | "psd" | "pdf" | "color" | "ae-plugin" | "other"
export type LanguagePresetMode = "groups" | "layers" | "both"
export type LanguagePresetScopeMode = "unified" | "individual"
export type NamingRuleType = "自定义文本" | "数字顺位" | "原画板名" | "尺寸 (WxH)" | "宽度" | "高度" | "当日时间"

export interface QuickSwitchDimension {
  id: string
  name: string
  tokens: string[]
  mode?: LanguagePresetMode
}

export interface LanguagePreset {
  id: string
  name: string
  mode: LanguagePresetMode
  scopeMode?: LanguagePresetScopeMode
  dimensions: QuickSwitchDimension[]
  /** Kept optional so settings written by older releases can be migrated. */
  tokens?: string[]
}

export interface NamingSettings {
  app: "AI" | "PS"
  mode: "selected" | "all"
  separator: string
  numberPad: number
  textFormat: string
  noSpace: boolean
  rules: Array<{ type: NamingRuleType; value: string }>
}

export interface AppSettings {
  libraryPath: string
  themeMode: ThemeMode
  thumbnailSize: number
  transparentBgMode: "interface" | "checker" | "black" | "white" | "gray"
  languagePresets: LanguagePreset[]
  currentLanguagePresetId: string
  namingSettings: NamingSettings
  migrationComplete: boolean
}

export interface AssetInfo {
  path: string
  name: string
  stem: string
  extension: string
  category: string
  kind: AssetKind
  size: number
  modifiedAt: number
  pinned: boolean
  rating: number
  tags: string[]
  previewUrl: string
  source?: AssetSourceMetadata
  color?: ColorAssetData
  plugin?: AePluginInfo
  pluginMedia?: AssetInfo[]
}
export interface AePluginInfo {
  title:string; description:string; productUrl:string; downloadUrl:string; image:string; video:string; attachments:string[]
  media?: Partial<Record<"image" | "video", string>>
}

export interface ColorAssetData {
  value: string
  note: string
  cmyk?: ColorCmykData
  standards: ColorStandardData[]
}

export interface ColorCmykData {
  c: number
  m: number
  y: number
  k: number
  profile: string
}

export interface ColorStandardData {
  system: "Pantone" | "RAL" | "其他"
  code: string
  variant: string
  note: string
}

export interface SaveColorPayload {
  path?: string
  name: string
  value: string
  note?: string
  category: string
  cmyk?: ColorCmykData
  standards?: ColorStandardData[]
}

export interface AssetSourceMetadata {
  pageUrl: string
  imageUrl: string
  pageTitle: string
  collectedAt: string
}

export interface SaveAssetMetadataPayload {
  path: string
  rating: number
  tags: string[]
}

export interface LibraryState {
  root: string
  categories: string[]
  assets: AssetInfo[]
}

export interface ImportSkipped {
  path: string
  reason: string
}

export interface ImportFailure {
  path: string
  reason: string
}

export interface ImportResult {
  state: LibraryState
  imported: AssetInfo[]
  skipped: ImportSkipped[]
  failures: ImportFailure[]
}

export type ImportDecisionAction = "overwrite" | "coexist" | "skip"

export interface ImportConflict {
  kinds: Array<"duplicate" | "name">
  existingPaths: string[]
  incomingPaths?: string[]
}

export interface ImportPlanItem {
  sourcePath: string
  sourceName: string
  size: number
  modifiedAt: number
  sha256: string
  requestedTarget: string
  conflict?: ImportConflict
}

export interface ImportPlan {
  root: string
  category: string
  items: ImportPlanItem[]
  skipped: ImportSkipped[]
  failures: ImportFailure[]
}

export interface ImportDecision {
  sourcePath: string
  action: ImportDecisionAction
}

export interface CategoryMovePayload {
  source: string
  targetParent: string
  before?: string
}

export interface AssetTechnicalMetadata {
  width?: number
  height?: number
  aspectRatio?: string
  durationMs?: number
  frameRate?: number
  frameCount?: number
  codec?: string
  bitrateKbps?: number
  bitrateEstimated?: boolean
  frameDelayMinMs?: number
  frameDelayMaxMs?: number
  loopCount?: number
  colorMode?: string
  transparent?: boolean
  decodeWarning?: string
}

export interface LibraryPackageManifest {
  format: "nivo-library"
  formatVersion: 1 | 2
  createdAt: string
  appVersion: string
  libraryName: string
  assetCount: number
  categoryCount: number
  totalBytes: number
  packagePath?: string
}

export interface LibraryTransferProgress {
  operation: "export" | "import"
  status: "preparing" | "validating" | "transferring" | "finalizing" | "completed" | "failed" | "cancelled"
  currentFile: string
  processed: number
  total: number
  percent: number
  speed: number
  error?: string
}

export interface LibraryExportResult {
  path: string
  manifest: LibraryPackageManifest
}

export interface LibraryImportResult {
  path: string
  manifest: LibraryPackageManifest
}

export interface BrowserIntegrationStatus {
  registered: boolean
  chromeRegistered: boolean
  edgeRegistered: boolean
  hostReachable: boolean
  extensionConnected: boolean
  lastActivity: number
  extensionId: string
  extensionPath: string
  error: string
}

export interface BackendError {
  code: string
  message: string
  details?: unknown
  recoverable?: boolean
}

export interface BackendRequest<T = unknown> {
  id: string
  method:
    | "asset.inspect"
    | "thumbnail.generate"
    | "palette.extract"
    | "adobe.place"
    | "adobe.extract"
    | "adobe.readNames"
    | "adobe.rename"
    | "photoshop.scanLanguages"
    | "photoshop.switchLanguage"
    | "photoshop.scanQuickSwitch"
    | "illustrator.scanQuickSwitch"
    | "illustrator.switchQuickSwitch"
    | "photoshop.switchQuickSwitch"
    | "image.autoTag"
    | "multilingual.readWorkbook"
    | "multilingual.context"
    | "multilingual.scan"
    | "multilingual.match"
    | "multilingual.prepare"
    | "multilingual.prepareTranslation"
    | "multilingual.execute"
    | "multilingual.focus"
    | "batchExport.scan"
    | "batchExport.prepare"
    | "batchExport.item"
  params: T
}

export type BackendResponse<T = unknown> =
  | { id: string; ok: true; result: T }
  | { id: string; ok: false; error: BackendError }

export interface RenamePayload {
  path: string
  newName: string
}

export interface MovePayload {
  paths: string[]
  category: string
}

export interface PinPayload {
  path: string
  pinned: boolean
}

export interface UpdateInfo {
  currentVersion: string
  latestVersion: string
  available: boolean
  url: string
  log: string
  publishedAt?: string
  size: number
  sha256: string
}

export interface UpdateDownloadProgress {
  status: "starting" | "downloading" | "completed" | "failed" | "cancelled"
  downloaded: number
  total: number
  percent: number
  speed: number
  error?: string
}

export interface UpdateReminderState {
  suppressedUntilRestart: boolean
  deferredVersion: string
  ok?: boolean
  error?: string
}

export interface StartupSettings {
  supported: boolean
  enabled: boolean
  openAtLogin: boolean
  ok?: boolean
  error?: string
}

export interface NivoApi {
  imageTags: import("./imageTags").ImageTagsApi
  batchExport: import("./batchExport").BatchExportApi
  translation: {
    translate(input: import("./translation").TranslationInput): Promise<import("./translation").TranslationResult>
    cancel(jobId: string): Promise<void>
    onProgress(callback: (progress: import("./translation").TranslationProgress) => void): () => void
    loadPreferences(): Promise<import("./translation").TranslationPreferences>
    savePreferences(preferences: import("./translation").TranslationPreferences): Promise<void>
  }
  ai: {
    loadTranslationRules():Promise<import("./brandTranslation").BrandTranslationRules>
    saveTranslationRules(rules:import("./brandTranslation").BrandTranslationRules):Promise<import("./brandTranslation").BrandTranslationRules>
    defaultTranslationRules():Promise<import("./brandTranslation").BrandTranslationRules>
    checkTranslationRules():Promise<import("./brandTranslation").BrandRulesRelease|null>
    onTranslationRulesChanged(callback:()=>void):()=>void
    status(): Promise<import("./multilingual").AISettings>
    configure(patch:{key?:string;enabled?:boolean;consent?:boolean;clear?:boolean}):Promise<import("./multilingual").AISettings>
    test():Promise<{ok:boolean;tokens:number}>
  }
  multilingual: {
    aiStatus(): Promise<import("./multilingual").AISettings>
    aiConfigure(patch: {key?:string;enabled?:boolean;consent?:boolean;clear?:boolean}): Promise<import("./multilingual").AISettings>
    aiTest(): Promise<{ok:boolean;tokens:number}>
    aiRecognize(input:import("./multilingual").AIRecognitionInput): Promise<import("./multilingual").AIRecognitionResult>
    aiCancel(jobId:string): Promise<void>
    onAIProgress(callback:(progress:import("./multilingual").AIProgress)=>void):()=>void
    chooseWorkbook(): Promise<string>
    loadProject(path: string): Promise<import("./multilingual").MultilingualProject | null>
    saveProject(path: string, project: import("./multilingual").MultilingualProject): Promise<void>
  }
  settings: {
    get(): Promise<AppSettings>
    update(patch: Partial<AppSettings>): Promise<AppSettings>
  }
  window: {
    setAlwaysOnTop(value: boolean): Promise<boolean>
    minimize(): Promise<void>
    toggleMaximize(): Promise<boolean>
    isMaximized(): Promise<boolean>
    close(): Promise<void>
    onMaximizedChanged(callback: (maximized: boolean) => void): () => void
    setTitleBarTheme(theme: "light" | "dark"): Promise<void>
    ensureSize(width: number, height: number): Promise<{ width: number; height: number }>
  }
  startup: {
    get(): Promise<StartupSettings>
    set(enabled: boolean): Promise<StartupSettings>
  }
  library: {
    choose(): Promise<string>
    scan(root?: string): Promise<LibraryState>
    importFiles(root: string, category: string, paths?: string[]): Promise<ImportResult>
    prepareImport(root: string, category: string, paths?: string[]): Promise<ImportPlan | null>
    commitImport(root: string, plan: ImportPlan, decisions: ImportDecision[]): Promise<ImportResult>
    exportPackage(root: string): Promise<LibraryExportResult | null>
    inspectPackage(path?: string): Promise<LibraryPackageManifest | null>
    importPackage(path: string, destinationParent?: string): Promise<LibraryImportResult | null>
    cancelTransfer(): Promise<boolean>
    onTransferProgress(callback: (progress: LibraryTransferProgress) => void): () => void
    move(root: string, payload: MovePayload): Promise<LibraryState>
    rename(root: string, payload: RenamePayload): Promise<LibraryState>
    setPinned(root: string, payload: PinPayload): Promise<LibraryState>
    setMetadata(root: string, payload: SaveAssetMetadataPayload): Promise<LibraryState>
    remove(root: string, paths: string[]): Promise<LibraryState>
    renameCategory(root: string, oldName: string, newName: string): Promise<LibraryState>
    moveCategory(root: string, payload: CategoryMovePayload): Promise<LibraryState>
    removeCategory(root: string, category: string): Promise<LibraryState>
    reorderCategories(root: string, categories: string[]): Promise<LibraryState>
    saveColor(root: string, payload: SaveColorPayload): Promise<LibraryState>
    open(path: string): Promise<void>
    reveal(path: string): Promise<void>
    startDrag(paths: string[]): Promise<void>
    assetUrl(path: string): string
    pathsFromFiles(files: File[]): string[]
    onChanged(callback: () => void): () => void
  }
  automaticTag: {
    chooseImages(): Promise<string[]>
    chooseOutputDirectory(): Promise<string>
    createPreview(path: string): Promise<string>
  }
  aePlugins: {
    inspect(root:string,path:string):Promise<{id:string;path:string;state:"active"|"inactive"|"conflict"}[]>
    change(root:string,path:string,id:string,enable:boolean):Promise<void>
    save(root:string,path:string,info:AePluginInfo):Promise<LibraryState>
    attach(root:string,path:string):Promise<LibraryState|null>
    fetchPage(url:string):Promise<{title:string;description:string;image:string;video:string;images:string[];videos:string[]}>
    downloadMedia(root:string,path:string,video:boolean,alternates?:string[]):Promise<LibraryState>
  }
  backend: {
    request<T = unknown>(request: Omit<BackendRequest, "id">): Promise<T>
  }
  updater: {
    check(): Promise<UpdateInfo>
    install(update: UpdateInfo): Promise<void>
    cancel(): Promise<boolean>
    reminderState(): Promise<UpdateReminderState>
    defer(version: string): Promise<UpdateReminderState>
    onProgress(callback: (progress: UpdateDownloadProgress) => void): () => void
  }
  browserIntegration: {
    status(): Promise<BrowserIntegrationStatus>
    repair(): Promise<BrowserIntegrationStatus>
    openExtensionFolder(): Promise<void>
    openManager(browser: "chrome" | "edge"): Promise<void>
  }
  system: {
    version(): Promise<string>
    darkMode(): Promise<boolean>
    openExternal(url: string): Promise<void>
    onThemeChanged(callback: (dark: boolean) => void): () => void
  }
}
