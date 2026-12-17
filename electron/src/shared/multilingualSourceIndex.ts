import type {CellReference,WorkbookRow} from "./multilingual"

export interface SourceCandidate {
  rowKey:string
  row:number
  source:CellReference
  kind:"cell"|"fragment"
}
export type UnresolvedSourceReason="empty"|"missing"|"ambiguous"|"anchor-conflict"|"overlapping-fragments"
export interface UnresolvedSource {
  layerId:number
  text:string
  reason:UnresolvedSourceReason
  message:string
  candidates:SourceCandidate[]
}
export interface GroupSources {
  bindings:Record<string,SourceCandidate>
  unresolved:UnresolvedSource[]
  unresolvedById:Record<string,UnresolvedSource>
  anchoredRows:string[]
}
interface MappedText {text:string;starts:number[];ends:number[]}
interface IndexedCell {row:WorkbookRow;raw:string;normalized:MappedText}
interface Unit {value:string;start:number;end:number;space:boolean}

const punctuation=/[\p{P}+%=≈×÷°]/u
const wordEnd=/[\p{L}\p{N}\p{M}_]$/u
const wordStart=/^[\p{L}\p{N}\p{M}_]/u

/** Matching-only normalization. Offsets always address the unchanged UTF-16 cell. */
function mappedText(raw:string):MappedText {
  const units:Unit[]=[]
  let offset=0
  for(const character of raw){
    const start=offset;offset+=character.length
    if(/\s/u.test(character)){
      if(units.at(-1)?.space)units[units.length-1].end=offset
      else units.push({value:" ",start,end:offset,space:true})
    }else units.push({value:character.toLowerCase(),start,end:offset,space:false})
  }
  let text=""
  const starts:number[]=[],ends:number[]=[]
  for(let i=0;i<units.length;i++){
    const unit=units[i]
    // Ignore layout gaps adjoining punctuation, not punctuation itself. Do not
    // normalize different dashes, quotes, decimal marks or other real symbols.
    if(unit.space&&(i===0||i===units.length-1||punctuation.test(units[i-1].value)||punctuation.test(units[i+1].value)))continue
    text+=unit.value
    for(let n=0;n<unit.value.length;n++){starts.push(unit.start);ends.push(unit.end)}
  }
  return {text,starts,ends}
}

function compoundAt(value:string,start:number,end:number):{value:string;start:number;end:number} {
  let left=start,right=end
  while(left>0&&/[A-Za-z0-9_-]/.test(value[left-1]))left--
  while(right<value.length&&/[A-Za-z0-9_-]/.test(value[right]))right++
  return {value:value.slice(left,right),start:left,end:right}
}

function validBoundary(cell:string,start:number,end:number,needle:string,rawBefore:string,rawAfter:string):boolean {
  const before=cell.slice(0,start),after=cell.slice(end)
  if(wordStart.test(needle)&&wordEnd.test(before))return false
  if(wordEnd.test(needle)&&wordStart.test(after))return false
  // A model such as ABC-123 must not become an apparent match for just ABC or
  // 123. Pure ordinary words separated by hyphens remain searchable fragments.
  const compound=compoundAt(cell,start,end)
  if((compound.start<start||compound.end>end)&&/[A-Za-z]/.test(compound.value)&&/\d/.test(compound.value)&&/[-_]/.test(compound.value))return false
  // Do not take the tail of 2,500 or the 1 of 0.001 as a standalone number.
  if(/^\d/u.test(needle)&&/\d[.,]$/u.test(rawBefore))return false
  if(/\d$/u.test(needle)&&/^[.,]\d/u.test(rawAfter))return false
  return true
}

