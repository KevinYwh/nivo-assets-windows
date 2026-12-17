import {createHash} from "node:crypto"
import type {CellReference,WorkbookRow} from "../shared/multilingual"

export const WORKSHEET_ALIGNMENT_MODEL="deepseek-flash"
export const WORKSHEET_ALIGNMENT_RULE_VERSION="worksheet-target-v1"

export interface WorksheetOwner {groupId:number;layerId:number}
export interface WorksheetSourceMatch {
  sourceLanguage:string
  rowKey:string
  source:CellReference
  owner:WorksheetOwner
  targetLanguages:string[]
}
export interface WorksheetTargetItem {
  id:string
  source:CellReference
  owners:WorksheetOwner[]
  /** Only target languages still requested for this original-cell fragment. */
  languages:string[]
}
export interface WorksheetTargetJob {
  /** Content identity: excludes row numbers, row keys and Photoshop identities. */
  key:string
  sourceLanguage:string
  row:WorkbookRow
  languages:string[]
  items:WorksheetTargetItem[]
}
export interface WorksheetPlanOptions {model?:string;ruleVersion?:string}

const compare=(left:string,right:string)=>left<right?-1:left>right?1:0
const sortedCodes=(codes:readonly string[])=>[...new Set(codes)].sort(compare)
const ownerKey=(owner:WorksheetOwner)=>`${owner.groupId}:${owner.layerId}`
const referenceKey=(source:CellReference)=>JSON.stringify([source.start,source.end,source.text])

function validSource(source:CellReference,cell:string):boolean {
  if(!source||!Number.isSafeInteger(source.start)||!Number.isSafeInteger(source.end)||source.start<0||source.end<=source.start||source.end>cell.length||!source.text.trim()||cell.slice(source.start,source.end)!==source.text)return false
  // Shared references use UTF-16 offsets. A malformed range must not split an
  // astral character even when its isolated surrogate text happens to match.
  return [source.start,source.end].every(edge=>!(edge>0&&edge<cell.length&&cell.charCodeAt(edge)>=0xdc00&&cell.charCodeAt(edge)<=0xdfff&&cell.charCodeAt(edge-1)>=0xd800&&cell.charCodeAt(edge-1)<=0xdbff))
}

/**
 * Build each used source-cell/target-language region once, independently from
 * the count/order of PSD layers or artboards. No network, tokenization or keys.
 * Empty/missing target cells cannot be aligned; leave them to local diagnostics.
 */
export function buildWorksheetTargetJobs(sources:readonly WorksheetSourceMatch[],rows:readonly WorkbookRow[],languages:readonly string[],options:WorksheetPlanOptions={}):WorksheetTargetJob[] {
  const allowed=new Set(languages),lookup=new Map<string,WorkbookRow>()
  for(const row of rows){if(lookup.has(row.key))throw new Error("文案行身份重复，不能安全规划 AI 对齐");lookup.set(row.key,row)}
  type Item={source:CellReference;owners:Map<string,WorksheetOwner>;languages:Set<string>}
  type Group={sourceLanguage:string;row:WorkbookRow;items:Map<string,Item>}
  const groups=new Map<string,Group>()
  for(const match of sources){
    const row=lookup.get(match.rowKey)
    if(!row)throw new Error("原文来源行已不存在，请重新识别")
    const cell=row.texts[match.sourceLanguage]
    if(typeof cell!=="string"||!validSource(match.source,cell))throw new Error("原文来源范围已变化，不能规划 AI 对齐")
    if(!Number.isSafeInteger(match.owner.groupId)||!Number.isSafeInteger(match.owner.layerId)||match.owner.groupId<0||match.owner.layerId<0)throw new Error("图层身份无效，不能规划 AI 对齐")
    const requested=sortedCodes(match.targetLanguages.filter(code=>allowed.has(code)&&code!==match.sourceLanguage&&Boolean(row.texts[code]?.trim())))
    if(!requested.length)continue
    const groupKey=JSON.stringify([match.sourceLanguage,row.key])
    let group=groups.get(groupKey)
    if(!group){group={sourceLanguage:match.sourceLanguage,row,items:new Map()};groups.set(groupKey,group)}
    const key=referenceKey(match.source)
    let item=group.items.get(key)
    if(!item){item={source:{...match.source},owners:new Map(),languages:new Set()};group.items.set(key,item)}
    item.owners.set(ownerKey(match.owner),{...match.owner})
    for(const code of requested)item.languages.add(code)
  }
  const model=options.model||WORKSHEET_ALIGNMENT_MODEL,ruleVersion=options.ruleVersion||WORKSHEET_ALIGNMENT_RULE_VERSION
  const jobs=[...groups.values()].map(group=>{
    const items:WorksheetTargetItem[]=[...group.items.values()].sort((left,right)=>left.source.start-right.source.start||left.source.end-right.source.end||compare(left.source.text,right.source.text)).map((item,index)=>({
      id:`s${index}`,source:{...item.source},languages:sortedCodes([...item.languages]),
      owners:[...item.owners.values()].sort((left,right)=>left.groupId-right.groupId||left.layerId-right.layerId)
    }))
    const requested=sortedCodes(items.flatMap(item=>item.languages))
    const identity={model,ruleVersion,sourceLanguage:group.sourceLanguage,sourceCell:group.row.texts[group.sourceLanguage],targets:requested.map(code=>[code,group.row.texts[code]]),items:items.map(item=>({source:item.source,languages:item.languages}))}
    const key=createHash("sha256").update(JSON.stringify(identity)).digest("hex")
    return {key,sourceLanguage:group.sourceLanguage,row:group.row,languages:requested,items}
  })
  return jobs.sort((left,right)=>compare(left.key,right.key)||compare(left.sourceLanguage,right.sourceLanguage)||compare(left.row.key,right.row.key))
}

