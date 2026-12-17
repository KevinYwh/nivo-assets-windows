import {useEffect, useState} from "react"
import {DEFAULT_TAG_PREFERENCES, type TagPreferences} from "../../shared/imageTags"

export function useTagPreferences() {
  const [preferences,setPreferences]=useState<TagPreferences>(DEFAULT_TAG_PREFERENCES),[ready,setReady]=useState(false),[error,setError]=useState("")
  useEffect(()=>{let alive=true;const off=window.nivo.imageTags.onChanged(value=>{if(alive){setPreferences(value);setReady(true);setError("")}})
    void window.nivo.imageTags.getPreferences().then(value=>{if(alive){setPreferences(value);setReady(true)}}).catch(reason=>{if(alive)setError(String(reason))})
    return()=>{alive=false;off()}
  },[])
  async function save(value:TagPreferences){try{const saved=await window.nivo.imageTags.savePreferences(value);setPreferences(saved);setError("");return saved}catch(reason){setError(String(reason));throw reason}}
  return {preferences,ready,error,save}
}
export function TagPresetPicker({preferences,onSave,disabled=false}:{preferences:TagPreferences;onSave(value:TagPreferences):Promise<unknown>;disabled?:boolean}) {
  const [editing,setEditing]=useState(false),[id,setId]=useState(""),[name,setName]=useState(""),[words,setWords]=useState(""),[error,setError]=useState("")
  const selected=preferences.presets.find(preset=>preset.id===preferences.selectedPresetId)||preferences.presets[0]
  async function save(value:TagPreferences){try{await onSave(value);setError("");return true}catch(reason){setError(String(reason));return false}}
  return <div className="tag-preset-picker"><div className="tag-preset-select"><label>标签预设<select aria-label="标签预设" disabled={disabled} value={preferences.selectedPresetId} onChange={event=>void save({...preferences,selectedPresetId:event.target.value})}>{preferences.presets.map(preset=><option key={preset.id} value={preset.id}>{preset.name}</option>)}</select></label><button disabled={disabled} onClick={()=>{setEditing(!editing);setId(selected.id);setName(selected.name);setWords(selected.keywords.join("\n"))}}>编辑预设</button></div>
    <p className="ml-help tag-keywords">{selected.keywords.join(" · ")}</p>
    {editing&&<fieldset disabled={disabled} className="tag-preset-editor"><label>预设名称<input aria-label="预设名称" value={name} onChange={event=>setName(event.target.value)}/></label><label>关键词（每行一个）<textarea aria-label="预设关键词" rows={3} value={words} onChange={event=>setWords(event.target.value)}/></label><div className="ml-toolbar"><button onClick={()=>{setId(crypto.randomUUID());setName("自定义标签");setWords(selected.keywords.join("\n"))}}>新增预设</button><button disabled={preferences.presets.length<=1||!preferences.presets.some(preset=>preset.id===id)} onClick={()=>{const presets=preferences.presets.filter(preset=>preset.id!==id);void save({...preferences,presets,selectedPresetId:presets[0].id}).then(ok=>{if(ok)setEditing(false)})}}>删除当前预设</button><button className="primary" onClick={()=>{const preset={id,name,keywords:words.split(/[\r\n,，]+/).map(word=>word.trim()).filter(Boolean)},presets=preferences.presets.some(item=>item.id===id)?preferences.presets.map(item=>item.id===id?preset:item):[...preferences.presets,preset];void save({...preferences,presets,selectedPresetId:id}).then(ok=>{if(ok)setEditing(false)})}}>保存预设</button></div></fieldset>}
    {error&&<p className="error-notice" role="alert">{error}</p>}
  </div>
}
