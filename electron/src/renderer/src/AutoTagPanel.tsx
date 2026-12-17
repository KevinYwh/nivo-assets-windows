import {useEffect,useRef,useState} from "react"
import {createPortal} from "react-dom"
import {Check,FileImage,FolderOpen,Tag,Trash2,Upload} from "lucide-react"
import {TagPresetPicker,useTagPreferences} from "./TagPresetPicker"
import {validateTagPreferences} from "../../shared/imageTags"
interface TagResult {source:string;output:string;ok:boolean;converted:boolean;error:string}
export function AutoTagPanel({onBusyChange}:{onBusyChange(busy:boolean):void}) {
  const tags=useTagPreferences(),{preferences,save}=tags
  const [suffixDraft,setSuffixDraft]=useState<string|null>(null),[composing,setComposing]=useState(false)
  const suffix=suffixDraft??preferences.filenameSuffix
  const [paths,setPaths]=useState<string[]>([]),[results,setResults]=useState<TagResult[]>([]),[directory,setDirectory]=useState(""),[busy,setBusy]=useState(false),[status,setStatus]=useState("拖入图片或选择文件，不需要连接 Adobe。"),[confirm,setConfirm]=useState(false),[stopping,setStopping]=useState(false)
  const stopped=useRef(false),progressRef=useRef<HTMLElement>(null)
  const [previews,setPreviews]=useState<Record<string,string>>({})
  const previewRequests=useRef(new Map<string,Promise<string>>())
  useEffect(()=>{let alive=true,index=0;const queue=[...paths];async function worker(){while(alive&&index<queue.length){const path=queue[index++];try{let request=previewRequests.current.get(path);if(!request){request=Promise.resolve().then(()=>window.nivo.automaticTag.createPreview(path)).catch(()=>"");previewRequests.current.set(path,request)}const preview=await request;if(alive&&preview)setPreviews(current=>({...current,[path]:preview}))}catch(_){}}}void worker();void worker();return()=>{alive=false}},[paths])
  useEffect(()=>{onBusyChange(busy);if(busy)progressRef.current?.focus()},[busy])
  useEffect(()=>()=>onBusyChange(false),[])
  function add(next:string[]){if(busy)return;setPaths(current=>[...new Set([...current,...next])]);setResults([]);setConfirm(false)}
  async function choose(){try{add(await window.nivo.automaticTag.chooseImages())}catch(reason){setStatus(String(reason))}}
  function commitSuffix(value:string){
    if(value!==preferences.filenameSuffix)void save({...preferences,filenameSuffix:value}).then(()=>{
      setSuffixDraft(current=>current===value?null:current)
    }).catch(()=>{})
  }
  function start(){
    if(composing)return
    try{validateTagPreferences({...preferences,filenameSuffix:suffix})}catch(reason){setStatus(reason instanceof Error?reason.message:String(reason));return}
    if(!suffix.trim())setConfirm(true);else void run()
  }
  async function run(){
    if(busy||composing||!paths.length||!tags.ready)return
    const preset=preferences.presets.find(item=>item.id===preferences.selectedPresetId)!
    setConfirm(false);setBusy(true);setStopping(false);stopped.current=false;setResults([])
    const completed:TagResult[]=[]
    try{for(const path of paths){if(stopped.current)break;setStatus(`正在处理 ${completed.length+1} / ${paths.length}：${path.split(/[\\/]/).at(-1)}`)
      try{const result=await window.nivo.backend.request<{results:TagResult[]}>({method:"image.autoTag",params:{paths:[path],keywords:preset.keywords,keyword:preset.keywords[0],filenameSuffix:suffix,clearExistingSubjects:preferences.clearExistingSubjects,keepFormat:preferences.keepFormat,outputDirectory:directory}});completed.push(...result.results)}catch(reason){completed.push({source:path,output:"",ok:false,converted:false,error:String(reason)})}
      setResults([...completed])
    }}finally{setStatus(`${stopped.current?"已停止":"处理结束"} · 成功 ${completed.filter(item=>item.ok).length} 个 · 失败 ${completed.filter(item=>!item.ok).length} 个 · 未处理 ${paths.length-completed.length} 个`);setBusy(false)}
  }
  return <div className="commerce-tag-panel" onDragOver={event=>{event.preventDefault();event.stopPropagation()}} onDrop={event=>{event.preventDefault();event.stopPropagation();add(window.nivo.library.pathsFromFiles([...event.dataTransfer.files]))}}>
    <div className="auto-tag-workspace"><aside className="auto-tag-settings"><div className="section-title"><Tag size={18}/><strong>标签设置</strong></div>
      {tags.error&&<p className="error-notice" role="alert">{tags.error}</p>}<TagPresetPicker preferences={preferences} onSave={save} disabled={busy||!tags.ready}/>
      <label>文件名后缀<input aria-label="标签文件名后缀" disabled={busy||!tags.ready} value={suffix} onCompositionStart={()=>setComposing(true)} onCompositionEnd={event=>{setComposing(false);setSuffixDraft(event.currentTarget.value);setConfirm(false);if(document.activeElement!==event.currentTarget)commitSuffix(event.currentTarget.value)}} onChange={event=>{setSuffixDraft(event.currentTarget.value);setConfirm(false)}} onBlur={event=>{if(!composing)commitSuffix(event.currentTarget.value)}}/></label>
      <label className="check-row"><input type="checkbox" disabled={busy} checked={preferences.keepFormat} onChange={event=>void save({...preferences,keepFormat:event.target.checked}).catch(()=>{})}/>保持 JPG／PNG 原格式</label>
      <details className="version-advanced"><summary>高级选项</summary><label className="check-row"><input type="checkbox" disabled={busy} checked={preferences.clearExistingSubjects} onChange={event=>void save({...preferences,clearExistingSubjects:event.target.checked}).catch(()=>{})}/>清除原有关键词，仅保留本次标签</label></details>
      <details className="workbench-help"><summary>格式与标签说明</summary><p>保持原格式时，PNG 保留透明；非 JPG／PNG 文件转换为白底 JPG。关闭后统一输出 JPG。</p><p>仅写入 XMP 关键词，不调用 AI，也不代表平台认证。后缀留空且输出到原目录时，可能更新原文件。</p></details>
    </aside><section className="auto-tag-content"><div className="rules-header"><div><strong>待处理图片</strong><span>{paths.length} 个文件</span></div><button disabled={busy} onClick={()=>{setPaths([]);setPreviews({});previewRequests.current.clear();setResults([]);setConfirm(false)}}><Trash2 size={15}/>清空</button></div>
      <button className="auto-tag-dropzone" disabled={busy} onClick={()=>void choose()}><Upload size={24}/><span><strong>拖入图片到此页面</strong><small>或点击选择多个文件</small></span></button>
      <div className="auto-tag-list">{!paths.length&&<div className="auto-tag-empty"><FileImage size={36}/><strong>选择需要写入标签的图片</strong><span>无需打开 Photoshop 或 Illustrator</span></div>}{paths.map(path=>{const result=results.find(item=>item.source===path);return <div key={path} className={`auto-tag-row ${result?result.ok?"success":"failed":""}`}>{previews[path]?<img className="tag-image-preview" src={window.nivo.library.assetUrl(previews[path])} alt=""/>:<FileImage size={24}/>}<div className="auto-tag-file-copy"><strong>{path.split(/[\\/]/).at(-1)}</strong><small title={path}>{path}</small></div><div className="auto-tag-file-state">{result?result.ok?<><b><Check size={13}/>已写入标签</b><small>{result.converted?"已转换 JPG":"原格式保留"}</small></>:<span className="error-notice" role="alert">{result.error}</span>:"等待处理"}</div><button className="icon-button" aria-label="打开图片位置" onClick={()=>void window.nivo.library.reveal(result?.output||path)}><FolderOpen size={15}/></button></div>})}</div>
      {confirm&&<section className="batch-export-confirm" role="alert"><p>后缀为空：若输出位置与原目录相同，将直接更新原文件。确认后继续。</p><button onClick={()=>setConfirm(false)}>取消</button><button className="primary" onClick={()=>void run()}>确认更新并处理</button></section>}
    </section></div><footer className="commerce-panel-footer commerce-output-footer"><div className="batch-export-directory"><span>输出位置</span><span title={directory}>{directory||"原图片所在目录"}</span><button disabled={busy} onClick={()=>void window.nivo.automaticTag.chooseOutputDirectory().then(value=>{if(value){setDirectory(value);setConfirm(false)}}).catch(reason=>setStatus(String(reason)))}><FolderOpen size={15}/>选择文件夹</button>{directory&&<button disabled={busy} onClick={()=>{setDirectory("");setConfirm(false)}}>恢复原目录</button>}</div><div className="commerce-output-actions"><span role="status">{status}</span><button className="primary" disabled={busy||composing||!paths.length||!tags.ready} onClick={start}><Tag size={15}/>开始处理 {paths.length||""} 个文件</button></div></footer>
    {busy&&createPortal(<div className="commerce-task-overlay"><section ref={progressRef} tabIndex={-1} className="translation-work-dialog" role="dialog" aria-modal="true" aria-label="正在写入图片标签" onKeyDown={event=>{if(event.key==="Tab"){event.preventDefault();progressRef.current?.querySelector('button')?.focus()}if(event.key==="Escape"){stopped.current=true;setStopping(true)}}}><h2>{stopping?"正在停止":"写入图片标签"}</h2><p>{status}</p><progress max={paths.length} value={results.length}/><p>已处理 {results.length} / {paths.length} 个。不会调用 AI 服务。</p><button disabled={stopping} onClick={()=>{stopped.current=true;setStopping(true)}}>{stopping?"等待当前图片完成…":"停止处理"}</button></section></div>,document.body)}
  </div>
}
