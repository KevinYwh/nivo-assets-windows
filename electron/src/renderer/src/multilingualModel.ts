import type { MultilingualChoice, MultilingualGroup, MultilingualScan, MultilingualText, MultilingualWorkbook, TextBinding, TextRegion, WorkbookRow } from "../../shared/multilingual"
import { suggestPreservedRegion } from "./multilingualLayout"
import {assertNoOverlap, validateSemantic,invariantTokens} from "../../shared/multilingualEvidence"
import type {AIRecognitionResult} from "../../shared/multilingual"

export function applySemanticResults(choices:MultilingualChoice[],result:AIRecognitionResult,scan:MultilingualScan,book:MultilingualWorkbook) {
  return choices.map(choice=>{
    const update=result.groups.find(g=>g.groupId===choice.groupId)
    const board=scan.boards.find(b=>b.groups.some(g=>g.id===choice.groupId)),group=board?.groups.find(g=>g.id===choice.groupId)
    if(!update||!group||!board)return choice
    assertNoOverlap(update.bindings,choice.targets)
    const bindings={...choice.bindings}
    for(const text of group.texts){
      const semantic=update.bindings[text.id];if(!semantic)continue
      const row=book.rows.find(r=>r.key===semantic.rowKey);if(!row)throw new Error("AI 对应行已失效")
        validateSemantic(semantic,row,group.language,text.text,Object.keys(semantic.targets))
      const previous=bindings[text.id]
      const next={...previous,start:0,end:1,rowKey:row.key,semantic,overrides:{...previous.overrides},targetIds:{...previous.targetIds},targetRegions:{...previous.targetRegions}}
      for(const code of choice.targets){
        if(!semantic.targets[code])continue
        next.overrides[code]=semantic.targets[code].text
        const targets=board.groups.filter(g=>g.parentId===group.parentId&&g.language===code)
        if(targets.length!==1)continue
        if(next.targetIds[code]&&targets[0].texts.some(t=>t.id===next.targetIds[code]))continue
        const exact=targets[0].texts.filter(t=>normalizedCopy(t.text)===normalizedCopy(next.overrides[code]))
        if(exact.length===1){next.targetIds[code]=exact[0].id;next.targetRegions[code]=suggestRegion(exact[0],targets[0],board.rect)}
      }
      bindings[text.id]=next
    }
    return {...choice,rowKey:choice.rowKey||Object.values(update.bindings)[0]?.rowKey||"",bindings,confirmed:false}
  })
}

export const normalizedCopy = (value: string) => value.replace(/(^|[\r\n])\s*(?:大标题|小标题|主标题|副标题|标题|正文|headline|title|subtitle|body)\s*[:：]\s*/gi, "$1").replace(/(^|[\r\n])\s*[✓✔•·]\s*/g, "$1").replace(/\s+/g, " ").trim().toLocaleLowerCase()
export const splitCopy = (value: string) => value.split(/\r\n|\r|\n/).map((line) => line.trim()).filter(Boolean)

/** Recognition is independent of writable fonts/styles and existing target IDs. */
export function recognitionSummary(choices:MultilingualChoice[],scan:MultilingualScan,book:MultilingualWorkbook){
  let sources=0,sourceTotal=0,translations=0,translationTotal=0
  const pending=new Set<number>()
  for(const choice of choices.filter(c=>c.selected)){
    const group=scan.boards.flatMap(b=>b.groups).find(g=>g.id===choice.groupId);if(!group)continue
    for(const text of group.texts){
      sourceTotal++;translationTotal+=choice.targets.length
      const binding=choice.bindings[text.id],row=book.rows.find(r=>r.key===(binding?.rowKey||choice.rowKey))
      let sourceValid=false
      if(binding&&row){
        if(binding.semantic){try{validateSemantic(binding.semantic,row,group.language,text.text,[]);sourceValid=true}catch{}}
        else {const parts=splitCopy(row.texts[group.language]||"");sourceValid=binding.start>=0&&binding.end>binding.start&&binding.end<=parts.length&&(binding.manual||normalizedCopy(parts.slice(binding.start,binding.end).join(" "))===normalizedCopy(text.text))}
      }
      if(sourceValid)sources++;else pending.add(choice.groupId)
      for(const code of choice.targets){
        let valid=false
        if(sourceValid&&binding&&row){
          if(binding.semantic){try{validateSemantic(binding.semantic,row,group.language,text.text,[code]);valid=Boolean(binding.semantic.targets[code])}catch{}}
          else valid=Boolean(binding.overrides[code]?.trim()||targetCopy(binding,row,group.language,code)?.trim())
        }
        if(valid)translations++;else pending.add(choice.groupId)
      }
    }
  }
  return {sources,sourceTotal,translations,translationTotal,pending}
}

