import type {MultilingualGroup, MultilingualScan} from "../../shared/multilingual"
import type {TranslationGroup, TranslationPreferences, TranslationResult} from "../../shared/translation"
import {DEFAULT_TRANSLATION_LANGUAGES} from "../../shared/translation"
import {translationBlockingIssues,translationStyleRuns} from "../../shared/translationStyles"

export interface TranslationSource {group:MultilingualGroup;boardName:string;boardId:number;existing:string[];eligible:boolean}
/** Continue only after an explicitly rolled-back group; unknown state is unsafe. */
export function stopAfterTranslationFailure(message:string):boolean {
  if(/当前文档|文档路径|画板范围|图层文案或排版已变化|超时|过期|后端|通信|回滚失败/.test(message))return true
  if(/已回滚|目标语种组已存在|目标语种组已被创建/.test(message))return false
  return true
}
export function translationSources(scan:MultilingualScan):TranslationSource[] {
  return scan.boards.flatMap(board=>board.groups.filter(group=>group.language.toUpperCase()==="EN").map(group=>({
    group,boardName:board.name,boardId:board.id,
    existing:[...new Set(board.groups.filter(other=>other.parentId===group.parentId && other.id!==group.id).map(other=>other.language.toUpperCase()))],
    eligible:group.texts.length>0 && translationBlockingIssues(group).length===0 && group.texts.every(text=>!text.locked&&(!text.mixed||translationStyleRuns(text).length>0)&&!text.missingFont&&Boolean(text.text.trim())),
  })))
}
export function parseProtectedTerms(value:string):string[] {
  return [...new Set(value.split(/[\n\r,，;；]+/).map(term=>term.trim()).filter(Boolean))]
}
export function cleanTranslationPreferences(value:Partial<TranslationPreferences>|null|undefined):TranslationPreferences {
  const targetLanguages=Array.isArray(value?.targetLanguages)?value.targetLanguages.filter(code=>typeof code==="string"&&/^[A-Z]{2}(?:-[A-Z]{2})?$/.test(code)&&code!=="EN"):[...DEFAULT_TRANSLATION_LANGUAGES]
  return {targetLanguages:[...new Set(targetLanguages)],protectedTerms:Array.isArray(value?.protectedTerms)?parseProtectedTerms(value.protectedTerms.filter(term=>typeof term==="string").join("\n")):[],...(value?.app==="AI"||value?.app==="PS"?{app:value.app}:{})}
}
/** Changes invalidate the in-memory preview; returning to a matching UI does not auto-run anything. */
export function translationSnapshotKey(scan:MultilingualScan,groupIds:number[],languages:string[],terms:string[]):string {
  const selected=new Set(groupIds)
  return JSON.stringify({app:scan.app||"PS",documentId:scan.documentId,path:scan.path,groups:translationSources(scan).filter(source=>selected.has(source.group.id)).map(source=>({id:source.group.id,signature:source.group.signature,existing:source.existing.slice().sort()})).sort((a,b)=>a.id-b.id),languages:[...new Set(languages)].sort(),terms:[...new Set(terms)].sort()})
}
export function translationWork(scan:MultilingualScan,groupIds:number[],languages:string[]) {
  const selected=new Set(groupIds),sources=translationSources(scan).filter(source=>selected.has(source.group.id)&&source.eligible)
  const pending=sources.map(source=>({...source,missing:languages.filter(code=>!source.existing.includes(code))})).filter(source=>source.missing.length>0)
  const uniqueTexts=new Set(pending.flatMap(source=>source.group.texts.map(text=>text.text)))
  return {sources,pending,groupCount:pending.length,taskCount:pending.reduce((count,source)=>count+source.missing.length,0),uniqueTextCount:uniqueTexts.size}
}
export function previewIsCurrent(preview:{key:string;result:TranslationResult}|null,currentKey:string,consumed:boolean):boolean {
  return Boolean(preview&&!consumed&&preview.key===currentKey&&preview.result.groups.length)
}
/** Both lifecycles matter: React StrictMode replays initialization, and users may rescan. */
export function acceptsTranslationScan(request:{owner:number;scan:number},active:{owner:number;scan:number},mounted:boolean):boolean {
  return mounted&&request.owner===active.owner&&request.scan===active.scan
}
export function editTranslation(groups:TranslationGroup[],groupId:number,layerId:number,language:string,value:string):TranslationGroup[] {
  return groups.map(group=>group.groupId!==groupId?group:{...group,texts:group.texts.map(text=>text.layerId!==layerId?text:{...text,translations:{...text.translations,[language]:value}})})
}
export function editTranslationSegment(groups:TranslationGroup[],groupId:number,layerId:number,language:string,index:number,value:string):TranslationGroup[] {
  return groups.map(group=>group.groupId!==groupId?group:{...group,texts:group.texts.map(text=>{
    if(text.layerId!==layerId||!text.styleSegments?.[language]?.[index])return text
    const segments=text.styleSegments[language].map((segment,i)=>i===index?{...segment,text:value}:segment)
    return {...text,translations:{...text.translations,[language]:segments.map(segment=>segment.text).join("")},styleSegments:{...text.styleSegments,[language]:segments}}
  })})
}
/** Never forward a response for another document/snapshot or a newly unselected group. */
export function currentTranslationGroups(result:TranslationResult,scan:MultilingualScan,groupIds:number[]):TranslationGroup[] {
  const selected=new Set(groupIds),sources=new Map(translationSources(scan).map(source=>[source.group.id,source.group]))
  const counts=new Map<number,number>()
  for(const group of result.groups)counts.set(group.groupId,(counts.get(group.groupId)||0)+1)
  return result.groups.filter(group=>{
    const source=sources.get(group.groupId)
    return counts.get(group.groupId)===1&&selected.has(group.groupId)&&source?.signature===group.signature&&group.sourceLanguage==="EN"&&group.texts.length===source.texts.length&&new Set(group.texts.map(text=>text.layerId)).size===group.texts.length&&group.texts.every(text=>source.texts.some(original=>original.id===text.layerId&&original.text===text.source))
  })
}
