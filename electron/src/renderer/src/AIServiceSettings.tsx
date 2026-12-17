import {useEffect,useState} from "react"
import {RefreshCw} from "lucide-react"
import type {AISettings} from "../../shared/multilingual"
import {BrandTranslationSettings} from "./BrandTranslationSettings"

export function AIServiceSettings(){
  const [status,setStatus]=useState<AISettings|null>(null),[key,setKey]=useState(""),[consent,setConsent]=useState(false)
  const [busy,setBusy]=useState(false),[message,setMessage]=useState(""),[error,setError]=useState("")
  useEffect(()=>{let active=true;void window.nivo.ai.status().then(next=>{if(active){setStatus(next);setConsent(next.consent)}}).catch(()=>{if(active)setError("无法读取 AI 服务配置，请重新打开设置")});return()=>{active=false}},[])
  async function perform(action:()=>Promise<void>){setBusy(true);setError("");setMessage("");try{await action()}catch(reason){setError(reason instanceof Error?reason.message:String(reason))}finally{setBusy(false)}}
  return <div className="settings-pane ai-service-settings" aria-busy={busy}>
    <div className="ai-connection-heading"><div><h3>AI 连接</h3><span>DeepSeek · DeepSeek Flash</span></div><span className="ai-connection-state">{status?(status.enabled?"已启用":"未启用"):"读取中…"}</span></div>
    <fieldset disabled={busy||!status}>
      <label className="ai-service-key">API 密钥<input type="password" autoComplete="off" spellCheck={false} value={key} onChange={event=>setKey(event.target.value)} placeholder={status?.configured?"已配置；输入可替换":"输入 DeepSeek 官方 API Key"}/></label>
      <label className="ai-service-consent"><input type="checkbox" checked={consent} onChange={event=>{const value=event.target.checked;setConsent(value);if(!value&&status?.enabled)void perform(async()=>{setStatus(await window.nivo.ai.configure({consent:false}));setMessage("已停用 AI，扫描和快速切换仍可使用")})}}/>我已了解必要文案外发范围和 API 按量计费</label>
      <div className="ai-service-actions">
        <button className="primary-button" disabled={!consent||(!key&&!status?.configured)} onClick={()=>void perform(async()=>{const next=await window.nivo.ai.configure({...(key?{key}:{}),consent:true,enabled:true});setStatus(next);setKey("");setMessage(next.persistent?"已保存并启用，密钥由系统加密保护":"已启用；系统加密不可用，密钥仅保留在本次会话")})}>保存并启用</button>
        <button disabled={!status?.configured||!consent} onClick={()=>void perform(async()=>{const result=await window.nivo.ai.test();setMessage(`连接成功 · ${result.tokens} tokens · 未发送项目内容`)})}><RefreshCw size={15} className={busy?"spin":""}/>测试连接</button>
        <button disabled={!status?.enabled} onClick={()=>void perform(async()=>{setStatus(await window.nivo.ai.configure({enabled:false}));setMessage("已停用 AI")})}>停用 AI</button>
        <button disabled={!status?.configured} onClick={()=>void perform(async()=>{setStatus(await window.nivo.ai.configure({clear:true}));setKey("");setConsent(false);setMessage("已清除密钥并停用 AI")})}>清除密钥</button>
      </div>
    </fieldset>
    <details className="workbench-help ai-privacy"><summary>隐私与计费说明</summary><p>仅在翻译时发送必要文案和同组上下文，不发送 PSD、图片、图层名称或文件路径。扫描不调用 API；翻译和连接测试按用量计费。</p><p>{status?.configured&&!status.persistent?"密钥仅当前会话有效。":"密钥不存入项目记录或浏览器本地存储。"}</p><button onClick={()=>void window.nivo.system.openExternal("https://api-docs.deepseek.com/zh-cn/quick_start/pricing/")}>查看官方价格</button></details>
    {message&&<div className="settings-inline-result" role="status">{message}</div>}
    {error&&<div className="settings-inline-error" role="alert">{error}</div>}
    <BrandTranslationSettings/>
  </div>
}