type CopyRange = {start: number; end: number}
type CopyIndex = {parts: string[]; queries: Map<string, CopyRange[]>}
// Copy strings, rather than paths/row numbers, are the cache key: importing a
// revised workbook cannot accidentally reuse stale associations. Bound both
// levels because project workbooks can be kept open for hours.
const copyIndices = new Map<string, CopyIndex>()
function copyIndex(value: string): CopyIndex {
  let index = copyIndices.get(value)
  if (!index) {
    index = {parts: splitCopy(value).map(normalizedCopy), queries: new Map()}
    copyIndices.set(value, index)
    if (copyIndices.size > 256) copyIndices.delete(copyIndices.keys().next().value!)
  }
  return index
}

export function fragmentMatch(text: string, value: string): CopyRange[] {
  const needle = normalizedCopy(text), index = copyIndex(value)
  if (!needle) return []
  let result = index.queries.get(needle)
  if (!result) {
    result = []
    for (let start = 0; start < index.parts.length; start++) {
      let candidate = ""
      for (let end = start + 1; end <= index.parts.length; end++) {
        candidate += (candidate ? " " : "") + index.parts[end - 1]
        if (candidate === needle) result.push({start, end})
        if (candidate.length > needle.length) break
      }
    }
    index.queries.set(needle, result)
    if (index.queries.size > 256) index.queries.delete(index.queries.keys().next().value!)
  }
  return result.map((range) => ({...range}))
}

export function suggestRegion(text: MultilingualText, group: MultilingualGroup, board: number[]): TextRegion {
  return suggestPreservedRegion(text, group, board)
}

/** Translation edits change workbook row keys, not the identity of a verified
 * Photoshop target layer. Reuse IDs only under the unchanged master signature. */
export function restoreTargetIdentities(choice: MultilingualChoice, previous: MultilingualChoice, source: MultilingualGroup, scan: MultilingualScan): MultilingualChoice {
  if (previous.signature !== source.signature || previous.groupId !== source.id) return choice
  const board = scan.boards.find((board) => board.id === source.boardId)!
  const bindings = {...choice.bindings}
  for (const text of source.texts) {
    const binding = bindings[text.id], old = previous.bindings[text.id]
    if (!binding || binding.start < 0 || !old) continue
    const targetIds = {...binding.targetIds}, targetRegions = {...binding.targetRegions}
    for (const code of choice.targets) {
      const owner = board.groups.find((group) => group.parentId === source.parentId && group.language === code && group.texts.some((target) => target.id === old.targetIds[code]))
      const target = owner?.texts.find((target) => target.id === old.targetIds[code])
      if (owner && target) {targetIds[code] = target.id; targetRegions[code] = suggestRegion(target, owner, board.rect)}
    }
    bindings[text.id] = {...binding, targetIds, targetRegions}
  }
  return {...choice, bindings}
}

export function bindChoice(group: MultilingualGroup, row: WorkbookRow | undefined, scan: MultilingualScan, languages: string[]): MultilingualChoice {
  const board = scan.boards.find((b) => b.id === group.boardId)!
  const bindings: Record<string, TextBinding> = {}
  const occupied = new Set<number>()
  for (const text of group.texts) {
    const matches = fragmentMatch(text.text, row?.texts[group.language] || "")
    const unique = matches.length === 1 && !Array.from({length: matches[0].end - matches[0].start}, (_, n) => n + matches[0].start).some((n) => occupied.has(n))
    const range = unique ? matches[0] : {start: -1, end: -1}
    if (unique) for (let n = range.start; n < range.end; n++) occupied.add(n)
    const binding: TextBinding = {...range, region: suggestRegion(text, group, board.rect), overrides: {}, targetIds: {}, targetRegions: {}}
    for (const language of languages.filter((code) => code !== group.language)) {
      const targets = board.groups.filter((g) => g.parentId === group.parentId && g.language === language)
      if (targets.length !== 1 || !row || !unique) continue
      const expected = targetCopy(binding, row, group.language, language)
      if (expected === undefined) continue
      binding.overrides[language] = expected
      const exact = targets[0].texts.filter((t) => normalizedCopy(t.text) === normalizedCopy(expected))
      if (exact.length === 1) {
        binding.targetIds[language] = exact[0].id
        binding.targetRegions[language] = suggestRegion(exact[0], targets[0], board.rect)
      }
    }
    bindings[String(text.id)] = binding
  }
  return {groupId: group.id, signature: group.signature, rowKey: row?.key || "", selected: true, confirmed: false, targets: languages.filter((code) => code !== group.language), bindings}
}

