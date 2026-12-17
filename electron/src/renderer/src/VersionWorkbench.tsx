import { useEffect, useRef, useState, type ReactNode } from "react"
import {createPortal} from "react-dom"
import { Download, Languages, RefreshCw, SlidersHorizontal, Tag, WandSparkles } from "lucide-react"
import { TranslationDialog } from "./TranslationDialog"
import { BatchExportDialog } from "./BatchExportDialog"
import { contextKey, nextMode, type WorkbenchMode } from "./workbenchModel"

interface Props {
  app: "PS" | "AI"; previewDocument?: string; previewDocumentId?: number; previewBusy: boolean; previewStatus: string; tokens: string[]; previewVersion?: number
  onAppChange(app: "PS" | "AI"): Promise<void>
  onRefreshPreview(): Promise<void>
  onInvalidatePreview(): void
  onGenerated(languages: string[], app: "PS" | "AI"): Promise<void>
  onOpenAISettings(): void
  onBusyChange(busy: boolean): void
  children: ReactNode
  naming?: ReactNode
  tagging?: ReactNode
  namingRevision?: number
  namingStatus?: string
  namingDocument?: string
  onModeChange?(mode: WorkbenchMode): void
}
const labels: Record<WorkbenchMode, string> = {naming: "画板命名", tags: "自动标签", preview: "切换预览", generate: "多语种生成", export: "批量导出"}
export function VersionWorkbench(props: Props) {
  const commerce=!!(props.naming||props.tagging),initialMode:WorkbenchMode=commerce?"naming":"preview"
  const modes:WorkbenchMode[]=commerce?["naming","generate","preview","export","tags"]:["preview","generate","export"]
  const [mode, setMode] = useState<WorkbenchMode>(initialMode), [visited, setVisited] = useState<WorkbenchMode[]>([initialMode])
  const [sessionApp,setSessionApp]=useState(props.app),taskDialog=useRef<HTMLElement>(null)
  const [epoch, setEpoch] = useState(0), [revision, setRevision] = useState(0), [exportRevision, setExportRevision] = useState(0)
  const [panelBusy, setPanelBusy] = useState(false), [checking, setChecking] = useState(!commerce), [documentName, setDocumentName] = useState("")
  const [error, setError] = useState("")
  const identity = useRef(""), owner = useRef(0), latest = useRef(props)
  latest.current = props
  const busy = panelBusy || checking || props.previewBusy
  useEffect(() => {props.onBusyChange(busy)}, [busy])
  useEffect(() => () => latest.current.onBusyChange(false), [])
  useEffect(()=>{props.onModeChange?.(mode)},[mode])
  useEffect(()=>{if(props.namingDocument)setDocumentName(props.namingDocument)},[props.namingDocument])
  useEffect(()=>{if(props.namingRevision){setRevision(value=>value+1);latest.current.onInvalidatePreview()}},[props.namingRevision])
  useEffect(()=>{if(props.previewBusy&&mode==="naming")taskDialog.current?.focus()},[props.previewBusy,mode])
  useEffect(() => {setExportRevision(value => value + 1)}, [props.previewVersion])
  useEffect(() => {setExportRevision(value => value + 1)}, [props.tokens.join("\u0000")])
  async function checkDocument(): Promise<boolean> {
    const context = await window.nivo.backend.request<{documentId: number; path: string; document: string}>({method: "multilingual.context", params: {app: latest.current.app}})
    const key = contextKey(latest.current.app, context), changed = !!identity.current && identity.current !== key || latest.current.previewDocumentId !== undefined && latest.current.previewDocumentId !== context.documentId
    identity.current = key; setDocumentName(context.document)
    if (changed) {latest.current.onInvalidatePreview(); setEpoch(value => value + 1); setVisited(values=>[...values.filter(value=>value==="naming"||value==="tags"),"preview"])}
    return changed
  }
  useEffect(() => {
    const invocation = ++owner.current
    setChecking(!commerce);setSessionApp(props.app); setPanelBusy(false); setError(""); setVisited(values=>commerce?[...new Set<WorkbenchMode>(["naming",...values.filter(value=>value==="tags")])]:["preview"]); setMode(initialMode); setDocumentName(""); identity.current = ""
    if(commerce)return()=>{owner.current++}
    queueMicrotask(() => {if (owner.current === invocation) void (async () => {
      try {const changed = await checkDocument(); if (owner.current === invocation && (changed || !latest.current.previewDocument)) await latest.current.onRefreshPreview()}
      catch (reason) {if (owner.current === invocation) setError(String(reason))}
      finally {if (owner.current === invocation) setChecking(false)}
    })()})
    return () => {owner.current++}
  }, [props.app])
  async function activate(next: WorkbenchMode, refresh = false) {
    if (busy) return
    if(next==="tags"){setError("");setMode(next);setVisited(values=>values.includes(next)?values:[...values,next]);return}
    setChecking(true); setError("")
    try {
      const changed = await checkDocument()
      if (refresh) {setRevision(value => value + 1); latest.current.onInvalidatePreview()}
      if (next === "preview" && (changed || refresh || !latest.current.previewDocument)) await latest.current.onRefreshPreview()
      setMode(next); setVisited(values => values.includes(next) ? values : [...values, next])
    } catch (reason) {setError(String(reason))}
    finally {setChecking(false)}
  }
  return <section className={`version-workbench ${commerce?"commerce-workbench":""}`} aria-label={commerce?"电商工作台":"版本工作台"}>
    <header className="version-workbench-header" aria-hidden={panelBusy || undefined}>
      <h1>{commerce?"电商工作台":"版本工作台"}</h1>
      {mode!=="tags"?<div className="version-context">
      <label>应用<select aria-label="工作台目标应用" disabled={busy} value={props.app} onChange={event => void props.onAppChange(event.target.value as "PS" | "AI")}><option value="PS">Photoshop</option><option value="AI">Illustrator</option></select></label>
      <div className="version-document"><span>当前文档</span><strong title={documentName || props.previewDocument}>{documentName || props.previewDocument || "未连接"}</strong></div>
      <button disabled={busy} onClick={() => void activate(mode, true)}><RefreshCw size={15} className={checking ? "spin" : ""}/>{checking ? "正在读取" : "刷新文档"}</button></div>:<span className="commerce-local-hint">无需连接 Adobe</span>}
    </header>
    <div className="version-tabs" role="tablist" aria-label="版本工作台功能" aria-hidden={panelBusy || undefined}>
      {modes.map(value => <button id={`version-tab-${value}`} role="tab" aria-selected={mode === value} aria-controls={`version-panel-${value}`} tabIndex={mode === value ? 0 : -1} key={value} disabled={busy} onClick={() => void activate(value)} onKeyDown={event => {
        if (["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) {
          event.preventDefault(); const target = event.key === "Home" ? modes[0] : event.key === "End" ? modes.at(-1)! : nextMode(mode, event.key === "ArrowRight" ? 1 : -1,modes)
          void activate(target).then(() => document.getElementById(`version-tab-${target}`)?.focus())
        }
      }}>{value==="naming"?<WandSparkles size={16}/>:value==="tags"?<Tag size={16}/>:value === "preview" ? <SlidersHorizontal size={16}/> : value === "generate" ? <Languages size={16}/> : <Download size={16}/>} {labels[value]}</button>)}
    </div>
    {error && <p className="version-workbench-error" role="alert">{error}</p>}
    {commerce&&<section role="tabpanel" id="version-panel-naming" aria-labelledby="version-tab-naming" hidden={mode!=="naming"} className="version-panel">{props.naming}</section>}
    {commerce&&<section role="tabpanel" id="version-panel-tags" aria-labelledby="version-tab-tags" hidden={mode!=="tags"} className="version-panel">{visited.includes("tags")&&props.tagging}</section>}
    <section role="tabpanel" id="version-panel-preview" aria-labelledby="version-tab-preview" hidden={mode !== "preview"} className="version-panel">{props.children}</section>
    <section role="tabpanel" id="version-panel-generate" aria-labelledby="version-tab-generate" hidden={mode !== "generate"} className="version-panel">
      {sessionApp===props.app && visited.includes("generate") && <TranslationDialog key={`generate:${props.app}:${epoch}`} initialApp={props.app} embedded active={mode === "generate"} refreshVersion={revision} onBusyChange={setPanelBusy} onDocument={setDocumentName} onClose={() => void activate("preview")} onOpenAISettings={props.onOpenAISettings} onComplete={async (languages, app) => {
        try {await latest.current.onGenerated(languages, app)} finally {setExportRevision(value => value + 1)}
      }}/>}
    </section>
    <section role="tabpanel" id="version-panel-export" aria-labelledby="version-tab-export" hidden={mode !== "export"} className="version-panel">
      {sessionApp===props.app && visited.includes("export") && <BatchExportDialog key={`export:${props.app}:${epoch}`} initialApp={props.app} tokens={props.tokens} embedded active={mode === "export"} refreshVersion={revision + exportRevision} onBusyChange={setPanelBusy} onDocument={setDocumentName} onClose={() => void activate("preview")}/>}
    </section>
    {mode === "preview" && <div className="version-preview-status" role="status">{props.previewStatus}</div>}
    {commerce&&mode==="naming"&&props.previewBusy&&createPortal(<div className="commerce-task-overlay"><section ref={taskDialog} tabIndex={-1} className="translation-work-dialog" role="dialog" aria-modal="true" aria-label="正在处理画板命名" onKeyDown={event=>{if(event.key==="Tab"){event.preventDefault();taskDialog.current?.focus()}}}><h2>正在处理画板命名</h2><p>{props.namingStatus||"请等待当前 Adobe 操作完成，不要切换文档。"}</p><progress/><p>当前操作完成后自动恢复界面；不自动保存工程文件。</p></section></div>,document.body)}
  </section>
}
