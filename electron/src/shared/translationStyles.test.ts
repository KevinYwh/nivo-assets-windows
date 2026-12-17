import {describe,expect,it} from "vitest"
import {translationBlockingIssues,translationStyleRuns,validateStyleSegments} from "./translationStyles"

const source="4,000\rBottles of 500ml Water"
const text={text:source,mixed:true,styleRuns:[{id:"s0",start:0,end:6,text:source.slice(0,6)},{id:"s1",start:6,end:source.length,text:source.slice(6)}]}
describe("word-corresponding translation styles",()=>{
  it("keeps original UTF16 spans and accepts reordered translated style segments",()=>{
    const runs=translationStyleRuns(text)
    expect(runs).toHaveLength(2)
    const segments=[{styleId:"s1",text:"Flaschen mit 500ml Wasser: "},{styleId:"s0",text:"4.000"}]
    expect(validateStyleSegments(runs,segments.map(s=>s.text).join(""),segments)).toEqual(segments)
  })
  it("rejects numeric emphasis transferred to the wrong original style",()=>{
    expect(()=>validateStyleSegments(translationStyleRuns(text),"4.000 Flaschen mit 500ml Wasser",[{styleId:"s1",text:"4.000 "},{styleId:"s0",text:"Flaschen mit 500ml Wasser"}])).toThrow(/数字/)
  })
  it("rejects unknown, missing, incomplete and stale style plans",()=>{
    for(const value of [undefined,[],[{styleId:"bad",text:"translated"}],[{styleId:"s0",text:"4.000"}]])expect(()=>validateStyleSegments(translationStyleRuns(text),"translated",value)).toThrow()
    expect(translationStyleRuns({...text,styleRuns:[{...text.styleRuns[0],end:7},text.styleRuns[1]]})).toEqual([])
  })
  it("keeps unchanged certification codes in their original style, not the translated heading style",()=>{
    const runs=[{id:"s0",text:"European standards: "},{id:"s1",text:"CE/GS/ROHS"}]
    expect(()=>validateStyleSegments(runs,"Normes européennes : CE/GS/ROHS",[{styleId:"s1",text:"Normes européennes : "},{styleId:"s0",text:"CE/GS/ROHS"}])).toThrow(/认证代码/)
  })
  it("ignores formatting applied only to a trailing space, but not real blockers",()=>{
    const single={text:"1 ",mixed:true,name:"Value",styleRuns:[{id:"s0",start:0,end:1,text:"1"},{id:"s1",start:1,end:2,text:" "}]}
    expect(translationStyleRuns(single).map(r=>r.id)).toEqual(["s0","s0"])
    expect(translationBlockingIssues({texts:[single],issues:["Value：包含混合文字样式，需要手动处理","missing font"]} as any)).toEqual(["missing font"])
  })
})
