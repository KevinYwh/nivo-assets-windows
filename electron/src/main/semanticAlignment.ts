import type {MultilingualText,SemanticBinding,WorkbookRow} from "../shared/multilingual"
import {referenceFor,validateSemantic} from "../shared/multilingualEvidence"

export interface DecodedAlignment {bindings:Record<string,SemanticBinding>;issues:string[]}
export function mergeAlignment(first:DecodedAlignment,second:DecodedAlignment):DecodedAlignment {
  const result:DecodedAlignment={bindings:structuredClone(first.bindings),issues:[...first.issues,...second.issues]}
  for(const [id,binding] of Object.entries(second.bindings)){
    const previous=result.bindings[id]
    if(!previous){result.bindings[id]=structuredClone(binding);continue}
    if(previous.rowKey!==binding.rowKey||previous.source.start!==binding.source.start||previous.source.end!==binding.source.end){delete result.bindings[id];result.issues.push(`文字 ${id} 两次语义对应不一致`);continue}
    for(const [code,ref] of Object.entries(binding.targets)){
      const old=previous.targets[code]
      if(old&&(old.start!==ref.start||old.end!==ref.end)){delete previous.targets[code];result.issues.push(`文字 ${id} / ${code} 两次片段不一致`)}else previous.targets[code]=ref
    }
  }
  return result
}
/** A bad layer/language must not discard unrelated validated original copy. */
export function decodeAlignment(value:unknown,texts:MultilingualText[],rows:WorkbookRow[],source:string,languages:string[]):DecodedAlignment {
  if(!value||!Array.isArray((value as any).bindings))throw new Error("AI 对应列表格式无效")
  const result:DecodedAlignment={bindings:{},issues:[]},duplicates=new Set<string>()
  for(const item of (value as any).bindings){
    const layer=/^t(\d+)$/.exec(String(item?.layer)),rowIndex=/^r(\d+)$/.exec(String(item?.row))
    const text=layer?texts[Number(layer[1])]:undefined,row=rowIndex?rows[Number(rowIndex[1])]:undefined
    if(!text||!row){result.issues.push("AI 返回未知图层或来源行，已忽略该项");continue}
    const id=String(text.id)
    if(result.bindings[id]||duplicates.has(id)){delete result.bindings[id];duplicates.add(id);result.issues.push(`文字 ${id} 返回重复对应，需检查`);continue}
    try{
      if(rows.filter(candidate=>candidate.texts[source]===row.texts[source]).length>1)throw new Error("候选行原文重复，需确认卖点")
      const binding:SemanticBinding={version:1,rowKey:row.key,source:referenceFor(row.texts[source],item.source),targets:{}}
      validateSemantic(binding,row,source,text.text,[])
      for(const code of languages){
        if(!row.texts[code]?.trim()){result.issues.push(`文字 ${id} / ${code} 缺少原表文案`);continue}
        try{
          binding.targets[code]=referenceFor(row.texts[code],item.targets?.[code])
          validateSemantic(binding,row,source,text.text,[code])
        }catch(reason){delete binding.targets[code];result.issues.push(`文字 ${id} / ${code}：${(reason as Error).message}`)}
      }
      if(Object.keys(binding.targets).length)result.bindings[id]=binding
    }catch(reason){result.issues.push(`文字 ${id}：${(reason as Error).message}`)}
  }
  return removeConflictingEvidence(result,languages)
}

/** Remove only conflicting owners (or target languages), never an entire group. */
export function removeConflictingEvidence(result:DecodedAlignment,languages:string[]):DecodedAlignment {
  const entries=Object.entries(result.bindings),badSource=new Set<string>(),badTargets=new Set<string>()
  for(let i=0;i<entries.length;i++)for(let j=i+1;j<entries.length;j++){
    const [leftId,left]=entries[i],[rightId,right]=entries[j];if(left.rowKey!==right.rowKey)continue
    for(const code of ["source",...languages]){
      const a=code==="source"?left.source:left.targets[code],b=code==="source"?right.source:right.targets[code]
      if(!a||!b||a.start>=b.end||a.end<=b.start)continue
      result.issues.push(`文字 ${leftId}、${rightId} 的 ${code} 片段重复占用，未采用冲突项`)
      if(code==="source"){badSource.add(leftId);badSource.add(rightId)}else{badTargets.add(`${leftId}:${code}`);badTargets.add(`${rightId}:${code}`)}
    }
  }
  for(const [id,binding] of entries){
    if(badSource.has(id)){delete result.bindings[id];continue}
    for(const code of languages)if(badTargets.has(`${id}:${code}`))delete binding.targets[code]
    if(!Object.keys(binding.targets).length)delete result.bindings[id]
  }
  return result
}
