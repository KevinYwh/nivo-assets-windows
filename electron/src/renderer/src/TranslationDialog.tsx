import {useEffect,useMemo,useRef,useState} from "react"
import {createPortal} from "react-dom"
import type {WorkbenchPanelProps} from "./workbenchModel"
import {AlertTriangle,Check,RefreshCw,X} from "lucide-react"
import type {AISettings,MultilingualPlan,MultilingualResult,MultilingualScan} from "../../shared/multilingual"
import type {TranslationIssue,TranslationProgress,TranslationResult} from "../../shared/translation"
import {DEFAULT_TRANSLATION_LANGUAGES,DEFAULT_TRANSLATION_PREFERENCES,EXTRA_TRANSLATION_LANGUAGES,translationLanguageLabel} from "../../shared/translation"
import {translationBlockingIssues} from "../../shared/translationStyles"
import {OperationErrorDialog} from './OperationErrorDialog'
import {BRAND_RULE_VERSION,defaultBrandTranslationRules,type BrandTranslationRules} from "../../shared/brandTranslation"
import {acceptsTranslationScan,cleanTranslationPreferences,currentTranslationGroups,editTranslation,editTranslationSegment,parseProtectedTerms,previewIsCurrent,stopAfterTranslationFailure,translationSnapshotKey,translationSources,translationWork} from "./translationModel"

type Stage="idle"|"scanning"|"checking"|"translating"|"preflight"|"generating"|"refreshing"
const stageNames:Record<Stage,string>={idle:"就绪",scanning:"扫描 EN 母版",checking:"检查设置",translating:"翻译文案",preflight:"生成预检",generating:"生成语种组",refreshing:"刷新快速切换"}
const emptyAI:AISettings={configured:false,enabled:false,persistent:false,consent:false,model:"deepseek-flash"}
const request=<T,>(method:"multilingual.scan"|"multilingual.prepareTranslation"|"multilingual.execute"|"multilingual.focus",params:Record<string,unknown>)=>window.nivo.backend.request<T>({method,params})
const seconds=(value:number)=>(value/1000).toFixed(1)

