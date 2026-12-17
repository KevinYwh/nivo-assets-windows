export type ExportApp = "PS" | "AI"
export type ExportScope = "languages" | "all" | "selected"
export interface ExportBoard {
  id: number; name: string; width: number; height: number; languages: string[]; issues: string[]
}
export interface ExportScan { scanId: string; app: ExportApp; document: string; boards: ExportBoard[] }
export interface ExportOptions {
  appendLanguage?: boolean
  languageFolders?: boolean
  tagging?: { presetId: string; boardIds: number[] }
  scope: ExportScope; format: "jpg" | "png"; directory: string; languages: string[]; boardIds: number[]
}
export interface ExportPlan {
  planId: string; items: Array<{ index: number; board: string; language: string; path: string; tagKeywords?: string[] }>;
  taggedCount?: number
  conflicts: string[]; skipped: Array<{ board: string; reason: string }>
}
export interface ExportResult {
  completed: string[]; failed: Array<{ path: string; message: string }>; cancelled: boolean; remaining: number
}
export interface ExportProgress { stage: string; completed: number; total: number; current: string; elapsedMs: number }
export interface BatchExportApi {
  scan(app: ExportApp, tokens?: string[]): Promise<ExportScan>
  prepare(scanId: string, options: ExportOptions): Promise<ExportPlan>
  execute(planId: string, overwrite: boolean): Promise<ExportResult>
  cancel(): Promise<void>
  chooseDirectory(): Promise<string>
  loadPreferences(): Promise<Pick<ExportOptions, "scope" | "format" | "directory" | "appendLanguage" | "languageFolders">>
  savePreferences(value: Pick<ExportOptions, "scope" | "format" | "directory" | "appendLanguage" | "languageFolders">): Promise<void>
  onProgress(callback: (progress: ExportProgress) => void): () => void
}
