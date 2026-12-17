import {describe,it,expect,vi} from "vitest"
import {buildWorksheetTargetJobs,WorksheetRequestBudget,RequestBudgetError,type WorksheetSourceMatch} from "./worksheetAlignmentPlan"
import type {WorkbookRow} from "../shared/multilingual"

const row:WorkbookRow={key:"row-original",row:7,label:"Feature",texts:{EN:"Pure water\nEasy care",DE:"Reines Wasser\nEinfache Pflege",FR:"Eau pure\nEntretien facile"}}
const source=(layerId=10,groupId=1,targetLanguages=["DE","FR"]):WorksheetSourceMatch=>({sourceLanguage:"EN",rowKey:row.key,source:{start:0,end:10,text:"Pure water"},owner:{groupId,layerId},targetLanguages})
describe("worksheet-scoped target alignment plan",()=>{
  it("deduplicates the same original fragment across artboards and request order",()=>{
    const input=[source(10,1),source(20,2),source(10,1)]
    const jobs=buildWorksheetTargetJobs(input,[row],["FR","DE"])
    expect(jobs).toHaveLength(1);expect(jobs[0].items).toHaveLength(1)
    expect(jobs[0].items[0].owners).toEqual([{groupId:1,layerId:10},{groupId:2,layerId:20}])
    expect(buildWorksheetTargetJobs([...input].reverse(),[row],["DE","FR"])).toEqual(jobs)
    expect(jobs[0].key).toBe(buildWorksheetTargetJobs([source(999,88)],[row],["DE","FR"])[0].key)
  })
  it("plans 113 Photoshop layers and 50 unique fragments by cells, never eight-layer batches",()=>{
    const originals=Array.from({length:50},(_,index)=>`Copy ${String(index).padStart(2,"0")}`),cell=originals.join("\n")
    const workbookRow={...row,texts:{...row.texts,EN:cell}}
    const matches=Array.from({length:113},(_,index)=>{
      const text=originals[index%50],start=cell.indexOf(text)
      return {...source(index+1,Math.floor(index/8)+1),source:{start,end:start+text.length,text}}
    })
    const jobs=buildWorksheetTargetJobs(matches,[workbookRow],["DE","FR"])
    expect(jobs).toHaveLength(1);expect(jobs[0].items).toHaveLength(50)
    expect(jobs[0].items.flatMap(item=>item.owners)).toHaveLength(113)
  })
  it("merges owner-requested languages per fragment, not unrelated item requirements",()=>{
    const jobs=buildWorksheetTargetJobs([source(10,1,["FR"]),source(11,2,["DE"]),{...source(12,1,["DE"]),source:{start:11,end:20,text:"Easy care"}}],[row],["DE","FR","EN"])
    expect(jobs[0].languages).toEqual(["DE","FR"])
    expect(jobs[0].items.map(item=>item.languages)).toEqual([["DE","FR"],["DE"]])
    expect(jobs[0].items.map(item=>item.id)).toEqual(["s0","s1"])
    expect(buildWorksheetTargetJobs([source(10,1,["FR"])],[row],["DE","FR"])[0].key).not.toBe(jobs[0].key)
  })
  it("keeps cache identities across row insertion, relabeling and Photoshop identity changes",()=>{
    const before=buildWorksheetTargetJobs([source()],[row],["DE","FR"])[0]
    const moved={...row,key:"after-insertion",row:42,label:"Renamed feature"}
    const after=buildWorksheetTargetJobs([{...source(80,9),rowKey:moved.key}],[moved],["FR","DE"])[0]
    expect(after.key).toBe(before.key);expect(after.row.key).toBe(moved.key)
  })
  it("invalidates relevant cells and model/rules, but not unrequested languages",()=>{
    const before=buildWorksheetTargetJobs([source(10,1,["DE"])],[row],["DE","FR"])[0].key
    expect(buildWorksheetTargetJobs([source(10,1,["DE"])],[{...row,texts:{...row.texts,FR:"Changed unused copy"}}],["DE","FR"])[0].key).toBe(before)
    expect(buildWorksheetTargetJobs([source(10,1,["DE"])],[{...row,texts:{...row.texts,DE:"Changed requested copy"}}],["DE","FR"])[0].key).not.toBe(before)
    expect(buildWorksheetTargetJobs([source(10,1,["DE"])],[row],["DE","FR"],{ruleVersion:"next"})[0].key).not.toBe(before)
    expect(buildWorksheetTargetJobs([source(10,1,["DE"])],[row],["DE","FR"],{model:"different-model"})[0].key).not.toBe(before)
  })
  it("does not plan paid work for missing cells, forbidden languages or source language",()=>{
    expect(buildWorksheetTargetJobs([source(10,1,["EN","FR"])],[{...row,texts:{...row.texts,FR:""}}],["EN","DE","FR"])).toEqual([])
    expect(buildWorksheetTargetJobs([source(10,1,["DE"])],[row],["FR"])).toEqual([])
  })
  it("rejects stale references, duplicate row identities and split Unicode",()=>{
    expect(()=>buildWorksheetTargetJobs([{...source(),source:{start:0,end:10,text:"Invented!!"}}],[row],["DE"])).toThrow(/来源范围/)
    expect(()=>buildWorksheetTargetJobs([source()],[row,{...row}],["DE"])).toThrow(/身份重复/)
    const unicode={...row,texts:{...row.texts,EN:"😀 Pure water"}}
    expect(()=>buildWorksheetTargetJobs([{...source(),source:{start:1,end:2,text:"\ude00"}}],[unicode],["DE"])).toThrow(/来源范围/)
  })
})

