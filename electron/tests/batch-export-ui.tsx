import {installTagFixtures} from "./tag-fixture"
import React from "react"
import { createRoot } from "react-dom/client"
import { BatchExportDialog } from "../src/renderer/src/BatchExportDialog"
import type { ExportOptions, ExportProgress } from "../src/shared/batchExport"
import "../src/renderer/src/styles.css"
import "../src/renderer/src/nivo-v6.css"
import "../src/renderer/src/nivo-suite-foundation.css"
let listener: ((value: ExportProgress) => void) | null = null
let options: ExportOptions, cancelled = false
const counters = {scan: 0, prepare: 0, execute: 0, overwrite: false}
const publish = () => {document.documentElement.dataset.calls = JSON.stringify(counters)}
const boards = [
  {id: 0, name: "主卖点 · 双语", languages: ["EN", "DE"]},
  {id: 1, name: "仅法语画板", languages: ["FR"]},
  {id: 2, name: "通用尺寸图", languages: []},
  {id: 3, name: "异常跨画板", languages: ["DE"], issues: ["语种对象跨越多个画板，请先明确归属。"]}
].map(row => ({width: 1200, height: 800, issues: [], ...row}))
window.nivo = {
  batchExport: {
    scan: async (app: "PS" | "AI") => {counters.scan++; publish(); await new Promise(resolve => setTimeout(resolve, 150)); return {scanId: "scan", app, document: "项目测试.psd", boards}},
    loadPreferences: async () => JSON.parse(localStorage.getItem('exportPreferences') || 'null') || ({scope: "languages", format: "jpg", directory: "C:\\导出\\测试"}),
    savePreferences: async (value: unknown) => {localStorage.setItem('exportPreferences', JSON.stringify(value))},
    chooseDirectory: async () => "C:\\导出\\测试",
    prepare: async (_scanId: string, value: ExportOptions) => {
      counters.prepare++; publish(); options = value; document.documentElement.dataset.exportOptions = JSON.stringify(value)
      const items = boards.filter(row => !row.issues.length && (value.scope === "all" || value.scope === "languages" && row.languages.length || value.scope === "selected" && value.boardIds.includes(row.id))).flatMap(row => (row.languages.length ? row.languages.filter(lang => value.languages.includes(lang)) : [""]).map(language => ({board: row.name, language, path: `${value.directory}/${language}/${row.name}.${value.format}`}))).map((row,index) => ({...row,index}))
      return {planId: "plan", items, conflicts: location.search.includes("conflict") ? items.map(row => row.path) : [], skipped: []}
    },
    execute: async (_planId: string, overwrite: boolean) => {
      counters.execute++; counters.overwrite = overwrite; cancelled = false; publish()
      listener?.({stage: "正在导出", completed: 0, total: 3, current: "DE / 主卖点", elapsedMs: 0})
      await new Promise(resolve => setTimeout(resolve, 600))
      return {completed: [options.directory + "/DE/主卖点.jpg"], failed: [], cancelled}
    },
    cancel: async () => {cancelled = true},
    onProgress: (value: typeof listener) => {listener = value; return () => {listener = null}}
  },
  library: {open: async () => {}}
} as unknown as typeof window.nivo
installTagFixtures()
createRoot(document.getElementById("root")!).render(<React.StrictMode><BatchExportDialog initialApp="PS" onClose={() => {document.documentElement.dataset.closed = "1"}}/></React.StrictMode>)
