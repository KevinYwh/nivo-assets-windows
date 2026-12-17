import { useEffect, useMemo, useRef, useState } from "react"
import { createPortal } from "react-dom"
import { AlertTriangle, Check, FileSpreadsheet, RefreshCw, X } from "lucide-react"
import type { MultilingualChoice, MultilingualGroup, MultilingualPlan, MultilingualProject, MultilingualResult, MultilingualScan, MultilingualWorkbook, TextBinding } from "../../shared/multilingual"
import { autoBindChoice, bindChoice, contentMatch, choiceProblems, normalizedCopy, splitCopy, suggestRegion, restoreTargetIdentities, applySemanticResults,recognitionSummary } from "./multilingualModel"
import type {AISettings} from "../../shared/multilingual"

const request = <T,>(method: "multilingual.readWorkbook" | "multilingual.scan" | "multilingual.prepare" | "multilingual.execute" | "multilingual.focus", params: Record<string, unknown>) => window.nivo.backend.request<T>({method, params})
const workbookConfig = (book: MultilingualWorkbook) => ({path: book.path, sheet: book.sheet, headerRow: book.headerRow, labelColumn: book.labelColumn, columns: book.columns, fingerprint: book.fingerprint})
const mappingVersion = 3

export function MultilingualDialog({onClose, onComplete,onOpenAISettings}: {onClose(): void; onComplete(languages: string[]): Promise<void>;onOpenAISettings?():void}) {
  const [book, setBook] = useState<MultilingualWorkbook | null>(null)
  const [scan, setScan] = useState<MultilingualScan | null>(null)
  const [choices, setChoices] = useState<MultilingualChoice[]>([])
  const [defaultLanguage, setDefaultLanguage] = useState("EN")
  const [step, setStep] = useState(0)
  const [active, setActive] = useState(0)
  const [busy, setBusy] = useState(false)
  const [running, setRunning] = useState(false)
  const [error, setError] = useState("")
  const [onlyReview, setOnlyReview] = useState(true)
  const [query, setQuery] = useState("")
  const [plan, setPlan] = useState<MultilingualPlan | null>(null)
  const [results, setResults] = useState<Array<{task: MultilingualPlan["tasks"][number]; result?: MultilingualResult; error?: string}>>([])
  const [progress, setProgress] = useState("")
  const [skipped, setSkipped] = useState<MultilingualPlan["issues"]>([])
  const [ai,setAI]=useState<AISettings>({configured:false,enabled:false,persistent:false,consent:false,model:"deepseek-flash"})
  const [aiMessage,setAIMessage]=useState("")
  const [aiIssues,setAIIssues]=useState<string[]>([])
  const [timings,setTimings]=useState<Record<string,number>>({})
  const [elapsed,setElapsed]=useState(0)
  const aiJob=useRef("")
  const started=useRef(Date.now())
  const cancel = useRef(false)
  const dialog = useRef<HTMLDivElement>(null)
  const latest = useRef({book, scan, choices, defaultLanguage})
  latest.current = {book, scan, choices, defaultLanguage}

  async function guarded(action: () => Promise<void>) {
    cancel.current=false
    started.current=Date.now();setElapsed(0);setBusy(true); setError("")
    try {await action()} catch (reason) {setError(String(reason instanceof Error ? reason.message : reason))} finally {setBusy(false)}
  }
  function makeChoices(document: MultilingualScan, workbook: MultilingualWorkbook, language: string, saved?: MultilingualProject) {
    return document.boards.flatMap((board) => [...new Set(board.groups.map((group) => group.parentId))].map((parent) => {
      const groups = board.groups.filter((group) => group.parentId === parent)
      const old = saved?.choices.find((choice) => groups.some((group) => group.id === choice.groupId))
      const group = groups.find((g) => g.id === old?.groupId) || groups.find((g) => g.language === language) || groups[0]
      let base = autoBindChoice(group, workbook, document)
      if (old && saved?.mappingVersion === mappingVersion) base = restoreTargetIdentities(base, old, group, document)
      if (old && saved?.mappingVersion === mappingVersion && old.signature === group.signature && workbook.rows.some((row) => row.key === old.rowKey)) {
        // Reuse settings but always require confirmation against the fresh scan.
        const bound = base
        const bindings = {...bound.bindings}
        for (const text of group.texts) {
          const previous = old.bindings[text.id], fresh = bindings[text.id]
          if (!previous || (previous.rowKey && !workbook.rows.some((row) => row.key === previous.rowKey))) continue
          bindings[text.id] = {...fresh, ...previous, rowKey: previous.rowKey || old.rowKey, targetIds: {...fresh.targetIds}, targetRegions: {...fresh.targetRegions}}
          for (const code of Object.keys(previous.targetIds || {})) {
            const target = board.groups.find((g) => g.parentId === group.parentId && g.language === code && g.texts.some((t) => t.id === previous.targetIds[code]))
            if (target) {bindings[text.id].targetIds[code] = previous.targetIds[code]; if (previous.targetRegions[code]) bindings[text.id].targetRegions[code] = previous.targetRegions[code]}
          }
        }
        return {...old, bindings, confirmed: false, signature: group.signature}
      }
      return base
    }))
  }
  async function saveConfiguration(currentChoices?:MultilingualChoice[]) {
    const state = latest.current
    if (!state.scan?.path || !state.book) return
    await window.nivo.multilingual.saveProject(state.scan.path, {
      mappingVersion,
      workbookPath: state.book.path, sheet: state.book.sheet, headerRow: state.book.headerRow,
      labelColumn: state.book.labelColumn, columns: state.book.columns,
      defaultLanguage: state.defaultLanguage, choices: currentChoices || state.choices
    })
  }
  async function recognizeChoices(document:MultilingualScan,workbook:MultilingualWorkbook,local:MultilingualChoice[]){
    setAIIssues([]);setAIMessage("");setTimings(current=>{const next={...current};delete next.AI;return next})
    let updated=local
    const status=await window.nivo.ai.status();setAI(status)
    const unresolved=local.filter(choice=>recognitionSummary([choice],document,workbook).pending.has(choice.groupId))
    if(status.enabled&&unresolved.length){
      aiJob.current=crypto.randomUUID();setProgress("AI 正在对齐母版原文与各语种条目；不会制作或修改 PSD…")
      try{
        const result=await window.nivo.multilingual.aiRecognize({jobId:aiJob.current,workbook,scan:document,choices:unresolved})
        if(cancel.current)return local
        updated=applySemanticResults(local,result,document,workbook)
        const allGroups=document.boards.flatMap(board=>board.groups)
        setAIIssues([...new Set(result.issues.map(message=>message.replace(/语言组 (\d+)/g,(_match,id)=>allGroups.find(group=>group.id===Number(id))?.path||`语言组 ${id}`)))])
        setTimings(current=>({...current,AI:result.elapsedMs}));setAIMessage(`AI 识别已完成：${result.requests??"—"} 次请求，${result.tokens} tokens，复用 ${result.cacheHits} 批。未修改 PSD。`)
      }catch(reason){if(cancel.current)return local;setAIIssues([String(reason)]);setAIMessage(`${String(reason)}；已保留本地对应，未修改 PSD`)}
      finally{aiJob.current=""}
    }else setAIMessage(unresolved.length?"当前为纯本地识别。可在设置 → AI 服务启用 DeepSeek 后重新识别。":"本地已完成全部文案对应，无需调用 AI。")
    return updated
  }
  async function scanDocument() {
    const start=performance.now();setProgress("扫描 Photoshop 文档…")
    const document = await request<MultilingualScan>("multilingual.scan", {languages: book ? Object.keys(book.columns) : undefined})
    const saved = document.path ? await window.nivo.multilingual.loadProject(document.path) : null
    const language = saved?.defaultLanguage || defaultLanguage
    let workbook = book
    if (!workbook && saved?.workbookPath) workbook = await request<MultilingualWorkbook>("multilingual.readWorkbook", {path: saved.workbookPath, sheet: saved.sheet, headerRow: saved.headerRow, labelColumn: saved.labelColumn, columns: saved.columns})
    setScan(document); setDefaultLanguage(language); setBook(workbook); setPlan(null)
    const local=workbook?makeChoices(document,workbook,language,saved||undefined):[]
    setChoices(local)
    if(workbook)setChoices(await recognizeChoices(document,workbook,local))
    setActive(0)
    setTimings(current=>({...current,扫描:performance.now()-start}));setProgress("")
  }
  useEffect(() => {
    cancel.current = false
    void guarded(async()=>{
      const context=await window.nivo.backend.request<{documentId:number;path:string}>({method:"multilingual.context",params:{}})
      const saved=context.path?await window.nivo.multilingual.loadProject(context.path):null
      if(saved?.workbookPath)await scanDocument()
      else setProgress("导入需求表后扫描当前文档")
    })
    void window.nivo.ai.status().then(setAI).catch(()=>{})
    const unsubscribe=window.nivo.multilingual.onAIProgress?.(status=>{if(status.jobId===aiJob.current)setProgress(`AI 语义识别 ${status.completed} / ${status.total} · ${(status.elapsedMs/1000).toFixed(1)} 秒 · ${status.tokens} tokens`)})
    const previous = document.activeElement as HTMLElement | null
    dialog.current?.focus()
    return () => {cancel.current = true;if(aiJob.current)void window.nivo.multilingual.aiCancel(aiJob.current);unsubscribe?.();previous?.focus()}
  }, [])
  useEffect(()=>{if(!busy&&!running)return;const timer=setInterval(()=>setElapsed(Math.floor((Date.now()-started.current)/1000)),1000);return ()=>clearInterval(timer)},[busy,running])

  async function importWorkbook(path?: string, config: Record<string, unknown> = {}) {
    const selected = path || await window.nivo.multilingual.chooseWorkbook()
    if (!selected) return
    const start=performance.now();setProgress("读取需求表中的指定文案列…")
    const workbook = await request<MultilingualWorkbook>("multilingual.readWorkbook", {path: selected, ...config})
    setTimings(current=>({...current,表格:performance.now()-start}));setProgress("扫描 Photoshop 图层…")
    const scanStart=performance.now()
    const document = await request<MultilingualScan>("multilingual.scan", {languages: Object.keys(workbook.columns)})
    setTimings(current=>({...current,扫描:performance.now()-scanStart}))
    const saved = document.path ? await window.nivo.multilingual.loadProject(document.path) : null
    const local=makeChoices(document,workbook,defaultLanguage,saved?.workbookPath===workbook.path?saved:undefined)
    setBook(workbook);setScan(document);setChoices(local);setActive(0);setPlan(null)
    setChoices(await recognizeChoices(document,workbook,local));setProgress("")
  }
  function patchChoice(index: number, patch: Partial<MultilingualChoice>) {
    setChoices((current) => current.map((choice, i) => i === index ? {...choice, ...patch} : choice)); setPlan(null)
  }
  function patchBinding(layer: number, patch: Partial<TextBinding>) {
    const choice = choices[active]
    const manual=patch.start!==undefined||patch.end!==undefined||patch.overrides!==undefined
    patchChoice(active, {confirmed: false, bindings: {...choice.bindings, [layer]: {...choice.bindings[layer], ...patch,...(manual?{semantic:undefined,manual:true}:{})}}})
  }
  const groups = useMemo(() => scan?.boards.flatMap((board) => board.groups) || [], [scan])
  const matches = useMemo(() => new Map(groups.map((group) => [group.id, book ? contentMatch(group, book) : null])), [groups, book])
  const groupFor = (choice: MultilingualChoice) => groups.find((group) => group.id === choice.groupId)!
  const boardFor = (group: MultilingualGroup) => scan!.boards.find((board) => board.id === group.boardId)!
  const rowFor = (choice: MultilingualChoice) => book?.rows.find((row) => row.key === choice.rowKey)
  const problemsFor = (choice: MultilingualChoice) => scan ? choiceProblems(choice, groupFor(choice), rowFor(choice), scan, book || undefined) : ["请扫描文档"]
  const current = choices[active], group = current ? groupFor(current) : null, row = current ? rowFor(current) : undefined
  const ready = choices.filter((choice) => choice.selected && choice.confirmed && !problemsFor(choice).length)
  const automaticReady = choices.filter((choice) => choice.selected && !problemsFor(choice).length)
  const recognized=scan&&book?recognitionSummary(choices,scan,book):null
  const skippedGroups = [...new Set(skipped.map((issue) => issue.groupId))]

  async function preflight() {
    if (!scan || !book) return
    if (!ready.length) throw new Error("请先确认至少一个项目的对应和文字区域。")
    await saveConfiguration()
    const next = await request<MultilingualPlan>("multilingual.prepare", {workbook: workbookConfig(book), documentId: scan.documentId, documentPath: scan.path, choices: ready})
    setPlan(next); setStep(2); setResults([])
  }
  async function execute(executionPlan = plan, participants = ready) {
    if (!executionPlan) return
    if(!busy){started.current=Date.now();setElapsed(0)}
    const start=performance.now();cancel.current = false; setRunning(true); setError(""); setResults([])
    const finished: typeof results = [], completedLanguages = new Set<string>()
    try {
      for (let index = 0; index < executionPlan.tasks.length; index++) {
        if (cancel.current) break
        const task = executionPlan.tasks[index]
        setProgress(`${index + 1} / ${executionPlan.tasks.length} · ${task.board} · ${task.language}`)
        try {
          const result = await request<MultilingualResult>("multilingual.execute", {planId: executionPlan.id, taskId: task.id})
          finished.push({task, result}); completedLanguages.add(task.language)
        } catch (reason) {
          finished.push({task, error: String(reason instanceof Error ? reason.message : reason)})
          // A timeout leaves execution uncertain; do not enqueue more writes.
          if (/超时|文档|变化|过期|后端|通信/.test(String(reason))) cancel.current = true
        }
        setResults([...finished])
      }
      setProgress(cancel.current ? "已停止排队；当前组处理完毕，已完成的结果保留" : "执行完成；请检查超出提示并在 Photoshop 中另存或保存")
      setTimings(current=>({...current,生成:performance.now()-start}))
      if (completedLanguages.size){const refreshStart=performance.now();setProgress("刷新快速切换中的语种组…");await onComplete([...new Set([...completedLanguages, ...participants.map((choice) => groupFor(choice).language)])]);setTimings(current=>({...current,刷新:performance.now()-refreshStart}));setProgress("执行完成；请检查超出提示并在 Photoshop 中另存或保存")}
    } catch (reason) {setError(`生成结果已保留，但快速切换刷新失败：${String(reason)}`)}
    finally {setRunning(false); setPlan(null); setChoices((current) => current.map((choice) => ({...choice, confirmed: false})))}
  }
  async function generateAutomatically() {
    if (!scan || !book) return
    cancel.current = false
    started.current=Date.now();setElapsed(0);setBusy(true);setError("");setSkipped([]);setResults([]);setTimings(current=>Object.fromEntries(Object.entries(current).filter(([stage])=>stage==="扫描"||stage==="表格"||stage==="AI")))
    try {
      let automatic = choices.filter((choice) => choice.selected)
      if(cancel.current)return
      automatic=automatic.map(choice=>({...choice,confirmed:Boolean(choice.rowKey)}))
      const preflightStart=performance.now();setProgress("定向复核所选图层与文案…")
      const next = await request<MultilingualPlan>("multilingual.prepare", {workbook: workbookConfig(book), documentId: scan.documentId, documentPath: scan.path, choices: automatic})
      setTimings(current=>({...current,预检:performance.now()-preflightStart}))
      if (cancel.current) return
      setSkipped(next.issues); setStep(2); setPlan(null)
      if (!next.tasks.length) {setProgress("未找到可安全生成的任务；请查看下方未处理原因。所有原图层保持不变。"); return}
      await saveConfiguration(automatic)
      await execute(next, automatic)
    } catch (reason) {setError(String(reason instanceof Error ? reason.message : reason))}
    finally {setBusy(false)}
  }
  function focusLayer(layerId: number) {if (scan) void guarded(async () => {await request("multilingual.focus", {documentId: scan.documentId, layerId})})}
  async function close() {
    if(aiJob.current){cancel.current=true;await window.nivo.multilingual.aiCancel(aiJob.current);setProgress("AI 识别已取消，未写入 Photoshop");return}
    if (running) {cancel.current = true; return}
    if (busy) return
    await saveConfiguration().catch(() => undefined); onClose()
  }

  return createPortal(<div className="ml-overlay">
    <div className="ml-dialog" role="dialog" aria-modal="true" aria-labelledby="ml-title" tabIndex={-1} ref={dialog} onKeyDown={(event) => {
      if (event.key === "Escape") {event.stopPropagation(); void close()}
      if (event.key === "Tab") {
        const nodes = [...(dialog.current?.querySelectorAll<HTMLElement>("button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled)") || [])].filter((node) => node.offsetParent !== null)
        const first = nodes[0], last = nodes.at(-1)
        if (event.shiftKey && (document.activeElement === first || document.activeElement === dialog.current)) {event.preventDefault(); last?.focus()}
        else if (!event.shiftKey && document.activeElement === last) {event.preventDefault(); first?.focus()}
      }
    }}>
      <header className="ml-header"><div><h2 id="ml-title">多语种生成</h2><p>{scan?.document || "正在读取 Photoshop 文档"} · 固定字号 · 只读取语种文案</p></div><button aria-label={running ? "处理完当前组后停止" : "关闭多语种生成"} onClick={() => void close()} disabled={busy}><X size={18} /></button></header>
      <nav className="ml-steps" aria-label="生成步骤">{["自动生成", "高级调整", "执行结果"].map((label, index) => <button key={label} aria-current={step === index ? "step" : undefined} className={step === index ? "active" : ""} disabled={busy || running || (index === 1 && !choices.length)} onClick={() => setStep(index)}>{label}</button>)}</nav>
      {error && <div className="ml-error" role="alert"><AlertTriangle size={16} />{error}</div>}
      <div className="ml-body" aria-busy={busy || running}><fieldset className="ml-fields" disabled={busy || running}>
        {step === 0 && <>
          <div className="ml-toolbar"><button onClick={() => void guarded(() => importWorkbook())} disabled={busy}><FileSpreadsheet size={16} />导入需求表</button><button disabled={busy} onClick={() => void guarded(scanDocument)}><RefreshCw size={15} />重新识别</button><label>默认母版<select disabled={!book || busy} value={defaultLanguage} onChange={(event) => {
            const language=event.target.value;setDefaultLanguage(language);setPlan(null)
            if(scan&&book)void guarded(async()=>{const local=makeChoices(scan,book,language);setChoices(local);setChoices(await recognizeChoices(scan,book,local));setProgress("")})
          }}>{[...new Set([defaultLanguage, ...Object.keys(book?.columns || {})])].map((code) => <option key={code}>{code}</option>)}</select></label></div>
          <div className="ml-toolbar"><span>AI 辅助识别：{ai.enabled?"DeepSeek 已启用":"未启用"} · 密钥由设置统一管理</span>{onOpenAISettings&&<button onClick={()=>void guarded(async()=>{await saveConfiguration();onOpenAISettings()})}>设置 AI 服务</button>}</div>
          {aiMessage&&<p role="status" className="ml-help">{aiMessage}</p>}
          {!!aiIssues.length&&<details className="ml-import-config"><summary>识别异常 · {aiIssues.length} 项（有效对应已保留）</summary>{aiIssues.map((message,index)=><p key={index}>{message}</p>)}</details>}
          {book && <details className="ml-import-config"><summary>{book.path.split(/[\\/]/).at(-1)} · {book.sheet} · 表头第 {book.headerRow} 行 · 检查列设置</summary>
            <form key={`${book.sheet}-${book.headerRow}-${book.fingerprint}`} onSubmit={(event) => {
              event.preventDefault(); const fields = new FormData(event.currentTarget), columns: Record<string, string> = {}
              for (const [name, value] of fields) if (name.startsWith("lang-") && String(value).trim()) columns[name.slice(5)] = String(value).trim().toUpperCase()
              void guarded(() => importWorkbook(book.path, {sheet: fields.get("sheet"), headerRow: Number(fields.get("header")), labelColumn: fields.get("label"), columns}))
            }}><div className="ml-config-grid"><label>工作表<select name="sheet" defaultValue={book.sheet}>{book.sheets.map((sheet) => <option key={sheet}>{sheet}</option>)}</select></label><label>表头行<input name="header" type="number" min="1" defaultValue={book.headerRow} /></label><label>卖点名称列<input name="label" defaultValue={book.labelColumn} /></label>{Object.entries(book.columns).map(([code, column]) => <label key={code}>{code} 文案列<input name={`lang-${code}`} defaultValue={column} /></label>)}</div><p>只读取上述文案列及卖点名称。设计备注不参与生成；清空某语种列即可排除它。</p><button disabled={busy}>重新读取并匹配</button></form>
          </details>}
          {!book && <p className="ml-empty">导入 Excel 后先定位 EN、DE 等语种列，再匹配母版文案；已启用 AI 时会自动对齐复杂条目。识别阶段不修改 PSD，完成后点击“一键生成”。首次请用 PSD 副本验证。</p>}
          {book && <><div className="ml-list-heading"><span>{choices.length} 个母版组 · {automaticReady.length} 项可自动生成 · {choices.filter((choice) => problemsFor(choice).length).length} 项需检查或跳过</span><label><input type="checkbox" checked={onlyReview} onChange={(event) => setOnlyReview(event.target.checked)} />仅看需处理</label></div>
            <div className="ml-toolbar"><label>查找画板或文案<input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="画板、卖点或母版文案" /></label></div>
            <p className="ml-help">文案对应 {recognized?.sources} / {recognized?.sourceTotal} 条 · 译文对齐 {recognized?.translations} / {recognized?.translationTotal} 项。制作仅使用已识别绑定，不再调用 AI；字体、混合样式或目标图层问题单独报告。</p>
            {choices.map((choice, index) => {
              const source = groupFor(choice), board = boardFor(source), row = rowFor(choice), problems = problemsFor(choice),copyReady=!recognitionSummary([choice],scan!,book).pending.size
              if (onlyReview && !problems.length) return null
              if (query && !normalizedCopy([board.name, source.path, row?.label, ...source.texts.map((text) => text.text)].join(" ")).includes(normalizedCopy(query))) return null
              const match = matches.get(source.id)!
              const candidates = match.ranked.filter((candidate) => candidate.exact).map((candidate) => candidate.row)
              const ordered = match.ranked.map((candidate) => candidate.row)
              return <section key={choice.groupId} className="ml-mapping-row">
                <div className="ml-mapping-summary"><label className="ml-select-row"><input type="checkbox" checked={choice.selected} onChange={(event) => patchChoice(index, {selected: event.target.checked})} /><strong>{board.name} · {source.language}</strong></label><button onClick={() => focusLayer(source.id)}>在 PS 中定位</button><button onClick={() => {setActive(index); setStep(1)}}>检查文字与区域</button></div>
                <p><strong>{row ? [...new Set(Object.values(choice.bindings).map((binding) => book.rows.find((r) => r.key === (binding.rowKey || choice.rowKey))).filter(Boolean).map((r) => `${r!.label || "文案"} · 第 ${r!.row} 行`))].join(" ／ ") : "未找到可直接使用的文案"}</strong> · {choice.confirmed && !problems.length ? "已确认" : !problems.length ? "可一键生成" : copyReady?"文案已全部对应，制作条件需处理":match.reason}</p>
                <details className="ml-mapping-details"><summary>调整对应 · {source.path || board.name} · 组 ID {source.id}</summary>
                <div className="ml-mapping-fields"><label>母版组<select value={source.id} onChange={(event) => {
                  const next = groups.find((g) => g.id === Number(event.target.value))!
                  setChoices((current) => current.map((c, i) => i === index ? bindChoice(next, contentMatch(next, book).automatic, scan!, Object.keys(book.columns)) : c)); setPlan(null)
                }}>{board.groups.filter((g) => g.parentId === source.parentId).map((g) => <option value={g.id} key={g.id}>{g.language} · {g.texts.length} 条文字 · {g.id}</option>)}</select></label>
                  <label>对应卖点行<select value={choice.rowKey} onChange={(event) => {
                    const next = bindChoice(source, book.rows.find((r) => r.key === event.target.value), scan!, Object.keys(book.columns)); patchChoice(index, {...next, selected: choice.selected})
                  }}><option value="">请选择对应行</option>{ordered.map((r) => <option key={r.key} value={r.key}>第 {r.row} 行 · {r.label || "未命名卖点"}{candidates.includes(r) ? " · 文案匹配" : ""}</option>)}</select></label>
                </div>
                </details>
                <p>{source.texts.map((text) => text.text.replace(/\r|\n/g, " ")).join(" ／ ")}</p>
                {!!problems.length && <small>{problems.slice(0, 2).join("；")}</small>}
              </section>
            })}
            {onlyReview && choices.length > 0 && choices.every((choice) => !problemsFor(choice).length) && <p className="ml-empty">全部文案已就绪，无需逐项确认。点击“一键生成”即可；取消“仅看需处理”可查看详细对应。</p>}
            {!choices.length && <p>未发现语言组。请在画板中建立 EN 或对应语种名称的组，保留可编辑文字后重新扫描。</p>}
          </>}
        </>}
        {step === 1 && current && group && <>
          <div className="ml-toolbar"><label>当前母版<select value={active} onChange={(event) => setActive(Number(event.target.value))}>{choices.map((choice, index) => <option key={choice.groupId} value={index}>{boardFor(groupFor(choice)).name} · {groupFor(choice).language} · {choice.groupId}</option>)}</select></label><span>第 {row?.row || "—"} 行 · {row?.label || "请先对应卖点行"}</span></div>
          <div className="ml-targets"><span>目标语种</span>{Object.keys(book?.columns || {}).filter((code) => code !== group.language).map((code) => <label key={code}><input type="checkbox" checked={current.targets.includes(code)} onChange={(event) => patchChoice(active, {confirmed: false, targets: event.target.checked ? [...current.targets, code] : current.targets.filter((x) => x !== code)})} />{code}</label>)}</div>
          <p className="ml-help">沿用原对齐、定位点、字号和文字框，仅超出画板时尝试换行。需要调整布局时，请在 Photoshop 修改后重新扫描。智能对象内部文字不参与。{!scan?.path && "当前 PSD 尚未保存，对应设置仅在本次使用。"}</p>
          {group.texts.map((text) => {
            const binding = current.bindings[text.id], textRow = book?.rows.find((r) => r.key === binding.rowKey) || row, parts = splitCopy(textRow?.texts[group.language] || "")
            return <section className="ml-text" key={text.id}>
              <div className="ml-text-heading"><strong>{text.text.replace(/\r|\n/g, " ")}</strong><span>第 {textRow?.row || "—"} 行 · {text.font} · {text.size.toFixed(2)} pt（母版原值）</span><button onClick={() => focusLayer(text.id)} disabled={busy}>定位图层</button></div>
              <div className="ml-fragments"><label>文案起始片段<select value={binding.start} onChange={(event) => patchBinding(text.id, {start: Number(event.target.value), end: Number(event.target.value) + 1, manual: true, overrides: {}, targetIds: {}, targetRegions: {}})}><option value={-1}>请选择</option>{parts.map((part, i) => <option value={i} key={i}>{i + 1}. {part}</option>)}</select></label><label>结束片段<select value={binding.end} onChange={(event) => patchBinding(text.id, {end: Number(event.target.value), manual: true, overrides: {}, targetIds: {}, targetRegions: {}})}><option value={-1}>请选择</option>{parts.map((part, i) => i >= binding.start && <option key={i} value={i + 1}>{i + 1}. {part}</option>)}</select></label></div>
              <p className="ml-help">对齐 {text.alignment.split(".").at(-1)} · 定位点 {text.position.map(value=>value.toFixed(1)).join(", ")} px{text.frame?` · 原文字框 ${text.frame.width.toFixed(1)} × ${text.frame.height.toFixed(1)} px`:" · 点文字按画板边界换行"}</p>
              <details><summary>各语种文案与已有图层</summary>{current.targets.map((code) => {
                const targets = boardFor(group).groups.filter((g) => g.parentId === group.parentId && g.language === code)
                const target = targets.length === 1 ? targets[0] : null
                const targetText = target?.texts.find((t) => t.id === binding.targetIds[code])
                const dstParts = splitCopy(textRow?.texts[code] || ""), expected = dstParts.slice(Math.max(0, binding.start), Math.max(0, binding.end)).join(" ")
                return <div className="ml-target-copy" key={code}><strong>{code} · {targets.length ? "更新已有组" : "从母版新建"}</strong>
                  <label>目标文案{binding.overrides[code] === undefined ? <span className="ml-copy-value">{dstParts.length === parts.length ? expected || "尚未指定片段" : "分段数量不同，请指定此位置的目标内容"}</span> : null}
                    <textarea rows={2} value={binding.overrides[code] ?? ""} placeholder="需要手动指定时填写原文档中的目标文案" onChange={(event) => {
                      const overrides = {...binding.overrides}; if (event.target.value) overrides[code] = event.target.value; else delete overrides[code]; patchBinding(text.id, {overrides})
                    }} /></label>
                  {target && <><label>目标文字图层<select value={binding.targetIds[code] ?? ""} onChange={(event) => {
                    const t = target.texts.find((t) => t.id === Number(event.target.value))
                    const targetIds = {...binding.targetIds}, targetRegions = {...binding.targetRegions}
                    if (t) {targetIds[code] = t.id; targetRegions[code] = suggestRegion(t, target, boardFor(group).rect)} else {delete targetIds[code]; delete targetRegions[code]}
                    patchBinding(text.id, {targetIds, targetRegions})
                  }}><option value="">请选择目标图层</option>{target.texts.map((t) => <option value={t.id} key={t.id}>{t.name} · {t.text.replace(/\r|\n/g, " ")}</option>)}</select></label>
                    {targetText && <span>{targetText.font} · {targetText.size.toFixed(2)} pt · {targetText.alignment.split(".").at(-1)} · 定位点 {targetText.position.map(value=>value.toFixed(1)).join(", ")} px（保留已有布局）</span>}
                  </>}
                  {targets.length > 1 && <p className="error-notice" role="alert">存在多个同名语种组，请先在 Photoshop 整理后重新扫描。</p>}
                </div>
              })}</details>
            </section>
          })}
          {!!problemsFor(current).length && <div className="ml-problems"><strong>需要处理</strong>{problemsFor(current).map((message) => <p key={message}>{message}</p>)}</div>}
          <label className="ml-confirm"><input type="checkbox" checked={current.confirmed} disabled={!!problemsFor(current).length} onChange={(event) => patchChoice(active, {confirmed: event.target.checked})} />我已确认此母版的卖点对应和目标文字</label>
        </>}
        {step === 2 && <>
          <p className="ml-help">每个目标语言组独立提交，失败会恢复该组。执行不自动保存 PSD；完成后请在 Photoshop 检查并保存。取消在当前组处理完后生效。</p>
          {plan && <><h3>执行预检 · {plan.tasks.length} 个任务</h3>{plan.tasks.map((task) => <div className="ml-task" key={task.id}><span>{task.board}</span><strong>{task.language}</strong><span>{task.mode === "create" ? "新建组" : "更新已有文字"} · {task.count} 处</span></div>)}{plan.issues.map((issue, index) => <p className="ml-warning" key={index}>{issue.language} · {issue.message}</p>)}</>}
          {progress && <p role="status">{progress}</p>}
          {aiMessage&&<p className="ml-help" role="status">{aiMessage}</p>}
          {!!aiIssues.length&&<details className="ml-problems"><summary>AI 识别中需检查的项目（{aiIssues.length}）</summary>{aiIssues.map((issue,index)=><p key={index}>{issue}</p>)}</details>}
          {!!skipped.length && <details open className="ml-problems"><summary>{skippedGroups.length} 个母版组存在未处理任务（未处理的语种不会改动）</summary>{skippedGroups.map((groupId) => <details key={groupId}><summary>{groups.find((group) => group.id === groupId)?.path || `组 ${groupId}`}</summary>{skipped.filter((issue) => issue.groupId === groupId).map((issue, index) => <p key={index}>{issue.language || ""} · {issue.message}</p>)}<button disabled={busy || running} onClick={() => focusLayer(groupId)}>在 PS 中定位</button></details>)}</details>}
          {results.map(({task, result, error}) => <section className="ml-result" key={task.id}><strong>{task.board} · {task.language} · {error ? "未完成" : "已完成"}</strong>{error && <p className="error-notice" role="alert">{error}</p>}{result?.issues.map((issue, index) => <div className="ml-warning" key={index}><AlertTriangle size={15} /><span>{issue.message}</span><button disabled={running || busy} onClick={() => focusLayer(issue.layerId)}>定位图层</button></div>)}{result && !result.issues.length && <p>未检测到区域超出</p>}</section>)}
          {!plan && !results.length && <p className="ml-empty">确认项目后执行预检，准备好才会写入 Photoshop。</p>}
        </>}
      </fieldset></div>
      <footer className="ml-footer"><span>{busy||running?`${progress||"读取和核验"} · 已用 ${elapsed} 秒`:`${automaticReady.length} / ${choices.length} 项可自动生成`}{!busy&&!running&&Object.entries(timings).map(([stage,ms])=>` · ${stage} ${(ms/1000).toFixed(1)}s`)}</span><div>
        <button onClick={() => void close()} disabled={busy && !running && !aiJob.current}>{aiJob.current?"取消 AI 识别":running ? "处理完当前组后停止" : "关闭"}</button>
        {step < 2 && <><button disabled={busy || running || !ready.length} onClick={() => void guarded(preflight)}>执行预检</button><button className="primary" disabled={busy || running || !book || !choices.some((choice) => choice.selected)} onClick={() => void generateAutomatically()}><Check size={15} />一键生成</button></>}
        {step === 2 && plan && <button className="primary" disabled={busy || running || !plan.tasks.length} onClick={() => void execute()}>执行 {plan.tasks.length} 个任务</button>}
        {step === 2 && !plan && !running && results.length > 0 && <button disabled={busy} onClick={() => void guarded(async () => {await scanDocument(); setStep(0); setProgress("")})}>重新扫描与检查</button>}
      </div></footer>
    </div>
  </div>, document.body)
}
