/** Validation shared by the privileged sender and the consumer before writing PSD text. */
const numeric="[+-]?\\d+(?:(?:[.,]\\d+)|(?:[ \\u00a0\\u202f]\\d{3}(?!\\d)))*"
const unitPatterns:Array<[string,string]>=[
  ["ml","ml\\b"],["l","l\\b"],["kw","kw\\b"],["w","w\\b"],["kg","kg\\b"],["g","g\\b"],
  ["hz","hz\\b"],["percent","%"],["c","°\\s*c\\b"],["f","°\\s*f\\b"],
  ["s","(?:s|secs?|sek|seconds?|sekunden?|segundos?|secondes?|secondi|seconden)\\b"],
  ["min","(?:min|minutes?|minuten?|minutos?|minuti|minuut)\\b"],
  ["h","(?:h|hours?|stunden?|heures?|horas?|ore|uur)\\b"],
  ["months","(?:months?|monate?n?|mes(?:es)?|mois|mes[ei]|maand(?:en)?)\\b"],
  ["years","(?:years?|jahre?n?|a[nñ]os?|ans?|anni|jaren)\\b"],
  ["um","[μµ]m\\b"],["mm","mm\\b"],["cm","cm\\b"],["m","m\\b"],["v","v\\b"]
]
function numberValue(raw:string):string {
  raw=raw.replace(/[ \u00a0\u202f]/g,"")
  const sign=raw.startsWith("-")?"-":""
  raw=raw.replace(/^[+-]/,"")
  // A separator followed by three digits denotes grouping. Mixed separators
  // use the last separator for decimals (2,000.5 <-> 2.000,5).
  if(raw.includes(",")&&raw.includes(".")){
    const at=Math.max(raw.lastIndexOf(","),raw.lastIndexOf("."))
    raw=raw.slice(0,at).replace(/[.,]/g,"")+"."+raw.slice(at+1)
  }else if(/^[1-9]\d{0,2}(?:[.,]\d{3})+$/.test(raw))raw=raw.replace(/[.,]/g,"")
  else raw=raw.replace(",",".")
  raw=raw.replace(/^0+(?=\d)/,"").replace(/(\.\d*?)0+$/,"$1").replace(/\.$/,"")
  return (raw==="0"?"":sign)+raw
}
export function translationInvariants(text:string):string[] {
  // Hyphens between numbers indicate a range, not a negative endpoint.
  const value=text.replace(/(?<=\d)\s*[-–—−]\s*(?=\d)/g," ")
  const tokens=[...value.matchAll(new RegExp(numeric,"g"))].map(([raw])=>`n:${numberValue(raw)}`)
  for(const [unit,pattern] of unitPatterns){
    for(const match of value.matchAll(new RegExp(`(${numeric})\\s*${pattern}`,"gi")))tokens.push(`u:${numberValue(match[1])}:${unit}`)
  }
  for(const model of text.match(/\b(?=[A-Z0-9_-]*[A-Z])(?=[A-Z0-9_-]*\d)[A-Z0-9]+(?:[-_][A-Z0-9]+)*\b/g)||[]){
    if(!/^\d+(?:ML|L|KW|W|KG|G|HZ|MM|CM|M|V|S|MIN|H)$/.test(model))tokens.push(`m:${model}`)
  }
  return tokens.sort()
}
function termCount(text:string,term:string):number {
  // Designer line wraps are not part of a brand phrase. Words, punctuation
  // and case stay literal; only whitespace between its words is flexible.
  const escaped=term.split(/\s+/).map(word=>word.replace(/[.*+?^${}()|[\]\\]/g,"\\$&")).join("\\s+")
  const start=/^[\p{L}\p{N}_]/u.test(term)?"(?<![\\p{L}\\p{N}_])":""
  const end=/[\p{L}\p{N}_]$/u.test(term)?"(?![\\p{L}\\p{N}_])":""
  return [...text.matchAll(new RegExp(start+escaped+end,"gu"))].length
}
export function validateTranslation(source:string,target:unknown,protectedTerms:readonly string[]=[]):string[] {
  if(typeof target!=="string"||!target.trim())return ["译文为空或类型无效"]
  const problems:string[]=[]
  if(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(target))problems.push("译文包含不支持的控制字符")
  if(target.length>Math.max(2000,source.length*8+300))problems.push("译文明显超出原文长度")
  if(translationInvariants(source).join("|")!==translationInvariants(target).join("|"))problems.push("译文改变了数字、单位或型号")
  for(const term of [...new Set(protectedTerms.map(value=>value.trim()).filter(Boolean))]){
    if(termCount(source,term)!==termCount(target,term))problems.push(`译文未原样保留保护词：${term}`)
  }
  return problems
}
/** Keep only pure technical parameters locally, never prose containing a number. */
export function isParameterOnlyText(text:string):boolean {
  let rest=text.trim()
  if(!rest||!/[0-9]/.test(rest))return false
  rest=rest.replace(/\b(?=[A-Z0-9_-]*[A-Z])(?=[A-Z0-9_-]*\d)[A-Z0-9]+(?:[-_][A-Z0-9]+)*\b/g,"")
  for(const [,pattern] of unitPatterns)rest=rest.replace(new RegExp(`(?:${numeric})\\s*${pattern}`,"gi"),"")
  rest=rest.replace(new RegExp(numeric,"g"),"").replace(/[\s×xX*+÷=/:;,().%°–—−-]/g,"")
  return !rest
}
