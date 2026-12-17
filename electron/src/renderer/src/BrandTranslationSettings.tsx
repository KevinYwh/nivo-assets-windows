import {useEffect,useState} from "react"
import {BRAND_LANGUAGES,BRAND_RULE_VERSION,BRAND_SITE_REFERENCES,validateBrandTranslationRules,type BrandLanguage,type BrandRulesRelease,type BrandTranslationRules} from "../../shared/brandTranslation"

const names:Record<BrandLanguage,string>={DE:"DE · 德国",ES:"ES · 西班牙",FR:"FR · 法国",IT:"IT · 意大利",NL:"NL · 荷兰（初始建议）",PT:"PT · 葡萄牙（初始建议）"}
// Keep an unsaved draft when switching settings tabs, but never publish it to
// translation until Save succeeds. Credentials are not part of this component.
let pendingDraft:{baseline:string;rules:BrandTranslationRules;terms:string}|null=null
export function BrandTranslationSettings(){
  const [release,setRelease]=useState<BrandRulesRelease|null>(null)
  const [onlineVersion,setOnlineVersion]=useState("尚未检查"),[checking,setChecking]=useState(false)
  const [editorOpen,setEditorOpen]=useState(false)
  const [rules,setRules]=useState<BrandTranslationRules|null>(null),[saved,setSaved]=useState<BrandTranslationRules|null>(null),[terms,setTerms]=useState("")
  const [language,setLanguage]=useState<BrandLanguage>("DE"),[busy,setBusy]=useState(false),[error,setError]=useState(""),[message,setMessage]=useState(""),[confirmReset,setConfirmReset]=useState(false)
  const working=rules?{...rules,protectedTerms:terms.split(/\r?\n/).map(v=>v.trim()).filter(Boolean)}:null
  const dirty=Boolean(working&&saved&&JSON.stringify(working)!==JSON.stringify(saved))
  useEffect(()=>{
    let active=true
    void window.nivo.ai.loadTranslationRules().then(value=>{
      if(!active)return
      setSaved(value)
      if(pendingDraft?.baseline===JSON.stringify(value)){setRules(pendingDraft.rules);setTerms(pendingDraft.terms)}
      else {setRules(value);setTerms(value.protectedTerms.join("\n"));pendingDraft=null}
    }).catch(()=>{if(active)setError("无法读取品牌规则，请重新打开设置；尚未修改已保存内容")})
    return()=>{active=false}
  },[])
  useEffect(()=>{if(rules&&saved)pendingDraft=dirty?{baseline:JSON.stringify(saved),rules,terms}:null},[rules,saved,terms,dirty])
  useEffect(()=>{
    if(!dirty)return
    const prevent=(event:BeforeUnloadEvent)=>{event.preventDefault();event.returnValue=""}
    window.addEventListener("beforeunload",prevent);return()=>window.removeEventListener("beforeunload",prevent)
  },[dirty])
  const change=(next:BrandTranslationRules)=>{setRules(next);setError("");setMessage("");setConfirmReset(false)}
  const validate=()=>{if(!working)return;try{validateBrandTranslationRules(working);setError("")}catch(reason){setError(reason instanceof Error?reason.message:"规则格式无效")}}
  async function save(){
    if(!working)return
    setBusy(true);setError("");setMessage("")
    try{const value=await window.nivo.ai.saveTranslationRules(validateBrandTranslationRules(working));setRules(value);setSaved(value);setTerms(value.protectedTerms.join("\n"));pendingDraft=null;setMessage("品牌规则已保存；下次翻译使用新规则与新缓存，不覆盖工程内已有语种。")}
    catch(reason){setError(reason instanceof Error?reason.message:"保存失败，请重试；草稿仍保留")}
    finally{setBusy(false)}
  }
  async function reset(){
    setBusy(true);setError("")
    try{const value=await window.nivo.ai.defaultTranslationRules();setRules(value);setTerms(value.protectedTerms.join("\n"));setConfirmReset(false);setMessage("默认规则已载入草稿；点击保存规则后才会生效。")}
    catch{setError("无法载入默认规则，已保留当前内容")}
    finally{setBusy(false)}
  }
  async function checkOnline(){
    setBusy(true);setChecking(true);setRelease(null);setError("");setMessage("")
    try {
      const next=await window.nivo.ai.checkTranslationRules()
      if(!next){setMessage("尚未配置品牌规则更新地址。");return}
      setOnlineVersion(next.version)
      if(saved&&JSON.stringify({...next.rules,enabled:saved.enabled})===JSON.stringify(saved)){setMessage(`本机规则与线上版本 ${next.version} 一致。`);return}
      setRelease(next)
    }catch(reason){setError(`无法检查线上规则：${reason instanceof Error?reason.message:"请稍后重试"}`)}
    finally{setBusy(false);setChecking(false)}
  }
  return <section className="brand-translation-settings">
    <div className="ai-connection-heading"><div><h3>品牌翻译规则</h3><span>自定义 · 当地表达与术语</span></div><span className="ai-connection-state">{rules?rules.enabled?"已启用":"未启用":"读取中…"}</span></div>
    <div className="brand-rules-body" aria-busy={busy}>
      <div className="brand-update-row"><div><span>线上版本</span><strong>{onlineVersion}</strong></div><button disabled={!rules||busy} onClick={()=>void checkOnline()}>{checking?"正在检查…":"检查线上规则"}</button></div>
      <p className="brand-profile-summary">自然家电电商表达 · 保留数字、型号与品牌名 · 覆盖德／西／法／意／荷／葡语</p>
      {release&&<div>
        <p role="status">线上版本：{release.version}。载入会替换当前编辑内容，保留启用状态；保存前不会影响翻译。</p>
        {dirty&&<p className="ml-warning">当前有未保存的修改，请先保存或确认用线上版本替换草稿。</p>}
        <div className="ai-service-actions"><button disabled={busy||!rules} onClick={()=>{if(!rules)return;change({...release.rules,enabled:rules.enabled});setTerms(release.rules.protectedTerms.join("\n"));setEditorOpen(true);setMessage(`已载入 ${release.version}，请核对后保存。`);setRelease(null)}}>载入线上规则草稿</button><button onClick={()=>setRelease(null)}>忽略</button></div>
      </div>}
      {!rules&&<p role="status">{error?"规则未载入":"正在读取本地规则…"}</p>}
      <details className="brand-rules-editor" open={editorOpen} onToggle={event=>setEditorOpen(event.currentTarget.open)}><summary>查看与编辑规则{dirty?" · 有未保存修改":""}</summary>
      <p className="ml-help">修改后需保存才生效。请勿填写密钥、机密或路径；只随翻译发送相关规则。</p>
      <fieldset disabled={!rules||busy}>
        <label className="ai-service-consent"><input type="checkbox" checked={rules?.enabled??false} onChange={event=>rules&&change({...rules,enabled:event.target.checked})}/>启用 自定义 品牌本地化规则</label>
        <label>品牌背景<textarea aria-label="品牌背景" rows={3} maxLength={1200} value={rules?.brandContext||""} onChange={event=>rules&&change({...rules,brandContext:event.target.value})} onBlur={validate}/></label>
        <label>表达规则<textarea aria-label="表达规则" rows={5} maxLength={1600} value={rules?.writingRules||""} onChange={event=>rules&&change({...rules,writingRules:event.target.value})} onBlur={validate}/></label>
        <label>品牌保护词<textarea aria-label="品牌保护词" rows={3} maxLength={4100} value={terms} onChange={event=>{setTerms(event.target.value);setError("");setMessage("")}} onBlur={validate}/><small>每行一个，按原文保留拼写和大小写；最多 40 条。项目保护词仍会合并使用。</small></label>
        <div className="brand-locale-heading"><strong>各语种表达与术语</strong><label>目标市场<select aria-label="目标市场" value={language} onChange={event=>setLanguage(event.target.value as BrandLanguage)}>{BRAND_LANGUAGES.map(code=><option key={code} value={code}>{names[code]}</option>)}</select></label></div>
        <label>当地表达习惯<textarea aria-label="当地表达习惯" rows={3} maxLength={700} value={rules?.locales[language].guidance||""} onChange={event=>rules&&change({...rules,locales:{...rules.locales,[language]:{...rules.locales[language],guidance:event.target.value}}})} onBlur={validate}/></label>
        <label>术语对照<textarea aria-label="术语对照" rows={5} maxLength={5000} spellCheck={false} value={rules?.locales[language].terminology||""} onChange={event=>rules&&change({...rules,locales:{...rules.locales,[language]:{...rules.locales[language],terminology:event.target.value}}})} onBlur={validate}/><small>每行：英文术语 = 目标语种用语。最多 30 条，仅发送当前文案相关术语；可自然变格，不机械替换单词。</small></label>
      </fieldset>
      <p className="brand-rules-guard">始终保留数字、单位、型号和限定条件，不添加功能、承诺或认证；混合样式按对应含义绑定。这些安全约束不能通过自定义规则关闭。</p>
      <div className="brand-rules-save"><span role="status">{dirty?"有未保存修改 · 切换设置页会保留草稿":"规则已保存到本机"}</span><div className="ai-service-actions"><button className="primary-button" disabled={!rules||busy||!dirty} onClick={()=>void save()}>{busy?"处理中…":"保存规则"}</button><button disabled={!dirty||busy||!saved} onClick={()=>{if(saved){setRules(saved);setTerms(saved.protectedTerms.join("\n"));pendingDraft=null;setError("");setMessage("已放弃草稿，恢复上次保存内容")}}}>放弃修改</button><button disabled={!rules||busy} onClick={()=>setConfirmReset(true)}>恢复默认</button></div></div>
      {confirmReset&&<div className="brand-reset-confirm"><span>将用默认内容替换当前草稿，保存前不影响翻译。是否继续？</span><button disabled={busy} onClick={()=>void reset()}>确认载入默认</button><button onClick={()=>setConfirmReset(false)}>取消</button></div>}
      </details>
      <details className="brand-rules-sources"><summary>规则来源与适用范围</summary><p>内置词条仅用于演示，请按项目要求编辑。翻译时不会抓取网站。</p><ul>{BRAND_SITE_REFERENCES.map(site=><li key={site.url}><button onClick={()=>void window.nivo.system.openExternal(site.url)}>{site.label}</button><span>{site.note}</span></li>)}</ul><small>内置默认：{BRAND_RULE_VERSION}。本机编辑可能与默认或线上内容不同。</small></details>
      {error&&<p className="settings-inline-error" role="alert">{error}</p>}
      {message&&<p className="settings-inline-result" role="status">{message}</p>}
    </div>
  </section>
}