export interface RequestBudgetLimits {
  maxRequests:number
  maxBodyBytes:number
  maxOutputTokens:number
  deadlineMs:number
}
export const DEFAULT_WORKSHEET_REQUEST_LIMITS:Readonly<RequestBudgetLimits>=Object.freeze({maxRequests:2,maxBodyBytes:12_000,maxOutputTokens:2_048,deadlineMs:60_000})
export type RequestBudgetErrorCode="REQUEST_LIMIT"|"BODY_LIMIT"|"OUTPUT_LIMIT"|"DEADLINE"|"INVALID_RESERVATION"
export class RequestBudgetError extends Error {
  constructor(public readonly code:RequestBudgetErrorCode,message:string){super(message);this.name="RequestBudgetError"}
}
export interface RequestBudgetUsage {requests:number;bodyBytes:number;outputTokens:number}
export interface RequestReservation {request:number;bodyBytes:number;maxTokens:number;timeoutMs:number;deadlineAt:number}

/**
 * Reserve once immediately before every actual HTTP attempt. Failed requests,
 * retries and cancellations retain their reservation: provider usage may have
 * occurred even when no response reaches us. Never refunds or sends a request.
 */
export class WorksheetRequestBudget {
  readonly limits:Readonly<RequestBudgetLimits>
  readonly deadlineAt:number
  private readonly clock:()=>number
  private consumed:RequestBudgetUsage={requests:0,bodyBytes:0,outputTokens:0}
  private readonly controller=new AbortController()
  private timer:ReturnType<typeof setTimeout>|undefined
  constructor(limits:Partial<RequestBudgetLimits>={},now:()=>number=Date.now){
    const resolved={...DEFAULT_WORKSHEET_REQUEST_LIMITS,...limits}
    if(Object.values(resolved).some(value=>!Number.isSafeInteger(value)||value<=0))throw new RequestBudgetError("INVALID_RESERVATION","AI 请求预算必须是正整数")
    this.limits=Object.freeze(resolved);this.clock=now;this.deadlineAt=now()+resolved.deadlineMs
  }
  get usage():RequestBudgetUsage{return {...this.consumed}}
  get remainingMs():number{return Math.max(0,this.deadlineAt-this.clock())}
  assertWithinDeadline():void {
    if(this.remainingMs<=0){this.controller.abort(new RequestBudgetError("DEADLINE","AI 识别已达到本次时间上限，保留已完成对应"));throw new RequestBudgetError("DEADLINE","AI 识别已达到本次时间上限，保留已完成对应")}
  }
  /** Pass this to fetch (combined with the user-cancel signal) for in-flight enforcement. */
  get signal():AbortSignal {
    this.assertWithinDeadline()
    if(!this.timer){this.timer=setTimeout(()=>this.controller.abort(new RequestBudgetError("DEADLINE","AI 识别已达到本次时间上限")),this.remainingMs);this.timer.unref?.()}
    return this.controller.signal
  }
  reserve(request:{body:string|Uint8Array;maxTokens:number}):RequestReservation {
    this.assertWithinDeadline()
    if(!Number.isSafeInteger(request.maxTokens)||request.maxTokens<=0||!(typeof request.body==="string"||request.body instanceof Uint8Array))throw new RequestBudgetError("INVALID_RESERVATION","AI 请求预算参数无效")
    const bodyBytes=typeof request.body==="string"?Buffer.byteLength(request.body,"utf8"):request.body.byteLength
    if(this.consumed.requests+1>this.limits.maxRequests)throw new RequestBudgetError("REQUEST_LIMIT","已达到本次 AI 请求次数上限，保留已完成对应")
    if(this.consumed.bodyBytes+bodyBytes>this.limits.maxBodyBytes)throw new RequestBudgetError("BODY_LIMIT","已达到本次 AI 输入体积上限，保留已完成对应")
    if(this.consumed.outputTokens+request.maxTokens>this.limits.maxOutputTokens)throw new RequestBudgetError("OUTPUT_LIMIT","已达到本次 AI 输出预算上限，保留已完成对应")
    this.consumed={requests:this.consumed.requests+1,bodyBytes:this.consumed.bodyBytes+bodyBytes,outputTokens:this.consumed.outputTokens+request.maxTokens}
    return {request:this.consumed.requests,bodyBytes,maxTokens:request.maxTokens,timeoutMs:this.remainingMs,deadlineAt:this.deadlineAt}
  }
  dispose():void {if(this.timer){clearTimeout(this.timer);this.timer=undefined}}
}

export {WorksheetRequestBudget as RequestBudget}