function copyRole(value: string): string | undefined {
  const label = value.match(/^\s*(大标题|主标题|标题|小标题|副标题|正文|headline|title|subtitle|body)\s*[:：]/i)?.[1].toLowerCase()
  if (!label) return undefined
  if (["大标题", "主标题", "标题", "headline", "title"].includes(label)) return "title"
  if (["小标题", "副标题", "subtitle"].includes(label)) return "subtitle"
  return "body"
}


/** Align source and target fragments using independent evidence, not row order. */
export function targetCopy(binding: Pick<TextBinding, "start" | "end">, row: WorkbookRow, source: string, language: string): string | undefined {
  const src = splitCopy(row.texts[source] || ""), dst = splitCopy(row.texts[language] || "")
  if (!dst.length || binding.start < 0 || binding.end <= binding.start || binding.end > src.length) return undefined
  if (binding.start === 0 && binding.end === src.length) {
    if (invariantTokens(src.join(" ")).join("|") !== invariantTokens(dst.join(" ")).join("|")) return undefined
    return dst.join(" ")
  }

  let sourceStart = 0, sourceEnd = src.length, targetStart = 0, targetEnd = dst.length
  // Identical section headings bound a local scope. They do not by themselves
  // authorize positional alignment within that scope.
  const sections = src.map((line, index) => ({line, index})).filter(({line}) => /[\u3400-\u9fff]/.test(line) && dst.filter((part) => part === line).length === 1)
  const before = sections.filter((anchor) => anchor.index < binding.start).at(-1)
  const after = sections.find((anchor) => anchor.index >= binding.end)
  if (before) {sourceStart = before.index + 1; targetStart = dst.indexOf(before.line) + 1}
  if (after) {sourceEnd = after.index; targetEnd = dst.indexOf(after.line)}
  if (targetStart > targetEnd) return undefined
  for (let index = sourceStart; index < sourceEnd; index++) {
    const role = copyRole(src[index])
    if (!role) continue
    const sameRole = dst.slice(targetStart, targetEnd).filter((part) => copyRole(part) === role)
    if (sameRole.length === 1 && invariantTokens(src[index]).join("|") !== invariantTokens(sameRole[0]).join("|")) return undefined
  }

  const pairs = new Map<number, number>(), used = new Set<number>()
  function connect(key: (value: string) => string | undefined) {
    const left = new Map<string, number[]>(), right = new Map<string, number[]>()
    for (let index = sourceStart; index < sourceEnd; index++) {
      const signature = key(src[index]); if (!signature) continue
      left.set(signature, [...(left.get(signature) || []), index])
    }
    for (let index = targetStart; index < targetEnd; index++) {
      const signature = key(dst[index]); if (!signature) continue
      right.set(signature, [...(right.get(signature) || []), index])
    }
    for (const [signature, indices] of left) {
      const targets = right.get(signature)
      if (indices.length !== 1 || targets?.length !== 1) continue
      const a = indices[0], b = targets[0]
      if ((pairs.has(a) && pairs.get(a) !== b) || (used.has(b) && pairs.get(a) !== b)) continue
      // A role or verbatim anchor cannot bypass mismatched numeric/model data.
      if (invariantTokens(src[a]).join("|") !== invariantTokens(dst[b]).join("|")) continue
      pairs.set(a, b); used.add(b)
    }
  }
  connect((value) => normalizedCopy(value) || undefined)
  connect(copyRole)
  connect((value) => invariantTokens(value).join("|") || undefined)

  const remainingSource = Array.from({length: sourceEnd - sourceStart}, (_, i) => i + sourceStart).filter((index) => !pairs.has(index))
  const remainingTarget = Array.from({length: targetEnd - targetStart}, (_, i) => i + targetStart).filter((index) => !used.has(index))
  // A single remainder may be deduced only after an independent anchor, not
  // merely because both columns happen to have an equal number of lines.
  if (pairs.size && remainingSource.length === 1 && remainingTarget.length === 1) {
    const a = remainingSource[0], b = remainingTarget[0]
    if (invariantTokens(src[a]).join("|") === invariantTokens(dst[b]).join("|")) pairs.set(a, b)
  }
  const mapped = Array.from({length: binding.end - binding.start}, (_, i) => pairs.get(binding.start + i))
  if (mapped.some((index) => index === undefined)) return undefined
  const indices = mapped as number[]
  if (indices.some((index, i) => i > 0 && index !== indices[i - 1] + 1)) return undefined
  return indices.map((index) => dst[index]).join(" ")
}

