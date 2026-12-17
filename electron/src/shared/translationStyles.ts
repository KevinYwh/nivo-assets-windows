import type {MultilingualGroup,MultilingualText} from "./multilingual"
import type {TranslationStyleSegment} from "./translation"
import {translationInvariants} from "./translationEvidence"

export function translationBlockingIssues(group:MultilingualGroup):string[] {
  const supported=new Set(group.texts.filter(text=>text.mixed&&translationStyleRuns(text).length).map(text=>`${text.name}：包含混合文字样式，需要手动处理`))
  return group.issues.filter(issue=>!supported.has(issue))
}
/** No font/colour descriptors leave Photoshop: these IDs only identify copy spans. */
export function translationStyleRuns(text:Pick<MultilingualText,"text"|"mixed"|"styleRuns">){
  if(!text.mixed)return []
  const runs=text.styleRuns
  if(!Array.isArray(runs)||!runs.length||runs.length>256)return []
  let cursor=0
  for(const run of runs){
    if(!/^s\d+$/.test(run.id)||run.start!==cursor||!Number.isSafeInteger(run.end)||run.end<=run.start||run.end>text.text.length||text.text.slice(run.start,run.end)!==run.text)return []
    for(const edge of [run.start,run.end])if(edge>0&&edge<text.text.length&&/[\ud800-\udbff]/.test(text.text[edge-1])&&/[\udc00-\udfff]/.test(text.text[edge]))return []
    cursor=run.end
  }
  if(cursor!==text.text.length)return []
  const visible=new Set(runs.filter(run=>run.text.trim()).map(run=>run.id))
  if(!visible.size)return []
  // Styling only a trailing space must not make a number impossible to translate.
  let previous=runs.find(run=>visible.has(run.id))!.id
  return runs.map(run=>{if(visible.has(run.id))previous=run.id;return {id:previous,text:run.text}})
}
export function validateStyleSegments(source:ReturnType<typeof translationStyleRuns>,target:string,value:unknown):TranslationStyleSegment[] {
  if(!Array.isArray(value)||!value.length||value.length>512)throw new Error("缺少译文单词的样式对应，未猜测分配")
  const expected=new Map<string,string>()
  for(const run of source)expected.set(run.id,(expected.get(run.id)||"")+run.text)
  const actual=new Map<string,string>(),segments:TranslationStyleSegment[]=[]
  for(const segment of value){
    if(!segment||typeof segment.styleId!=="string"||!expected.has(segment.styleId)||typeof segment.text!=="string"||!segment.text.length)throw new Error("译文样式编号无效")
    segments.push({styleId:segment.styleId,text:segment.text});actual.set(segment.styleId,(actual.get(segment.styleId)||"")+segment.text)
  }
  if(segments.map(segment=>segment.text).join("")!==target)throw new Error("译文与单词样式片段不一致")
  for(const [id,original] of expected){
    const translated=actual.get(id)
    if(original.trim()&&!translated?.trim())throw new Error("有母版样式未对应到译文单词")
    if(translationInvariants(original).join("|")!==translationInvariants(translated||"").join("|"))throw new Error("数字、单位或型号没有沿用对应原词的样式")
    for(const word of new Set(original.match(/[\p{L}][\p{L}\p{N}_-]{1,}/gu)||[])){
      const escaped=word.replace(/[.*+?^${}()|[\]\\]/g,"\\$&"),count=(text:string)=>[...text.matchAll(new RegExp(`(?<![\\p{L}\\p{N}_])${escaped}(?![\\p{L}\\p{N}_])`,"gu"))].length
      if([...expected.values()].filter(text=>count(text)>0).length===1&&count(target)>0&&count(translated||"")!==count(target))throw new Error("不变的词语或认证代码没有沿用对应原词的样式")
    }
  }
  return segments
}
