import {existsSync,readFileSync} from "node:fs"
import {describe,it,expect} from "vitest"
import {findSourceCandidates,resolveGroupSources} from "./multilingualSourceIndex"
import type {MultilingualScan,MultilingualWorkbook,WorkbookRow} from "./multilingual"

const row=(key:string,text:string,row=2):WorkbookRow=>({key,row,label:key,texts:{EN:text,DE:""}})
describe("offline source-character index",()=>{
  it("matches complete cells and interior fragments independent of layout breaks",()=>{
    const rows=[row("water","Title\nPure water for every family\nFooter")]
    const [match]=findSourceCandidates("PURE\rwater",rows,"EN")
    expect(match.kind).toBe("fragment");expect(match.source).toEqual({start:6,end:16,text:"Pure water"})
    expect(findSourceCandidates("title\rpure water for every family\rfooter",rows,"EN")[0].kind).toBe("cell")
  })
  it("preserves exact UTF-16 offsets through NBSP, punctuation gaps and emoji",()=>{
    const raw="😀 CE / GS\u00a0/ ROHS"
    const [match]=findSourceCandidates("ce/gs/rohs",[row("cert",raw)],"EN")
    expect(match.source).toEqual({start:3,end:raw.length,text:raw.slice(3)})
    expect(raw.slice(match.source.start,match.source.end)).toBe(match.source.text)
  })
  it("does not remove punctuation, change values, reorder codes or split models",()=>{
    const rows=[row("spec","ABC-123, 12 Months, 2,500 L; CE/GS/ROHS/REACH/PAHS/LFGB")]
    for(const text of ["ABC123","ABC-124","ABC","123","1","500","CE/GS/ROHS/PAHS/REACH/LFGB"]){expect(findSourceCandidates(text,rows,"EN"),text).toEqual([])}
    expect(findSourceCandidates("12 months",rows,"EN")).toHaveLength(1)
    expect(findSourceCandidates("2,500 L",rows,"EN")).toHaveLength(1)
  })
  it("does not treat a unit abbreviation as a word-internal prefix",()=>{
    expect(findSourceCandidates("In 3 s",[row("time","Hot water in 3 seconds")],"EN")).toEqual([])
    expect(findSourceCandidates("Hot water",[row("time","Hot water in 3 seconds")],"EN")).toHaveLength(1)
  })
  it("uses an independent unique companion to disambiguate a repeated phrase",()=>{
    const rows=[row("water","Pure water\nHelps reduce limescale"),row("kettle","Classic kettle\nHelps reduce limescale",3)]
    const result=resolveGroupSources([{id:2,text:"Helps reduce\rlimescale"},{id:1,text:"PURE water"}],rows,"EN")
    expect(result.bindings[2].rowKey).toBe("water");expect(result.unresolved).toEqual([])
    expect(resolveGroupSources([{id:2,text:"Helps reduce limescale"}],rows,"EN").unresolvedById[2].reason).toBe("ambiguous")
  })
  it("never uses order or a majority vote when distinct companions anchor both rows",()=>{
    const rows=[row("a","Pure water\nShared phrase"),row("b","Classic kettle\nShared phrase",3)]
    const result=resolveGroupSources([{id:1,text:"Pure water"},{id:2,text:"Classic kettle"},{id:3,text:"Shared phrase"}],rows,"EN")
    expect(result.unresolvedById[3].reason).toBe("anchor-conflict")
  })
  it("permits legitimate one-to-many reuse of exactly identical master wording",()=>{
    const result=resolveGroupSources([{id:1,text:"Filter capacity"},{id:2,text:"FILTER\rcapacity"},{id:3,text:"Filter capacity"}],[row("a","Filter capacity")],"EN")
    expect(Object.keys(result.bindings)).toHaveLength(3)
    expect(result.bindings[1].source).toEqual(result.bindings[3].source)
    expect(result.unresolved).toEqual([])
  })
  it("retains ambiguity for repeated occurrences within one cell and overlapping different phrases",()=>{
    expect(resolveGroupSources([{id:1,text:"Boost"}],[row("a","Boost\nBoost")],"EN").unresolvedById[1].reason).toBe("ambiguous")
    const result=resolveGroupSources([{id:1,text:"Pure water"},{id:2,text:"water"}],[row("a","Pure water")],"EN")
    expect(result.unresolvedById[1].reason).toBe("overlapping-fragments");expect(result.bindings).toEqual({})
  })
  it("does not force genuinely different workbook and Photoshop copy together",()=>{
    expect(resolveGroupSources([{id:1,text:"3 in 1, Ready to Drink"}],[row("a","Everything Included")],"EN").unresolvedById[1].reason).toBe("missing")
  })
})

const fixture="test-results/oneclick-fixture.json"
describe.skipIf(!existsSync(fixture))("read-only project-source audit (not AI accuracy)",()=>{
  it("measures direct provenance without rewriting the snapshot or inventing missing copy",()=>{
    const data=JSON.parse(readFileSync(fixture,"utf8")) as {scan:MultilingualScan;workbook:MultilingualWorkbook}
    const groups=data.scan.boards.flatMap(board=>board.groups).filter(group=>group.language==="EN")
    let bound=0,total=0;const reasons:Record<string,number>={}
    for(const group of groups){
      const result=resolveGroupSources(group.texts,data.workbook.rows,"EN")
      bound+=Object.keys(result.bindings).length;total+=group.texts.length
      for(const issue of Object.values(result.unresolved))reasons[issue.reason]=(reasons[issue.reason]||0)+1
      for(const candidate of Object.values(result.bindings)){
        const source=data.workbook.rows.find(row=>row.key===candidate.rowKey)!.texts.EN
        expect(source.slice(candidate.source.start,candidate.source.end)).toBe(candidate.source.text)
      }
      for(const text of group.texts)if(text.text==="3 in 1, Ready to Drink")expect(result.unresolvedById[text.id].reason).toBe("missing")
    }
    console.log("OFFLINE_SOURCE_PROVENANCE",JSON.stringify({groups:groups.length,total,bound,unresolved:total-bound,reasons,note:"Not an AI accuracy measurement"}))
    expect(total).toBe(113);expect(bound).toBeGreaterThan(19)
  })
})
