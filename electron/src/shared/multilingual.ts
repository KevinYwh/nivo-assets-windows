export interface TextRegion { x: number; y: number; width: number; height: number }
export interface MultilingualText {
  id: number; name: string; text: string; indexPath: number[]; rect: number[]
  font: string; size: number; alignment: string; position: number[]
  frame?: TextRegion | null
  leading?: number | null; tracking?: number | null; textKind?: string
  typographyFingerprint?: string | null; transform?: Array<number | null> | null
  mixed: boolean; missingFont: boolean; locked: boolean
  styleRuns?: Array<{id: string; start: number; end: number; text: string}>
}
export interface MultilingualGroup {
  id: number; name: string; path?: string; language: string; parentId: number; boardId: number
  signature: string; visible: boolean; texts: MultilingualText[]
  graphics: Array<{ id: number; rect: number[] }>; issues: string[]
  scene?: Array<{ id: number; rect: number[] }>
}
export interface MultilingualScan {
  adobeVersion?: string
  app?: "PS" | "AI"
  documentId: number; document: string; path: string
  boards: Array<{ id: number; name: string; rect: number[]; groups: MultilingualGroup[] }>
}
export interface WorkbookRow { row: number; label: string; texts: Record<string, string>; key: string }
export interface MultilingualWorkbook {
  path: string; fingerprint: string; sheets: string[]; sheet: string; headerRow: number; labelColumn: string
  columns: Record<string, string>; headings: Array<{ column: string; label: string }>; rows: WorkbookRow[]
}
export interface TextBinding {
  semantic?: SemanticBinding
  rowKey?: string
  start: number; end: number; manual?: boolean; region: TextRegion
  overrides: Record<string, string>; targetIds: Record<string, number>; targetRegions: Record<string, TextRegion>
}
export interface CellReference { start: number; end: number; text: string }
export interface SemanticBinding {
  version: 1; rowKey: string; source: CellReference; targets: Record<string, CellReference>
}
export interface AISettings { configured: boolean; enabled: boolean; persistent: boolean; consent: boolean; model: string }
export interface AIProgress { jobId: string; completed: number; total: number; elapsedMs: number; tokens: number }
export interface AIRecognitionInput {
  jobId: string; workbook: MultilingualWorkbook; scan: MultilingualScan; choices: MultilingualChoice[]
}
export interface AIRecognitionResult {
  requests?:number
  groups: Array<{groupId: number; bindings: Record<string, SemanticBinding>}>
  issues: string[]; elapsedMs: number; tokens: number; cacheHits: number
}
export interface MultilingualChoice {
  groupId: number; signature: string; rowKey: string; confirmed: boolean; selected: boolean
  targets: string[]; bindings: Record<string, TextBinding>
}
export interface MultilingualMatch { status: "matched" | "review"; rowKey: string; candidates: Array<{ rowKey: string; row: number; bindings: Array<{ layerId: number; start: number; end: number }> }> }
export interface MultilingualPlan {
  id: string; tasks: Array<{ id: string; board: string; language: string; mode: "create" | "update"; count: number }>
  issues: Array<{ groupId: number; language?: string; message: string }>
}
export interface MultilingualResult {
  metrics?: {validationCacheHits:number;pointFastPaths:number;wrapMeasurements:number}
  language: string; board: string; groupId: number; mode: string
  issues: Array<{ layerId: number; message: string }>
  layers: Array<{ sourceId: number; targetId: number; region: TextRegion; fontScale?:number; fitMeasurements?:number }>
}
export interface MultilingualProject {
  mappingVersion?: number
  workbookPath: string; sheet: string; headerRow: number; labelColumn: string; columns: Record<string, string>
  defaultLanguage: string; choices: MultilingualChoice[]
}
