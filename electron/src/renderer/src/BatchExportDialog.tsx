import { useEffect, useRef, useState } from "react"
import { createPortal } from "react-dom"
import type { WorkbenchPanelProps } from "./workbenchModel"
import {TagPresetPicker,useTagPreferences} from "./TagPresetPicker"
import { Download, FolderOpen, RefreshCw, X } from "lucide-react"
import type { ExportApp, ExportOptions, ExportPlan, ExportProgress, ExportResult, ExportScan } from "../../shared/batchExport"

export function BatchExportDialog({initialApp, tokens = [], onClose, embedded = false, active = true, refreshVersion = 0, onBusyChange, onDocument}: {initialApp: ExportApp; tokens?: string[]; onClose(): void} & WorkbenchPanelProps) {
  const refreshSeen = useRef(refreshVersion)
  const tags=useTagPreferences()
  const [app, setApp] = useState(initialApp), [scan, setScan] = useState<ExportScan | null>(null)
  const [options, setOptions] = useState<ExportOptions>({scope: "languages", format: "jpg", directory: "", languages: [], boardIds: [], appendLanguage: false, languageFolders: true})
  const [query, setQuery] = useState(""), [busy, setBusy] = useState("正在扫描画板"), [error, setError] = useState("")
  const [plan, setPlan] = useState<ExportPlan | null>(null), [result, setResult] = useState<ExportResult | null>(null)
  const [progress, setProgress] = useState<ExportProgress | null>(null), [elapsed, setElapsed] = useState(0), [stopping, setStopping] = useState(false)
  const [preferencesReady, setPreferencesReady] = useState(false)
  const root = useRef<HTMLDivElement>(null), work = useRef<HTMLElement>(null), generation = useRef(0), mounted = useRef(true)
  const allLanguages = [...new Set(scan?.boards.flatMap(board => board.languages) || [])].sort((a,b) => a === "EN" ? -1 : b === "EN" ? 1 : a.localeCompare(b))
  const boards = scan?.boards.filter(board => board.name.toLocaleLowerCase().includes(query.toLocaleLowerCase())) || []
  const eligible = scan?.boards.filter(board => !board.issues.length && (options.scope === "all" || options.scope === "languages" && board.languages.length || options.scope === "selected" && options.boardIds.includes(board.id))) || []
  const count = eligible.reduce((total, board) => total + (board.languages.length ? board.languages.filter(code => options.languages.includes(code)).length : 1), 0)
  const taggedCount=eligible.filter(board=>options.tagging?.boardIds.includes(board.id)).reduce((total,board)=>total+(board.languages.length?board.languages.filter(code=>options.languages.includes(code)).length:1),0)
  function change(patch: Partial<ExportOptions>) { setOptions(current => ({...current, ...patch})); setPlan(null); setResult(null); setError("") }
  async function scanDocument(target = app) {
    const previousScan = scan?.app === target ? scan : null
    const version = ++generation.current
    setBusy("正在扫描画板"); setError(""); setPlan(null); setResult(null); setScan(null); setProgress(null)
    try {
      const next = await window.nivo.batchExport.scan(target, tokens)
      if (!mounted.current || version !== generation.current) return
      onDocument?.(next.document)
      setScan(next)
      setOptions(current => {
        const known = new Set(previousScan?.boards.flatMap(board => board.languages) || [])
        const languages = [...new Set(next.boards.flatMap(board => board.languages))].filter(code => !previousScan || !known.has(code) || current.languages.includes(code))
        const boardIds = previousScan && current.scope === "selected" ? next.boards.filter(board => current.boardIds.includes(board.id) && previousScan.boards.some(old => old.id === board.id && old.name === board.name && old.width === board.width && old.height === board.height)).map(board => board.id) : next.boards.map(board => board.id)
        const tagIds=current.tagging?.boardIds.filter(id=>next.boards.some(board=>board.id===id&&previousScan?.boards.some(old=>old.id===board.id&&old.name===board.name&&old.width===board.width&&old.height===board.height)))||[]
        return {...current, languages, boardIds,tagging:tagIds.length?{presetId:current.tagging!.presetId,boardIds:tagIds}:undefined}
      })
    } catch (reason) { if (mounted.current && version === generation.current) setError(String(reason)) }
    finally { if (mounted.current && version === generation.current) setBusy("") }
  }
  useEffect(() => {
    mounted.current = true
    const previous = document.activeElement as HTMLElement | null
    const off = window.nivo.batchExport.onProgress(value => setProgress(value))
    window.nivo.batchExport.loadPreferences().then(saved => {if (mounted.current) {setOptions(current => ({...current, ...saved})); setPreferencesReady(true)}}).catch(() => {})
    const version = ++generation.current
    queueMicrotask(() => {if (mounted.current && version === generation.current) void scanDocument(initialApp)})
    return () => {mounted.current = false; generation.current++; off(); previous?.focus()}
  }, [])
  useEffect(() => {
    if (preferencesReady) void window.nivo.batchExport.savePreferences({scope: options.scope, format: options.format, directory: options.directory, appendLanguage: options.appendLanguage, languageFolders: options.languageFolders}).catch(() => {})
  }, [preferencesReady, options.scope, options.format, options.directory, options.appendLanguage, options.languageFolders])
  const presetSignature=JSON.stringify(tags.preferences.presets)
  useEffect(()=>{setPlan(null);setOptions(current=>!current.tagging?current:!tags.preferences.presets.some(preset=>preset.id===current.tagging!.presetId)?{...current,tagging:undefined}:{...current,tagging:{...current.tagging,presetId:tags.preferences.selectedPresetId}})},[tags.preferences.selectedPresetId,presetSignature])
  useEffect(() => {if (busy) work.current?.focus(); else root.current?.focus()}, [busy])
  useEffect(() => {
    if (!busy) return
    const start = Date.now(); setElapsed(0)
    const timer = setInterval(() => setElapsed(Date.now() - start), 500)
    return () => clearInterval(timer)
  }, [busy])
  useEffect(() => {if (active) onBusyChange?.(!!busy)}, [busy, active])
  useEffect(() => () => onBusyChange?.(false), [])
  useEffect(() => {if (active && !busy && refreshSeen.current !== refreshVersion) {refreshSeen.current = refreshVersion; void scanDocument()}}, [active, busy, refreshVersion])
  async function execute(prepared: ExportPlan, overwrite: boolean) {
    setBusy("正在导出图片"); setStopping(false); setProgress(null); setPlan(null)
    try {setResult(await window.nivo.batchExport.execute(prepared.planId, overwrite))}
    catch (reason) {setError(String(reason))}
    finally {setBusy(""); setStopping(false)}
  }
  async function prepare() {
    if (!scan) return
    setBusy("正在检查输出文件"); setError(""); setResult(null); setProgress(null)
    try {
      const prepared = await window.nivo.batchExport.prepare(scan.scanId, options)
      if (prepared.conflicts.length) setPlan(prepared)
      else {await execute(prepared, false); return}
    } catch (reason) {setError(String(reason))}
    finally {setBusy("")}
  }
  const boardList=<><div className="ml-toolbar"><label>查找画板<input aria-label="查找导出画板" value={query} onChange={event => setQuery(event.target.value)} placeholder="画板名称"/></label>{options.scope === "selected" && <><button onClick={() => change({boardIds: [...new Set([...options.boardIds, ...boards.map(board => board.id)])]})}>全选显示画板</button><button onClick={() => change({boardIds: options.boardIds.filter(id => !boards.some(board => board.id === id))})}>取消显示画板</button></>}<span>{scan?.boards.length || 0} 个画板 · 预计 {count} 张</span></div>
      <div className="batch-export-list-heading"><span>画板 / 导出</span><span>AI 标签</span></div><div className="batch-export-boards">{boards.map(board => <div className="batch-export-board" key={board.id}><label><input type="checkbox" aria-label={`导出画板 ${board.name}（${board.id}）`} disabled={!!board.issues.length} checked={eligible.some(item=>item.id===board.id)} onChange={event=>change({scope:"selected",boardIds:event.target.checked?[...new Set([...eligible.map(item=>item.id),board.id])]:eligible.filter(item=>item.id!==board.id).map(item=>item.id)})}/><strong>{board.name}</strong></label><label className="export-tag-checkbox"><input type="checkbox" aria-label={`为画板 ${board.name}（${board.id}）写入 AI 标签`} disabled={!tags.ready||!eligible.some(item=>item.id===board.id)} checked={!!options.tagging?.boardIds.includes(board.id)} onChange={event=>{const ids=options.tagging?.boardIds||[];change({tagging:{presetId:tags.preferences.selectedPresetId,boardIds:event.target.checked?[...new Set([...ids,board.id])]:ids.filter(id=>id!==board.id)}})}}/>AI 标签</label><span>{board.width} × {board.height} px</span><span>{board.languages.join(" · ") || "通用 · 输出根目录"}</span>{board.issues.length > 0 && <p className="ml-warning">跳过：{board.issues.join("；")}</p>}</div>)}</div></>
  const content=<div className={embedded?"workbench-embedded":"ml-overlay"}><div ref={root} className={`ml-dialog batch-export-dialog ${embedded?"workbench-content":""}`} role={embedded?"region":busy ? "region" : "dialog"} aria-modal={embedded||busy ? undefined : true} aria-label={embedded?"批量导出":undefined} aria-labelledby={embedded?undefined:"batch-export-title"} tabIndex={-1} onKeyDown={event => {
    event.stopPropagation()
    if (event.key === "Escape" && !busy && !embedded) onClose()
    if (event.key === "Tab" && (!embedded || !!busy)) {
      const parent = busy ? work.current : root.current
      const nodes = [...(parent?.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled),select:not(:disabled),summary') || [])].filter(node => node.offsetParent !== null)
      const first = nodes[0], last = nodes.at(-1)
      if (!nodes.length) {event.preventDefault(); parent?.focus()}
      else if (event.shiftKey && (document.activeElement === first || document.activeElement === parent)) {event.preventDefault(); last?.focus()}
      else if (!event.shiftKey && document.activeElement === last) {event.preventDefault(); first?.focus()}
    }
  }}>
    {!embedded&&<header className="ml-header" aria-hidden={!!busy}><div><h2 id="batch-export-title">批量导出 · {app === "PS" ? "Photoshop" : "Illustrator"}</h2><p>{scan?.document || "读取当前文档"} · 原画板尺寸 · 不调用 AI · 不保存工程文件</p></div><button disabled={!!busy} aria-label="关闭批量导出" onClick={onClose}><X size={18}/></button></header>}
    <div className={embedded?"workbench-split":"ml-standalone-body"}>
    {embedded&&<aside className="workbench-object-list" aria-hidden={!!busy}><fieldset className="ml-fields" disabled={!!busy}>{boardList}</fieldset></aside>}
    <div className="ml-body" aria-hidden={!!busy}><fieldset className="ml-fields export-config" disabled={!!busy}>
      {error && <p className="ml-error" role="alert">{error}</p>}
<div className="ml-toolbar">{!embedded&&<><label>应用<select aria-label="导出应用" value={app} onChange={event => {const next = event.target.value as ExportApp; setApp(next); void scanDocument(next)}}><option value="PS">Photoshop</option><option value="AI">Illustrator</option></select></label><button onClick={() => void scanDocument()}><RefreshCw size={15}/>重新扫描</button></>}<label>范围<select aria-label="范围" value={options.scope} onChange={event => change({scope: event.target.value as ExportOptions["scope"]})}><option value="languages">仅带语种的画板</option><option value="all">全部画板</option><option value="selected">勾选指定画板</option></select></label><label>格式<select aria-label="格式" value={options.format} onChange={event => change({format: event.target.value as "jpg" | "png"})}><option value="jpg">JPG</option><option value="png">PNG（透明）</option></select></label></div>
      <div className="ml-targets"><label><input type="checkbox" checked={!!options.appendLanguage} onChange={event => change({appendLanguage: event.target.checked})}/>文件名追加语种（如 -EN）</label><label><input type="checkbox" checked={options.languageFolders !== false} onChange={event => change({languageFolders: event.target.checked})}/>按语种创建文件夹</label></div>
      <div className="ml-targets"><span>导出语种</span>{allLanguages.map(code => <label key={code}><input type="checkbox" checked={options.languages.includes(code)} onChange={event => change({languages: event.target.checked ? [...options.languages, code] : options.languages.filter(value => value !== code)})}/>{code}</label>)}{!allLanguages.length && <span>未发现语种组</span>}</div>
      <p className="ml-help export-example"><span>文件名预览</span><code>{options.languageFolders !== false ? "EN/" : ""}画板名{options.appendLanguage ? "-EN" : ""}.{options.format}</code></p>
      <section className="export-tag-settings"><h3>AI 标签</h3><TagPresetPicker preferences={tags.preferences} onSave={tags.save} disabled={!!busy||!tags.ready}/><div className="ml-toolbar"><button disabled={!tags.ready||!eligible.length} onClick={()=>change({tagging:{presetId:tags.preferences.selectedPresetId,boardIds:eligible.map(board=>board.id)}})}>标记全部待导出画板</button><button disabled={!options.tagging?.boardIds.length} onClick={()=>change({tagging:undefined})}>清空标记</button></div>{tags.error&&<p className="error-notice" role="alert">{tags.error}</p>}</section>
      <details className="workbench-help"><summary>导出与标签规则</summary><p>只导出各画板实际拥有的所选语种。通用画板导出一次，放在根目录，不加语种后缀。同名输出自动编号区分。</p><p>{app==="AI"?"按 72 ppi、100% 输出。":"按画板像素输出。"} JPG 透明处填白，PNG 保留透明；其他分类保持当前状态。</p><p>左侧标记的画板，其所有导出语种都会写入所选关键词。不加水印，也不代表 AI 识别或平台认证。</p></details>
      {!embedded&&boardList}
      {plan && <section className="batch-export-confirm" role="alert"><h3>{plan.conflicts.length} 张同名图片已存在</h3><p>确认后替换以下图片；单张导出失败时保留旧图。</p><ul>{plan.conflicts.map(path => <li key={path}>{path}</li>)}</ul><div className="ml-toolbar"><button onClick={() => setPlan(null)}>返回调整</button><button className="primary" onClick={() => void execute(plan, true)}>确认覆盖并导出 {plan.items.length} 张</button></div></section>}
{result && <section role="status"><h3>{result.cancelled || result.remaining ? "已停止" : "导出结束"} · 成功 {result.completed.length} 张 · 失败 {result.failed.length} 张</h3><p>未处理 {result.remaining || 0} 张。已导出的图片保留，工程文件未自动保存。</p>{result.failed.map(row => <p className="ml-warning" key={row.path}>{row.path}：{row.message}</p>)}{result.completed.length > 0 && <button onClick={() => void window.nivo.library.open(options.directory)}>打开输出文件夹</button>}</section>}
    </fieldset></div></div>
    <footer className="ml-footer commerce-output-footer" aria-hidden={!!busy}><div className="batch-export-directory"><span>输出位置</span><span title={options.directory}>{options.directory || "请选择文件夹"}</span><button disabled={!!busy} onClick={() => void window.nivo.batchExport.chooseDirectory().then(directory => {if (directory) change({directory})}).catch(reason => setError(String(reason)))}><FolderOpen size={15}/>选择文件夹</button></div><div className="commerce-output-actions"><span>预计导出 {count} 张 · 其中 {taggedCount} 张写入 AI 标签</span><div>{!embedded&&<button disabled={!!busy} onClick={onClose}>关闭</button>}<button className="primary" disabled={!!busy || !scan || !count || !options.directory || !!plan || !!options.tagging?.boardIds.length&&!tags.ready} onClick={() => void prepare()}><Download size={15}/>开始导出</button></div></div></footer>
    {!!busy && <div className="translation-work-overlay"><section ref={work} className="translation-work-dialog" role="dialog" aria-modal="true" aria-labelledby="export-progress-title" tabIndex={-1}><h2 id="export-progress-title">{stopping ? "正在停止任务" : busy}</h2><p>请勿切换或修改 Adobe 文档。每张图片完成后都恢复原显示状态。</p><div role="status" aria-live="polite">{progress ? `${progress.completed} / ${progress.total} 张 · ${progress.current || progress.stage}` : "正在读取和检查，请稍候"}</div><progress aria-label="导出进度" max={progress?.total || 1} value={progress ? progress.completed : undefined}/><p>已用时 {(elapsed / 1000).toFixed(1)} 秒</p>{busy === "正在导出图片" && <button disabled={stopping} onClick={() => {setStopping(true); void window.nivo.batchExport.cancel()}}>{stopping ? "等待当前图片完成…" : "停止导出"}</button>}</section></div>}
  </div></div>
  return embedded?content:createPortal(content, document.body)
}
