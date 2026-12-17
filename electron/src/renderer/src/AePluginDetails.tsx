import {useEffect,useState} from "react"
import type {AePluginInfo,AssetInfo,LibraryState,NivoApi} from "../../shared/types"
import {usePluginPoster} from "./aePluginMedia"

const empty:AePluginInfo={title:"",description:"",productUrl:"",downloadUrl:"",image:"",video:"",attachments:[]}
const errorMessage=(value:unknown)=>(value instanceof Error?value.message:String(value)).replace(/^Error invoking remote method '[^']+': (?:Error: )?/,"")
export function AePluginDetails({asset,media,library,update,confirm}:{asset:AssetInfo;media:AssetInfo[];library:LibraryState;update(value:LibraryState):void;confirm(title:string,message:string):Promise<boolean>}){
  const api=window.nivo.aePlugins
  const [info,setInfo]=useState(asset.plugin||empty),[targets,setTargets]=useState<Awaited<ReturnType<NivoApi["aePlugins"]["inspect"]>>>([])
  const [id,setId]=useState(""),[busy,setBusy]=useState(false),[error,setError]=useState(""),[message,setMessage]=useState("")
  const [candidate,setCandidate]=useState<Awaited<ReturnType<NivoApi["aePlugins"]["fetchPage"]>>|null>(null)
  const reload=async()=>{const rows=await api.inspect(library.root,asset.path);setTargets(rows);setId(old=>rows.some(row=>row.id===old)?old:rows[0]?.id||"")}
  useEffect(()=>{void reload().catch(reason=>setError(String(reason)))},[library.root,asset.path])
  const target=targets.find(row=>row.id===id)
  const action=async(fn:()=>Promise<void>)=>{setBusy(true);setError("");setMessage("");try{await fn()}catch(reason){setError(errorMessage(reason))}finally{setBusy(false)}}
  const set=(key:keyof AePluginInfo,value:string)=>setInfo(current=>({...current,[key]:value}))
  const dirty=JSON.stringify({...info,attachments:[]})!==JSON.stringify({...asset.plugin||empty,attachments:[]})
  const cover=media.find(row=>row.kind==="image")
  const primaryVideo=media.find(row=>row.kind==="video")
  const poster=usePluginPoster(cover,primaryVideo)
  async function importCandidate(page:NonNullable<typeof candidate>){
    let next=await api.save(library.root,asset.path,{...info,title:page.title||info.title,description:page.description||info.description,
      image:page.image||info.image,video:page.video||info.video,attachments:asset.plugin?.attachments||[]})
    const publish=()=>{update(next);setInfo(next.assets.find(row=>row.path===asset.path)?.plugin||empty)}
    publish();setCandidate(null)
    const imported:string[]=[],failed:string[]=[]
    for(const [video,link,label] of [[false,page.image,"海报图"],[true,page.video,"宣传视频"]] as const){
      if(!link)continue
      setMessage(`文字资料已保存，正在导入${label}…`)
      try{next=await api.downloadMedia(library.root,asset.path,video,video?page.videos:page.images);publish();imported.push(label)}
      catch(reason){failed.push(`${label}未导入：${errorMessage(reason)}`)}
    }
    setMessage("已保存网页资料"+(imported.length?"，并导入"+imported.join("、"):page.image||page.video?"":"；网页没有提供可识别的海报或视频。"))
    if(failed.length)setError(failed.join("；"))
  }
  return <section className="asset-organization ae-plugin-details" aria-label="AE 插件管理">
    {(asset.plugin?.description||asset.plugin?.productUrl||media.length>0)&&<section className="ae-plugin-overview" aria-label="宣传资料">
      <strong>宣传资料</strong>
      {asset.plugin?.description&&<p className="ae-plugin-description">{asset.plugin.description}</p>}
      {(primaryVideo||cover)&&<div className="ae-plugin-hero">
        {primaryVideo
          ? <video key={primaryVideo.path} preload="metadata" controls src={primaryVideo.previewUrl} poster={poster.url||undefined} aria-label="宣传视频" />
          : <img loading="lazy" src={cover?.previewUrl} alt="宣传海报" />}
      </div>}
      <div className="ml-toolbar">
        {asset.plugin?.productUrl&&<button disabled={busy} onClick={()=>void action(()=>window.nivo.system.openExternal(asset.plugin!.productUrl))}>打开产品页</button>}
        {cover&&<button disabled={busy} onClick={()=>void action(()=>window.nivo.library.open(cover.path))}>打开海报</button>}
        {primaryVideo&&<button disabled={busy} onClick={()=>void action(()=>window.nivo.library.open(primaryVideo.path))}>打开视频</button>}
      </div>
      {media.filter(row=>row!==cover&&row!==primaryVideo).map(row=><div className="ae-plugin-attachment" key={row.path}>
        {row.kind==="image"?<img loading="lazy" src={row.previewUrl} alt={row.name}/>:<video preload="none" controls src={row.previewUrl} aria-label={row.name}/>}
        <button title={row.name} disabled={busy} onClick={()=>void action(()=>window.nivo.library.open(row.path))}>{row.name}</button>
      </div>)}
    </section>}
    <strong>启用与停用</strong>
    <label>目标 AE 版本<select value={id} onChange={event=>setId(event.target.value)} disabled={busy||!targets.length}>
      {!targets.length&&<option value="">未检测到 AE 插件目录</option>}
      {targets.map(row=><option key={row.id} value={row.id}>After Effects {row.id}</option>)}
    </select></label>
    {target&&<small title={target.path}>{target.state==="active"?"已部署 · AE 下次启动生效":target.state==="conflict"?"存在非托管或已修改的副本":"未启用"}</small>}
    <div className="ml-toolbar">
      <button disabled={busy||!target||target.state==="conflict"} onClick={()=>void action(async()=>{
        if(!target)return
        const enable=target.state==="inactive",title=enable?"启用 AE 插件":"停用 AE 插件"
        if(!await confirm(title,enable?`将把 ${asset.name} 部署到 After Effects ${target.id}；插件会在下次启动 AE 时由 Adobe 加载。请仅启用可信来源的插件。`:"只移除 Nivo 部署且未改动的副本，素材库原件保留。"))return
        await api.change(library.root,asset.path,target.id,enable);await reload();setMessage("已完成，下次启动 AE 生效。")
      })}>{target?.state==="active"?"停用插件":"启用插件"}</button>
      <button disabled={busy} onClick={()=>void action(reload)}>刷新状态</button>
    </div>
    <details>
      <summary>编辑来源与宣传资料</summary>
      <fieldset disabled={busy}>
        <label>展示名称<input value={info.title} maxLength={160} onChange={e=>set("title",e.target.value)}/></label>
        <label>官方产品页<input value={info.productUrl} onChange={e=>{set("productUrl",e.target.value);setCandidate(null)}} placeholder="https://"/></label>
        <label>实际下载／汉化来源<input value={info.downloadUrl} onChange={e=>set("downloadUrl",e.target.value)} placeholder="https://"/></label>
        <button disabled={!info.productUrl.trim()&&!info.downloadUrl.trim()} onClick={()=>void action(async()=>{setCandidate(null);const page=await api.fetchPage(info.productUrl.trim()||info.downloadUrl.trim());if(!page.title&&!page.description&&!page.image&&!page.video)throw new Error("没有找到公开页面简介，可手动填写。");setCandidate(page)})}>读取网页介绍</button>
        {candidate&&<div className="ae-plugin-page-preview" aria-label="网页提取结果"><strong>{candidate.title||"网页预览"}</strong><p>{candidate.description||"网页没有提供简介。"}</p><small>{[candidate.image&&"海报图",candidate.video&&"宣传视频"].filter(Boolean).join(" · ")||"未发现宣传媒体"}</small><div className="ml-toolbar"><button className="primary" onClick={()=>void action(()=>importCandidate(candidate))}>保存并导入宣传素材</button><button onClick={()=>{setInfo({...info,title:candidate.title||info.title,description:candidate.description||info.description,image:candidate.image||info.image,video:candidate.video||info.video});setCandidate(null)}}>仅填入草稿</button><button onClick={()=>setCandidate(null)}>取消</button></div></div>}
        <label>描述<textarea rows={4} value={info.description} maxLength={2000} onChange={e=>set("description",e.target.value)}/></label>
        <label>宣传图链接<input value={info.image} onChange={e=>set("image",e.target.value)}/></label>
        <label>宣传视频链接<input value={info.video} onChange={e=>set("video",e.target.value)}/></label>
        <button disabled={!dirty} onClick={()=>void action(async()=>{const next=await api.save(library.root,asset.path,{...info,attachments:asset.plugin?.attachments||[]});update(next);setInfo(next.assets.find(row=>row.path===asset.path)?.plugin||empty);setMessage("插件资料已保存。")})}>保存资料</button>
      </fieldset>
      <div className="ml-toolbar">
        <button disabled={busy} onClick={()=>void action(async()=>{const next=await api.attach(library.root,asset.path);if(next){update(next);setMessage("已保存宣传素材。")}})}>添加本地宣传图／视频</button>
        {([["官方产品页",asset.plugin?.productUrl],["下载来源",asset.plugin?.downloadUrl],["宣传图",asset.plugin?.image],["宣传视频",asset.plugin?.video]] as const).map(([label,url])=>url&&<button key={label} disabled={busy} onClick={()=>void action(()=>window.nivo.system.openExternal(url))}>{label}</button>)}
        {[false,true].map(video=>(video?asset.plugin?.video:asset.plugin?.image)&&<button key={String(video)} disabled={busy} onClick={()=>void action(async()=>{update(await api.downloadMedia(library.root,asset.path,video));setMessage("宣传素材已保存到素材库。")})}>保存{video?"视频":"封面"}到素材库</button>)}
      </div>
    </details>
    {message&&<p role="status">{message}</p>}
    {error&&<p className="error-notice" role="alert">{error}</p>}
  </section>
}
