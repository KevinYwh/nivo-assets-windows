import type {CellReference, SemanticBinding, WorkbookRow} from "./multilingual"

export function invariantTokens(value: string): string[] {
  const original=value
  value=value.replace(/(?<=\d)\s*[-–—−]\s*(?=\d)/g," ")
  const number=(raw:string)=>/^[+-]?\d{1,3}(?:[.,]\d{3})+$/.test(raw)?raw.replace(/[.,]/g,""):raw.replace(",",".")
  const result=[...value.matchAll(/[+-]?\d+(?:[.,]\d+)*/g)].map(([raw])=>`n:${number(raw)}`)
  for(const model of original.match(/\b(?=[A-Z0-9_-]*[A-Z])(?=[A-Z0-9_-]*\d)[A-Z0-9]+(?:[-_][A-Z0-9]+)*\b/g)||[])if(!/^\d+(?:ML|L|KW|W|KG|G|HZ|MM|CM|V|S|MIN|H)$/.test(model))result.push(`m:${model}`)
  const units: Array<[string,string]>=[["ml","ml\\b"],["l","l\\b"],["kw","kw\\b"],["w","w\\b"],["kg","kg\\b"],["g","g\\b"],["hz","hz\\b"],["percent","%"],["months","(?:months?|monate?n?|mes(?:es)?|mois|mes[ei]|maand(?:en)?)\\b"],["years","(?:years?|jahre?n?|a[nñ]os?|ans?|anni|jaren)\\b"]]
  for(const [unit,pattern] of units)for(const match of value.matchAll(new RegExp(`([+-]?\\d+(?:[.,]\\d+)*)\\s*${pattern}`,"gi")))result.push(`u:${number(match[1])}:${unit}`)
  for(const [unit,pattern] of [["s","(?:s|secs?|sek|seconds?|sekunden?|segundos?|secondes?|secondi|seconden)\\b"],["min","(?:min|minutes?|minuten?|minutos?|minuti|minuut)\\b"],["h","(?:h|hours?|stunden?|heures?|horas?|ore|uur)\\b"],["um","[μµ]m\\b"],["mm","mm\\b"],["cm","cm\\b"],["v","v\\b"]])for(const match of value.matchAll(new RegExp(`([+-]?\\d+(?:[.,]\\d+)*)\\s*${pattern}`,"gi")))result.push(`u:${number(match[1])}:${unit}`)
  if(/°\s*c\b/i.test(value))result.push("u:c")
  if(/°\s*f\b/i.test(value))result.push("u:f")
  return result.sort()
}
export const sameInvariants=(a:string,b:string)=>invariantTokens(a).join("|")===invariantTokens(b).join("|")
export function referenceFor(cell:string, quote:unknown): CellReference {
  if(typeof quote!=="string" || !quote.trim())throw new Error("AI 返回了空文案片段")
  const start=cell.indexOf(quote)
  if(start>=0){if(cell.indexOf(quote,start+1)>=0)throw new Error("AI 片段不在原表中或存在重复歧义");return {start,end:start+quote.length,text:quote}}
  // Recover only layout whitespace, never spelling, punctuation or translation.
  // The stored range and replacement remain exact original-cell characters.
  const pattern=quote.trim().split(/\s+/).map(word=>word.replace(/[.*+?^${}()|[\]\\]/g,"\\$&")).join("\\s+")
  const matches=[...cell.matchAll(new RegExp(pattern,"g"))]
  if(matches.length!==1)throw new Error("AI 片段不在原表中或存在重复歧义")
  return {start:matches[0].index!,end:matches[0].index!+matches[0][0].length,text:matches[0][0]}
}
export function validateSemantic(binding:SemanticBinding,row:WorkbookRow,sourceLanguage:string,actualText:string,languages:string[]) {
  if(binding.version!==1 || binding.rowKey!==row.key)throw new Error("AI 来源行已变化")
  const check=(cell:string,ref:CellReference)=>{
    if(!ref || typeof ref.text!=="string" || !ref.text.trim() || !Number.isInteger(ref.start)||!Number.isInteger(ref.end)||ref.start<0||ref.end<=ref.start||ref.end>cell.length||cell.slice(ref.start,ref.end)!==ref.text)throw new Error("AI 文案来源校验失败")
    for(const edge of [ref.start,ref.end])if(edge>0&&edge<cell.length&&cell.charCodeAt(edge)>=0xdc00&&cell.charCodeAt(edge)<=0xdfff&&cell.charCodeAt(edge-1)>=0xd800&&cell.charCodeAt(edge-1)<=0xdbff)throw new Error("AI 范围截断 Unicode 字符")
  }
  check(row.texts[sourceLanguage]||"",binding.source)
  if(!sameInvariants(actualText,binding.source.text))throw new Error("母版与原表的数字、单位或型号不一致")
  for(const code of languages){if(!row.texts[code]?.trim()&&!binding.targets[code])continue;check(row.texts[code]||"",binding.targets[code]);if(!sameInvariants(binding.source.text,binding.targets[code].text))throw new Error(`${code} 数字、单位或型号不一致`)}
}
export function assertNoOverlap(bindings:Record<string,SemanticBinding>,languages:string[]) {
  const used=new Map<string,CellReference[]>()
  for(const binding of Object.values(bindings))for(const code of ["source",...languages]){
    const ref=code==="source"?binding.source:binding.targets[code];if(!ref)continue
    const key=`${binding.rowKey}:${code}`,ranges=used.get(key)||[]
    if(ranges.some(r=>ref.start<r.end&&ref.end>r.start))throw new Error("AI 文案片段重复占用")
    ranges.push(ref);used.set(key,ranges)
  }
}