/** Each layer may use a different row. Repeated phrases need a fully covered
 * row with a distinct companion, not a majority vote from unrelated copy. */
export function autoBindChoice(group: MultilingualGroup, workbook: MultilingualWorkbook, scan: MultilingualScan): MultilingualChoice {
  const matches = group.texts.map((text) => ({text, rows: workbook.rows.flatMap((row) => {
    const ranges = fragmentMatch(text.text, row.texts[group.language] || "")
    return ranges.length === 1 ? [{row, range: ranges[0]}] : []
  })}))
  const anchoredRows = new Set<string>()
  const rowEvidence = new Map<string, Array<CopyRange & {unique: boolean; text: string}>>()
  for (const entry of matches) for (const match of entry.rows) {
    const evidence = {...match.range, unique: entry.rows.length === 1, text: entry.text.text}
    const existing = rowEvidence.get(match.row.key)
    if (existing) existing.push(evidence); else rowEvidence.set(match.row.key, [evidence])
  }
  for (const row of workbook.rows) {
    const ranges = rowEvidence.get(row.key) || []
    const covered = new Set(ranges.flatMap((range) => Array.from({length: range.end - range.start}, (_, i) => i + range.start)))
    if (covered.size === splitCopy(row.texts[group.language] || "").length && ranges.some((range) => range.unique && normalizedCopy(range.text).replace(/[^\p{L}\p{N}]/gu, "").length >= 8)) anchoredRows.add(row.key)
  }
  const choice = bindChoice(group, undefined, scan, Object.keys(workbook.columns))
  const occupied = new Set<string>()
  const board = scan.boards.find((board) => board.id === group.boardId)!
  for (const {text, rows} of matches) {
    const candidates = rows.length === 1 ? rows : rows.filter((match) => anchoredRows.has(match.row.key))
    const winner = candidates.length === 1 ? candidates[0] : undefined
    if (!winner) continue
    const evidence = normalizedCopy(text.text).replace(/[^\p{L}\p{N}]/gu, "").length
    if (evidence < 8 && !anchoredRows.has(winner.row.key)) continue
    const slots = Array.from({length: winner.range.end - winner.range.start}, (_, n) => `${winner.row.key}:${winner.range.start + n}`)
    if (slots.some((slot) => occupied.has(slot))) continue
    slots.forEach((slot) => occupied.add(slot))
    const binding = choice.bindings[text.id]
    Object.assign(binding, winner.range, {rowKey: winner.row.key})
    if (!choice.rowKey) choice.rowKey = winner.row.key
    for (const language of choice.targets) {
      const replacement = targetCopy(binding, winner.row, group.language, language)
      if (replacement === undefined) continue
      binding.overrides[language] = replacement
      const targets = board.groups.filter((target) => target.parentId === group.parentId && target.language === language)
      if (targets.length !== 1) continue
      const exact = targets[0].texts.filter((target) => normalizedCopy(target.text) === normalizedCopy(replacement))
      if (exact.length === 1) {
        binding.targetIds[language] = exact[0].id
        binding.targetRegions[language] = suggestRegion(exact[0], targets[0], board.rect)
      }
    }
  }
  return choice
}