export function TranslationDialog({onClose,onComplete,onOpenAISettings,initialApp="PS",embedded=false,active=true,refreshVersion=0,onBusyChange,onDocument}:{onClose():void;onComplete(languages:string[],app:"PS"|"AI"):Promise<void>;onOpenAISettings?():void;initialApp?:"PS"|"AI"} & WorkbenchPanelProps) {
  const refreshSeen=useRef(refreshVersion)
  const [sourceQuery,setSourceQuery]=useState("")
  const [adobeApp,setAdobeApp]=useState<"PS"|"AI">(initialApp)
  const appName=adobeApp==="AI"?"Illustrator":"Photoshop",unit=adobeApp==="AI"?"图层":"组",fileKind=adobeApp==="AI"?"AI 工程":"PSD"
  const [scan,setScan]=useState<MultilingualScan|null>(null),[selected,setSelected]=useState<number[]>([])
  const [languages,setLanguages]=useState<string[]>([...DEFAULT_TRANSLATION_LANGUAGES]),[termText,setTermText]=useState("")
  const [ai,setAI]=useState<AISettings>(emptyAI),[stage,setStage]=useState<Stage>("scanning"),[error,setErrorText]=useState("")
  const [failure,setFailure]=useState<{message:string;phase:Stage;app:'PS'|'AI'}|null>(null),[showFailure,setShowFailure]=useState(false),[softwareVersion,setSoftwareVersion]=useState('未取得')
  const [preview,setPreview]=useState<{key:string;result:TranslationResult}|null>(null),[consumed,setConsumed]=useState(false)
  const [issues,setIssues]=useState<TranslationIssue[]>([]),[progress,setProgress]=useState<TranslationProgress|null>(null)
  const [outcomes,setOutcomes]=useState<Array<{task:MultilingualPlan["tasks"][number];result?:MultilingualResult;error?:string}>>([])
  const [generationCount,setGenerationCount]=useState({completed:0,total:0}),[timings,setTimings]=useState<Record<string,number>>({}),[elapsed,setElapsed]=useState(0)
  const [message,setMessage]=useState("")
  const [brandRules,setBrandRules]=useState<BrandTranslationRules|null>(null),[brandReadFailed,setBrandReadFailed]=useState(false)
  const [stopping,setStopping]=useState(false)
  const progressDialog=useRef<HTMLElement>(null)
  const dialog=useRef<HTMLDivElement>(null),mounted=useRef(true),stopped=useRef(false),networkJob=useRef("")
  const initializationGeneration=useRef(0),scanGeneration=useRef(0)
  const stageRef=useRef<Stage>("scanning"),stageStarted=useRef(performance.now()),runStarted=useRef(performance.now())
  const busy=stage!=="idle",terms=useMemo(()=>parseProtectedTerms(termText),[termText])
  function setError(value:string,phase:Stage=stageRef.current,ownerApp=adobeApp){setErrorText(value);if(value){setFailure({message:value,phase,app:ownerApp});setShowFailure(true)}else{setFailure(null);setShowFailure(false)}}
  const sources=useMemo(()=>scan?translationSources(scan):[],[scan])
  const work=useMemo(()=>scan?translationWork(scan,selected,languages):null,[scan,selected,languages])
  const snapshotKey=scan?translationSnapshotKey(scan,selected,languages,terms):""
  const hasPreview=previewIsCurrent(preview,snapshotKey,consumed)
  const aiReady=ai.configured&&ai.enabled&&ai.consent
  useEffect(()=>{
    let alive=true
    const refresh=()=>{void window.nivo.ai.loadTranslationRules?.().then(value=>{if(alive){setBrandRules(value);setBrandReadFailed(false)}}).catch(()=>{if(alive)setBrandReadFailed(true)})}
    refresh()
    const off=window.nivo.ai.onTranslationRulesChanged?.(()=>{
      refresh()
    if(stageRef.current==="idle"){setPreview(null);setMessage("品牌翻译规则已更新，旧预览已清除；下次翻译按新规则处理，已有语种不会覆盖。")}
    })
    return()=>{alive=false;off?.()}
  },[])

  function transition(next:Stage) {
    const now=performance.now(),previous=stageRef.current
    if(mounted.current&&previous!=="idle")setTimings(current=>({...current,[stageNames[previous]]:(current[stageNames[previous]]||0)+now-stageStarted.current}))
    stageRef.current=next;stageStarted.current=now
    if(next==="idle")setStopping(false)
    if(mounted.current)setStage(next)
  }
  function invalidate() {setPreview(null);setIssues([]);setOutcomes([]);setMessage("");setProgress(null);setGenerationCount({completed:0,total:0})}
  async function persist() {await window.nivo.translation.savePreferences({targetLanguages:languages,protectedTerms:terms,app:adobeApp})}
  async function scanDocument(targets=languages,owner=initializationGeneration.current,targetApp=adobeApp) {
    if(!mounted.current||owner!==initializationGeneration.current)return
    const invocation={owner,scan:++scanGeneration.current}
    const current=()=>acceptsTranslationScan(invocation,{owner:initializationGeneration.current,scan:scanGeneration.current},mounted.current)
    stopped.current=false;runStarted.current=performance.now();setElapsed(0);transition("scanning");setError("");invalidate();setScan(null);setSelected([])
    try {
      const [document,status]=await Promise.all([request<MultilingualScan>("multilingual.scan",{app:targetApp,languages:[...new Set(["EN",...DEFAULT_TRANSLATION_LANGUAGES,...EXTRA_TRANSLATION_LANGUAGES,...targets])]}),window.nivo.ai.status().catch(()=>emptyAI)])
      if(!current()||stopped.current)return
      onDocument?.(document.document)
      setScan({...document,app:targetApp});setConsumed(false);setAI(status);setSelected(translationSources(document).filter(source=>source.eligible).map(source=>source.group.id))
      setMessage("只读取 EN 母版，尚未调用翻译服务，也未修改工程文档。")
    }catch(reason){if(current()&&!stopped.current)setError(String(reason instanceof Error?reason.message:reason),'scanning',targetApp)}
    finally{if(current())transition("idle")}
  }
  useEffect(()=>{
    mounted.current=true;stopped.current=false
    void window.nivo.system?.version?.().then(version=>{if(mounted.current)setSoftwareVersion(version)}).catch(()=>{})
    const owner=++initializationGeneration.current
    let alive=true
    const previous=document.activeElement as HTMLElement|null;dialog.current?.focus()
    const unsubscribe=window.nivo.translation.onProgress(status=>{if(alive&&mounted.current&&owner===initializationGeneration.current&&status.jobId===networkJob.current)setProgress(status)})
    void (async()=>{
      const [preferences,status]=await Promise.all([
        window.nivo.translation.loadPreferences().catch(()=>DEFAULT_TRANSLATION_PREFERENCES),
        window.nivo.ai.status().catch(()=>emptyAI),
      ])
      if(!alive||!mounted.current||owner!==initializationGeneration.current)return
      const clean=cleanTranslationPreferences(preferences);setLanguages(clean.targetLanguages);setTermText(clean.protectedTerms.join("\n"));setAI(status)
      if(stopped.current){setMessage("已停止初始化；没有发起翻译或修改工程文档。");transition("idle");return}
      await scanDocument(clean.targetLanguages,owner)
    })()
    return ()=>{alive=false;mounted.current=false;stopped.current=true;initializationGeneration.current++;scanGeneration.current++;if(networkJob.current)void window.nivo.translation.cancel(networkJob.current).catch(()=>{});unsubscribe();previous?.focus()}
  },[])
  useEffect(()=>{if(!busy)return;const timer=setInterval(()=>setElapsed(performance.now()-runStarted.current),1000);return()=>clearInterval(timer)},[busy])
  useEffect(()=>{
    if(!busy)return
    const previous=document.activeElement as HTMLElement|null
    progressDialog.current?.focus()
    return ()=>{if(previous?.isConnected&&!previous.closest('fieldset:disabled'))previous.focus();else dialog.current?.focus()}
  },[busy])

  useEffect(()=>{if(active)onBusyChange?.(busy)},[busy,active])
  useEffect(()=>()=>onBusyChange?.(false),[])
  useEffect(()=>{if(active&&!busy&&refreshSeen.current!==refreshVersion){refreshSeen.current=refreshVersion;void scanDocument()}},[active,busy,refreshVersion])
  useEffect(()=>{if(embedded&&scan&&!busy)void persist().catch(()=>{})},[languages,termText])

  async function stop() {
    setStopping(true)
    stopped.current=true
    setMessage(stageRef.current==="translating"?"正在停止翻译请求；已返回的译文会保留，未执行的生成任务不会启动。":"当前步骤完成后停止；已完成的语种组保留。")
    if(networkJob.current)await window.nivo.translation.cancel(networkJob.current).catch(()=>{})
  }
  async function close() {
    if(stageRef.current!=="idle"){await stop();return}
    await persist().catch(()=>{});onClose()
  }
  async function openAISettings() {
    if (stageRef.current !== "idle" || !onOpenAISettings) return
    try {await persist();onOpenAISettings()} catch (reason) {setError(String(reason instanceof Error ? reason.message : reason))}
  }
  async function focus(layerId:number) {
    if(!scan||busy)return
    try{const result=await request<{message?:string}>("multilingual.focus",{app:adobeApp,documentId:scan.documentId,layerId});if(result.message)setMessage(result.message)}catch(reason){setError(String(reason))}
  }
  async function apply(result:TranslationResult,key:string) {
    if(!scan||key!==snapshotKey||consumed)throw new Error("母版、选择或语种已变化，请重新扫描或翻译预览。")
    const groups=currentTranslationGroups(result,scan,selected)
    if(!groups.length)throw new Error("没有可应用到当前母版的译文。")
    transition("preflight");setMessage("核验当前文档和图层；已有语种组保持原样。")
    const plan=await request<MultilingualPlan>("multilingual.prepareTranslation",{app:adobeApp,documentId:scan.documentId,documentPath:scan.path,groups,targetLanguages:languages,protectedTerms:result.protectedTerms||terms})
    if(!mounted.current)return
    setIssues([...result.issues,...plan.issues])
    setGenerationCount({completed:0,total:plan.tasks.length})
    if(stopped.current){setMessage("已停止，译文预览保留；未修改新的语种组。");return}
    if(!plan.tasks.length){setMessage("没有可生成任务。已有语种不会覆盖，其余原因见下方报告。");return}
    transition("generating")
    const finished:typeof outcomes=[],completedLanguages=new Set<string>()
    for(const task of plan.tasks) {
      if(stopped.current||!mounted.current)break
      setMessage(`${task.board} · ${task.language}`)
      try {
        const generated=await request<MultilingualResult>("multilingual.execute",{planId:plan.id,taskId:task.id})
        finished.push({task,result:generated});completedLanguages.add(task.language)
      }catch(reason){
        const detail=String(reason instanceof Error?reason.message:reason),mustStop=stopAfterTranslationFailure(detail)
        finished.push({task,error:detail})
        setError(`${task.board} · ${task.language} 未完成：${detail}${mustStop?"。为避免状态异常，后续任务已停止。":"。该组已保留失败记录，继续其他可执行任务。"}`)
        if(mustStop)stopped.current=true
      }
      if(!mounted.current)break
      setConsumed(true);setOutcomes([...finished]);setGenerationCount({completed:finished.length,total:plan.tasks.length})
    }
    if(!mounted.current)return
    if(completedLanguages.size) {
      transition("refreshing")
      try{await onComplete(["EN",...completedLanguages],adobeApp)}catch(reason){setError(`生成已保留，但快速切换刷新失败：${String(reason)}`)}
    }
    setMessage(`${stopped.current?"已停止。":"处理结束。"}成功 ${finished.filter(item=>item.result).length} 个语种${unit}，失败 ${finished.filter(item=>item.error).length} 个。未自动保存 ${fileKind}，请检查后另存或保存。`)
  }
  async function run(generate:boolean) {
    if(!scan||stageRef.current!=="idle")return
    stopped.current=false;runStarted.current=performance.now();setElapsed(0);setTimings({});setError("")
    transition("checking")
    try {
      await persist()
      if(stopped.current||!mounted.current)return
      if(hasPreview&&preview) {
        if(generate)await apply(preview.result,preview.key)
        else setMessage("沿用当前译文预览；未再次请求翻译服务。")
        return
      }
      if(consumed)throw new Error("本次扫描已用于生成。请重新扫描，避免重复创建语种组。")
      if(!work?.taskCount)throw new Error("请选择可用 EN 母版及尚未存在的目标语种。")
      const status=await window.nivo.ai.status();setAI(status)
      if(stopped.current||!mounted.current)return
      if(!status.configured||!status.enabled||!status.consent)throw new Error("请先在 AI 服务设置中配置并启用服务、允许发送文案。")
      transition("translating");setOutcomes([]);setIssues([]);setMessage("仅发送所选 EN 文案与受保护词，不上传工程文件或图片。")
      const jobId=crypto.randomUUID();networkJob.current=jobId;setProgress({jobId,completed:0,total:work.uniqueTextCount,elapsedMs:0,tokens:0,requests:0})
      const result=await window.nivo.translation.translate({jobId,scan,groupIds:work.pending.map(source=>source.group.id),targetLanguages:languages,protectedTerms:terms})
      if(!mounted.current)return
      const checked={...result,groups:currentTranslationGroups(result,scan,selected)}
      setPreview({key:snapshotKey,result:checked});setIssues(result.issues)
      if(generate&&!stopped.current&&checked.groups.length)await apply(checked,snapshotKey)
      else setMessage(stopped.current?"已停止；已返回的译文保留在预览中，未自动修改工程文档。":"翻译预览已准备好。可直接编辑，再点击“应用译文”，不会重新请求 AI。")
    }catch(reason){if(mounted.current)setError(String(reason instanceof Error?reason.message:reason))}
    finally{networkJob.current="";transition("idle")}
  }
  function edit(groupId:number,layerId:number,language:string,value:string) {
    setPreview(current=>current?{...current,result:{...current.result,groups:editTranslation(current.result.groups,groupId,layerId,language,value)}}:current)
  }
  function editSegment(groupId:number,layerId:number,language:string,index:number,value:string) {
    setPreview(current=>current?{...current,result:{...current.result,groups:editTranslationSegment(current.result.groups,groupId,layerId,language,index,value)}}:current)
  }

  const sourceList=<details className="translation-source-list" open={embedded||sources.length>0&&sources.length<=6}>
        <summary>选择 EN 母版（{selected.length} / {sources.length}）</summary>
        {embedded&&<label className="workbench-search">查找母版<input aria-label="查找 EN 母版" value={sourceQuery} onChange={event=>setSourceQuery(event.target.value)} placeholder="画板或母版名称"/></label>}
        <div className="ml-toolbar"><button disabled={!sources.some(source=>source.eligible)} onClick={()=>{setSelected(sources.filter(source=>source.eligible).map(source=>source.group.id));invalidate()}}>全选可用母版</button><button disabled={!selected.length} onClick={()=>{setSelected([]);invalidate()}}>取消选择</button></div>
        {sources.filter(source=>!sourceQuery||`${source.boardName} ${source.group.path||""}`.toLocaleLowerCase().includes(sourceQuery.toLocaleLowerCase())).map(source=><section className="ml-mapping-row" key={source.group.id}>
          <div className="ml-mapping-summary"><label className="ml-select-row"><input type="checkbox" disabled={!source.eligible} checked={selected.includes(source.group.id)} onChange={event=>{setSelected(current=>event.target.checked?[...current,source.group.id]:current.filter(id=>id!==source.group.id));invalidate()}}/><strong>{source.boardName} · EN · {unit} {source.group.id}</strong></label><button onClick={()=>void focus(source.group.id)}>在 {adobeApp} 中定位</button></div>
          <p>{source.group.path||source.group.name} · {source.group.texts.length} 条文字 · 已有 {source.existing.join("、")||"无其他语种"}</p>
          {!source.eligible&&<small>{translationBlockingIssues(source.group).join("；")||"文字或样式片段未完整读取，请重新扫描；缺字体、锁定等问题需先处理"}</small>}
        </section>)}
      </details>
  const content=<div className={embedded?"workbench-embedded":"ml-overlay"}><div ref={dialog} className={`ml-dialog translation-dialog ${embedded?"workbench-content":""}`} role={embedded?"region":busy?"region":"dialog"} aria-modal={embedded||busy?undefined:true} aria-label={embedded?"多语种生成":undefined} aria-labelledby={embedded?undefined:"translation-title"} tabIndex={-1} onKeyDown={event=>{
    if(showFailure&&!busy)return
    if(event.key==="Escape"&&(!embedded||busy)){event.stopPropagation();void close()}
    if(event.key==="Tab"&&(!embedded||busy)) {
      const root=busy?progressDialog.current:dialog.current
      const nodes=[...(root?.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled),summary')||[])].filter(node=>node.offsetParent!==null)
      const first=nodes[0],last=nodes.at(-1)
      if(!nodes.length){event.preventDefault();root?.focus()}
      else if(event.shiftKey&&(document.activeElement===first||document.activeElement===root)){event.preventDefault();last?.focus()}
      else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first?.focus()}
    }
  }}>
    {!embedded&&<header className="ml-header" aria-hidden={busy}><div><h2 id="translation-title">EN 多语种生成 · {appName}</h2><p>{scan?.document||`正在读取 ${appName} 文档`} · 区域文本框内适配 · 点文字保持字号 · 不需要需求表</p></div><button disabled={busy} aria-label="关闭翻译生成" onClick={()=>void close()}><X size={18}/></button></header>}
    {error&&<div className="ml-error" role="alert"><AlertTriangle size={16}/><span>操作未完成，请查看错误指引和生成结果。</span><button disabled={busy} onClick={()=>setShowFailure(true)}>查看错误详情</button></div>}
    {!busy&&sources.some(source=>!source.eligible)&&<button onClick={()=>setError(sources.filter(source=>!source.eligible).map(source=>source.group.issues.join('；')).join('\n')||'部分母版文字或排版属性无法安全读取，请检查扫描结果。','scanning')}>扫描问题与处理指引</button>}
    <div className={embedded?"workbench-split":"ml-standalone-body"}>
    {embedded&&<aside className="workbench-object-list" aria-hidden={busy}><fieldset disabled={busy} className="ml-fields">{sourceList}</fieldset></aside>}
    <div className="ml-body" aria-busy={busy} aria-hidden={busy}><fieldset className="ml-fields" disabled={busy}>
      <div className="ml-toolbar">{!embedded&&<><label>应用 <select aria-label="多语种目标应用" value={adobeApp} onChange={event=>{const next=event.target.value as "PS"|"AI";setAdobeApp(next);void scanDocument(languages,initializationGeneration.current,next)}}><option value="PS">Photoshop</option><option value="AI">Illustrator</option></select></label><button onClick={()=>void scanDocument()}><RefreshCw size={15}/>重新扫描</button></>}<span>{sources.length} 个 EN 母版 · 已选 {selected.length} 个 · 待新增 {work?.taskCount||0} 个语种{unit}</span>{onOpenAISettings&&<button onClick={()=>void openAISettings()}>AI 服务设置</button>}</div>
      <strong>目标语种</strong>
      <div className="ml-targets language-choice-grid">{DEFAULT_TRANSLATION_LANGUAGES.map(code=><label key={code}><input type="checkbox" checked={languages.includes(code)} onChange={event=>{setLanguages(current=>event.target.checked?[...current,code]:current.filter(item=>item!==code));invalidate()}}/>{translationLanguageLabel(code)}</label>)}</div>
      <details className="workbench-help"><summary>更多语种（已选 {languages.filter(code=>!DEFAULT_TRANSLATION_LANGUAGES.some(item=>item===code)).length}）</summary><div className="ml-targets language-choice-grid">{EXTRA_TRANSLATION_LANGUAGES.map(code=><label key={code}><input type="checkbox" checked={languages.includes(code)} onChange={event=>{setLanguages(current=>event.target.checked?[...current,code]:current.filter(item=>item!==code));invalidate()}}/>{translationLanguageLabel(code)}</label>)}</div></details>
      <p className="ml-help">仅点击翻译时调用付费服务；不覆盖已有语种。</p>
      <div className="translation-brand-status" role="status">
        <strong>{brandReadFailed?"品牌规则状态读取失败":brandRules?brandRules.enabled?"自定义 品牌规则已启用":"品牌规则未启用":"正在读取品牌规则…"}</strong>
        {brandRules?.enabled&&<span>{JSON.stringify({...brandRules,enabled:true})===JSON.stringify(defaultBrandTranslationRules())?BRAND_RULE_VERSION:"使用本机保存版本"} · {brandRules.protectedTerms.length} 个品牌保护词自动合并</span>}
      </div>
      {scan&&selected.length>0&&!work?.taskCount&&<p className="ml-help">所选语种已存在，当前不会重新翻译或覆盖已有内容；新规则仅用于后续翻译。</p>}
      <details className="workbench-help"><summary>生成与排版规则</summary>
        <p>{adobeApp==="AI"?"仅识别名为 EN 的图层；一个图层可覆盖多个画板。路径文字、串接文本与锁定对象不自动转换。":"以画板内的 EN 母版组为单位生成。"}</p>
        <p>区域文字保持原框，裁切时等比例缩至最低 75%。点文字保持字号、位置与对齐{adobeApp==="AI"?"，越出画板时尝试换行":"，不按 EN 宽度换行"}。文字溢出或重叠只报告，不自动移动。</p>
        <p>混合样式按译词继承母版；对应缺失或冲突时提示。</p>
      </details>
      {!aiReady&&!hasPreview&&<p className="ml-warning">AI 服务尚未就绪，请在设置中配置并启用。打开此窗口和扫描都不会产生翻译请求。</p>}
      <details className="ml-import-config"><summary>高级：项目保护词与调用上限</summary><label>本项目额外保护词<textarea rows={2} value={termText} placeholder="可选：补充项目型号或词组；品牌规则保护词会自动合并" onChange={event=>{setTermText(event.target.value);invalidate()}}/></label><p className="ml-help">这里只显示项目补充词，不是后台品牌规则的完整内容。每次点击最多 8 次请求、64 KB 输入、16384 tokens 输出、120 秒；到达上限即停止，不自动重复请求。</p></details>
      {!embedded&&sourceList}
      {scan&&!sources.length&&<p className="ml-empty">没有找到 EN {unit}。请在 {appName} 将已排好的英文文字放入名为 EN 的{unit}，再重新扫描。</p>}
      {preview&&<section className="translation-preview"><h3>译文预览 · {preview.result.groups.length} 个母版组</h3><p className="ml-help">只在需要时展开编辑；应用现有译文不会再次请求 AI。人工编辑后的数字、型号和受保护词仍会在生成前校验。</p>{preview.result.groups.map(group=>{
        const source=sources.find(source=>source.group.id===group.groupId)
        return <details key={group.groupId} className="ml-result"><summary>{source?.boardName||"画板"} · EN 组 {group.groupId} · {group.texts.length} 条文字</summary>{group.texts.map(text=><section className="ml-text" key={text.layerId}>
          <div className="ml-text-heading"><strong>{text.source}</strong><button onClick={()=>void focus(text.layerId)}>定位文字</button></div>
          <div className="translation-copy-grid">{languages.filter(code=>typeof text.translations[code]==="string").map(code=>text.styleSegments?.[code]?.length?
            <div key={code}><strong>{code} · 按对应单词继承母版样式</strong>{text.styleSegments[code].map((segment,index)=><label key={index}>片段 {index+1} · {segment.styleId}<textarea rows={2} aria-label={`组 ${group.groupId} 文字 ${text.layerId} ${code} 样式片段 ${index+1}`} disabled={consumed} value={segment.text} onChange={event=>editSegment(group.groupId,text.layerId,code,index,event.target.value)}/></label>)}</div>:
            <label key={code}>{code}<textarea rows={2} aria-label={`组 ${group.groupId} 文字 ${text.layerId} ${code} 译文`} disabled={consumed} value={text.translations[code]} onChange={event=>edit(group.groupId,text.layerId,code,event.target.value)}/></label>)}</div>
        </section>)}</details>
      })}</section>}
      {!!issues.length&&<details open className="ml-problems"><summary>{issues.length} 项翻译或预检提示</summary>{issues.map((issue,index)=><div className="ml-warning" key={index}><span>{issue.groupId?`${sources.find(source=>source.group.id===issue.groupId)?.boardName||"母版"} · 组 ${issue.groupId} · `:""}{issue.language?`${issue.language} · `:""}{issue.message}</span>{(issue.layerId||issue.groupId)&&<button onClick={()=>void focus(issue.layerId||issue.groupId!)}>定位</button>}</div>)}</details>}
      {!!outcomes.length&&<section><h3>生成结果 · 成功 {outcomes.filter(item=>item.result).length} / {outcomes.length}</h3>{outcomes.map(item=><details key={item.task.id} className="ml-result" open={Boolean(item.error||item.result?.issues.length)}>
        <summary>{item.task.board} · {item.task.language} · {item.error?"未完成":item.result?.issues.length?"已生成，需检查":"已生成"}{item.result?.layers.some(layer=>(layer.fontScale||1)<1)?" · 已自动适配字号":""}</summary>
        {item.error&&<p className="error-notice" role="alert">{item.error}</p>}
        {item.result?.layers.filter(layer=>(layer.fontScale||1)<1).map(layer=><p key={layer.targetId}>区域文本已等比例缩小至 {Math.round(layer.fontScale!*1000)/10}% · 测量 {layer.fitMeasurements} 次 <button onClick={()=>void focus(layer.targetId)}>定位文字</button></p>)}
        {item.result?.issues.map((issue,index)=><div className="ml-warning" key={index}><span>{issue.message}</span><button onClick={()=>void focus(issue.layerId)}>定位图层</button></div>)}
      </details>)}</section>}
    </fieldset></div></div>
    <div className="translation-status" role="status" aria-live={busy?"off":"polite"} aria-hidden={busy}><span>{busy?`${stageNames[stage]} · ${seconds(elapsed)} 秒`:message||"扫描与预览不会自动发起付费请求"}</span>{stage==="translating"&&progress&&<span>实际进度 {progress.completed} / {progress.total} · {progress.requests} 请求 · {progress.tokens} tokens</span>}{stage==="generating"&&<span>{generationCount.completed} / {generationCount.total} 个语种组</span>}{preview&&<span>本次翻译：{preview.result.requests} 请求 · {preview.result.tokens} tokens{preview.result.usageUnknown?"（部分用量未返回）":""} · 缓存复用 {preview.result.cacheHits} · 输入 {Math.ceil(preview.result.inputBytes/1024)} KB · {seconds(preview.result.elapsedMs)} 秒</span>}{Object.keys(timings).length>0&&<span>{Object.entries(timings).map(([name,ms])=>`${name} ${seconds(ms)} 秒`).join(" · ")}</span>}</div>
    <footer className="ml-footer" aria-hidden={busy}><span>{consumed?`本次扫描已用于生成，请重新扫描后继续；${fileKind} 未自动保存`:hasPreview?"可编辑并应用现有译文，无需重新翻译":`${work?.groupCount||0} 个母版待翻译 · ${work?.uniqueTextCount||0} 条不重复 EN 文案`}</span><div>{!busy&&<>{!embedded&&<button onClick={()=>void close()}>关闭</button>}<button disabled={!scan||!work?.taskCount||consumed||(!hasPreview&&!aiReady)} onClick={()=>void run(false)}>{hasPreview?"保留译文预览":"仅翻译预览"}</button><button className="primary" disabled={!scan||!work?.taskCount||consumed||(!hasPreview&&!aiReady)} onClick={()=>void run(true)}><Check size={15}/>{hasPreview?"应用译文":"翻译并生成"}</button></>}</div></footer>
    {busy&&<div className="translation-work-overlay"><section ref={progressDialog} className="translation-work-dialog" role="dialog" aria-modal="true" aria-labelledby="translation-work-title" aria-describedby="translation-work-help" tabIndex={-1}>
      <h2 id="translation-work-title">{stopping?"正在停止任务":stageNames[stage]}</h2>
      <p id="translation-work-help">{stage==="scanning"?`正在读取 ${appName} 的 EN 母版与文字信息，不调用翻译服务。`:message||"正在处理，请稍候。"}</p>
      <div role="status" aria-live="polite">{stage==="translating"&&progress?`${progress.completed} / ${progress.total} 项 · ${progress.requests} 次请求 · ${progress.tokens} tokens`:stage==="generating"?`${generationCount.completed} / ${generationCount.total} 个语种组`:"当前步骤完成后自动继续"}</div>
      <progress aria-label={stageNames[stage]} max={stage==="generating"?generationCount.total:progress?.total||1} value={stage==="generating"?generationCount.completed:stage==="translating"&&progress?.total?progress.completed:undefined}/>
      <p>已用时 {seconds(elapsed)} 秒 · {stopping?"等待当前步骤结束，不再启动后续任务。":`请勿在处理过程中切换或修改 ${appName} 文档。`}</p>
      <button disabled={stopping} onClick={()=>void stop()}>{stopping?"正在停止…":"停止当前任务"}</button>
    </section></div>}
  </div></div>
  return <>{embedded?content:createPortal(content,document.body)}{active&&!busy&&showFailure&&failure&&<OperationErrorDialog message={failure.message} phase={failure.phase} app={failure.app} version={scan?.adobeVersion} appVersion={softwareVersion} onClose={()=>setShowFailure(false)}/>}</>
}