describe("hard HTTP request budget",()=>{
  it("counts each attempt including a failed request/retry, with no refund",()=>{
    const budget=new WorksheetRequestBudget()
    budget.reserve({body:"first",maxTokens:1024})
    // A network exception does not change the reservation. A retry is another request.
    budget.reserve({body:"retry",maxTokens:1024})
    expect(budget.usage).toEqual({requests:2,bodyBytes:10,outputTokens:2048})
    expect(()=>budget.reserve({body:"third",maxTokens:1})).toThrowError(expect.objectContaining({code:"REQUEST_LIMIT"}))
    expect(budget.usage.requests).toBe(2)
  })
  it("charges actual UTF-8 bytes across request bodies, not JavaScript string length",()=>{
    const budget=new WorksheetRequestBudget()
    budget.reserve({body:"你".repeat(2000),maxTokens:1000})
    expect(budget.usage.bodyBytes).toBe(6000)
    expect(()=>budget.reserve({body:"你".repeat(2001),maxTokens:1000})).toThrowError(expect.objectContaining({code:"BODY_LIMIT"}))
    expect(budget.usage.requests).toBe(1)
    budget.reserve({body:Buffer.from("你".repeat(2000)),maxTokens:1000})
    expect(budget.usage.bodyBytes).toBe(12000)
  })
  it("reserves cumulative maximum output, regardless of actual response length",()=>{
    const budget=new WorksheetRequestBudget()
    budget.reserve({body:"{}",maxTokens:2048})
    expect(()=>budget.reserve({body:"{}",maxTokens:1})).toThrowError(expect.objectContaining({code:"OUTPUT_LIMIT"}))
    expect(budget.usage).toEqual({requests:1,bodyBytes:2,outputTokens:2048})
  })
  it("rejects expired work and aborts an in-flight signal at the deadline",()=>{
    vi.useFakeTimers()
    try{
      const budget=new WorksheetRequestBudget({deadlineMs:100})
      const signal=budget.signal
      expect(budget.reserve({body:"{}",maxTokens:1}).timeoutMs).toBeLessThanOrEqual(100)
      vi.advanceTimersByTime(100)
      expect(signal.aborted).toBe(true)
      expect(()=>budget.reserve({body:"{}",maxTokens:1})).toThrowError(expect.objectContaining({code:"DEADLINE"}))
      expect(budget.usage.requests).toBe(1);budget.dispose()
    }finally{vi.useRealTimers()}
  })
  it("supports explicit normal-run limits but keeps strict defaults independent",()=>{
    const expanded=new WorksheetRequestBudget({maxRequests:4,maxBodyBytes:24000,maxOutputTokens:4096})
    for(let i=0;i<4;i++)expanded.reserve({body:"x".repeat(6000),maxTokens:1024})
    expect(expanded.usage.requests).toBe(4)
    expect(new WorksheetRequestBudget().limits.maxRequests).toBe(2)
  })
  it("validates input atomically and returns immutable usage copies",()=>{
    const budget=new WorksheetRequestBudget()
    expect(()=>budget.reserve({body:"{}",maxTokens:0})).toThrow(RequestBudgetError)
    expect(()=>new WorksheetRequestBudget({maxRequests:NaN})).toThrow(RequestBudgetError)
    expect(budget.usage.requests).toBe(0)
    const usage=budget.usage;usage.requests=999
    expect(budget.usage.requests).toBe(0)
  })
})