export function candidateRows(group: MultilingualGroup, workbook: MultilingualWorkbook) {
  return workbook.rows.filter((row) => {
    const used = new Set<number>()
    return group.texts.length > 0 && group.texts.every((text) => {
      const matches = fragmentMatch(text.text, row.texts[group.language] || "")
      if (matches.length !== 1) return false
      for (let n = matches[0].start; n < matches[0].end; n++) {if (used.has(n)) return false; used.add(n)}
      return true
    })
  })
}

/** Content is authoritative. Fuzzy scores only order suggestions, never authorize writes. */
export function contentMatch(group: MultilingualGroup, workbook: MultilingualWorkbook) {
  const exact = candidateRows(group, workbook)
  const evidence = group.texts.map((text) => normalizedCopy(text.text)).join(" ")
  const distinctive = evidence.replace(/[^\p{L}\p{N}]/gu, "").length >= 12
  const automatic = exact.length === 1 && distinctive ? exact[0] : undefined
  const tokens = (value: string) => new Set(normalizedCopy(value).match(/[\p{L}\p{N}]+/gu) || [])
  const sourceTokens = tokens(evidence)
  const ranked = workbook.rows.map((row) => {
    const text = row.texts[group.language] || "", targetTokens = tokens(text)
    const matched = group.texts.filter((layer) => fragmentMatch(layer.text, text).length === 1).length
    const overlap = [...sourceTokens].filter((token) => targetTokens.has(token)).length
    return {row, matched, exact: exact.includes(row), score: matched / Math.max(1, group.texts.length) + overlap / Math.max(1, sourceTokens.size + targetTokens.size - overlap)}
  }).sort((a, b) => Number(b.exact) - Number(a.exact) || b.score - a.score || a.row.row - b.row.row)
  return {automatic, ranked, reason: automatic ? `全部 ${group.texts.length} 条母版文案唯一匹配` : exact.length > 1 ? `${exact.length} 行文案重复，需选择` : exact.length === 1 ? "文案过短，需确认卖点" : ranked[0]?.matched ? `${ranked[0].matched} / ${group.texts.length} 条文案匹配，需核对` : "未找到完整匹配，请核对候选"}
}

export function choiceProblems(choice: MultilingualChoice, group: MultilingualGroup, row: WorkbookRow | undefined, scan: MultilingualScan, workbook?: MultilingualWorkbook): string[] {
  const problems = [...group.issues]
  if (!row) return [...problems, "尚未对应卖点行"]
  const used = new Set<string>()
  for (const text of group.texts) {
    const b = choice.bindings[String(text.id)]
    const textRow = b?.rowKey ? workbook?.rows.find((r) => r.key === b.rowKey) : row
    if (!textRow) {problems.push(`${text.name}：未找到文案来源`); continue}
    const sourceParts = splitCopy(textRow.texts[group.language] || "")
    if (!b || (!b.semantic && (b.start < 0 || b.end <= b.start || b.end > sourceParts.length))) {problems.push(`${text.name}：请指定文案片段`); continue}
    if(b.semantic){try{validateSemantic(b.semantic,textRow,group.language,text.text,Object.keys(b.semantic.targets))}catch(reason){problems.push(String(reason));continue}}
    else for (let n = b.start; n < b.end; n++) {const key = `${textRow.key}:${n}`; if (used.has(key)) problems.push("母版文案片段被重复使用"); used.add(key)}
    for (const code of choice.targets) {
      if(b.semantic&&!b.semantic.targets[code]){problems.push(`${code} / ${text.name}：尚未确定原表译文片段`);continue}
      if (!textRow.texts[code]?.trim()) {problems.push(`${code} 缺少文案`); continue}
      const targets = scan.boards.find((board) => board.id === group.boardId)!.groups.filter((g) => g.parentId === group.parentId && g.language === code)
      if (targets.length > 1) problems.push(`${code} 存在多个同名组`)
      if (targets.length === 1 && !b.targetIds[code]) problems.push(`${code} / ${text.name}：请指定目标图层`)
      if (!b.overrides[code]?.trim() && targetCopy(b, textRow, group.language, code) === undefined) problems.push(`${code} 文案片段无法可靠对齐，需要指定目标内容`)
      const region = targets.length ? b.targetRegions[code] : b.region
      if (!region || !Object.values(region).every(Number.isFinite) || region.width <= 0 || region.height <= 0) problems.push(`${code}：请设置有效文字区域`)
    }
  }
  if (!choice.targets.length) problems.push("请选择目标语种")
  return [...new Set(problems)]
}