/** Build once per imported source-language column; no persistent stale cache. */
export function createSourceIndex(rows:readonly WorkbookRow[],sourceLanguage:string){
  const cells:IndexedCell[]=rows.map(row=>({row,raw:row.texts[sourceLanguage]||"",normalized:mappedText(row.texts[sourceLanguage]||"")}))
  return {
    find(text:string):SourceCandidate[]{
      const needle=mappedText(text).text
      if(!needle)return []
      const candidates:SourceCandidate[]=[]
      for(const cell of cells){
        const haystack=cell.normalized.text
        for(let from=haystack.indexOf(needle);from>=0;from=haystack.indexOf(needle,from+1)){
          const to=from+needle.length
          const start=cell.normalized.starts[from],end=cell.normalized.ends[to-1]
          if(!validBoundary(haystack,from,to,needle,cell.raw.slice(0,start),cell.raw.slice(end)))continue
          candidates.push({rowKey:cell.row.key,row:cell.row.row,source:{start,end,text:cell.raw.slice(start,end)},kind:from===0&&to===haystack.length?"cell":"fragment"})
        }
      }
      return candidates
    }
  }
}

export function findSourceCandidates(text:string,rows:readonly WorkbookRow[],sourceLanguage:string):SourceCandidate[]{
  return createSourceIndex(rows,sourceLanguage).find(text)
}

function distinctive(text:string):boolean {
  const normalized=mappedText(text).text
  return (normalized.match(/[\p{L}\p{N}]/gu)||[]).length>=8&&(normalized.match(/\p{L}/gu)||[]).length>=4
}

/** Independent unique companions disambiguate rows. No layer order or vote. */
export function resolveGroupSources(texts:readonly {id:number;text:string}[],rows:readonly WorkbookRow[],sourceLanguage:string):GroupSources {
  const index=createSourceIndex(rows,sourceLanguage)
  const candidates=new Map(texts.map(text=>[String(text.id),index.find(text.text)]))
  const anchoredRows=new Set<string>()
  for(const text of texts){const options=candidates.get(String(text.id))!;if(options.length===1&&distinctive(text.text))anchoredRows.add(options[0].rowKey)}
  const result:GroupSources={bindings:{},unresolved:[],unresolvedById:{},anchoredRows:[...anchoredRows]}
  for(const text of texts){
    const id=String(text.id),options=candidates.get(id)!
    if(!mappedText(text.text).text){result.unresolvedById[id]={layerId:text.id,text:text.text,reason:"empty",message:"母版文字为空",candidates:[]};continue}
    if(!options.length){result.unresolvedById[id]={layerId:text.id,text:text.text,reason:"missing",message:"未找到保持标点、数字和型号的原表片段",candidates:[]};continue}
    const anchored=options.filter(option=>anchoredRows.has(option.rowKey))
    if(options.length===1)result.bindings[id]=options[0]
    else if(anchored.length===1)result.bindings[id]=anchored[0]
    else result.unresolvedById[id]={layerId:text.id,text:text.text,reason:anchored.length>1?"anchor-conflict":"ambiguous",message:anchored.length>1?"同组独特文案关联了多个候选来源，不能唯一消歧":"原文片段存在重复，缺少可靠同组锚点",candidates:options}
  }
  // Identical master copy can legitimately appear at several places in an
  // artboard. Only non-identical overlapping source fragments need review.
  const conflicts=new Set<string>()
  for(let i=0;i<texts.length;i++)for(let j=i+1;j<texts.length;j++){
    const a=texts[i],b=texts[j],left=result.bindings[a.id],right=result.bindings[b.id]
    if(!left||!right||left.rowKey!==right.rowKey||mappedText(a.text).text===mappedText(b.text).text)continue
    if(left.source.start<right.source.end&&left.source.end>right.source.start){conflicts.add(String(a.id));conflicts.add(String(b.id))}
  }
  for(const id of conflicts){const text=texts.find(text=>String(text.id)===id)!;result.unresolvedById[id]={layerId:text.id,text:text.text,reason:"overlapping-fragments",message:"不同母版文字占用同一原表片段，需要确认其拆分关系",candidates:candidates.get(id)!};delete result.bindings[id]}
  result.unresolved=Object.values(result.unresolvedById)
  return result
}
