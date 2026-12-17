import {describe,it,expect} from "vitest"
import {assertNoOverlap,referenceFor,sameInvariants,validateSemantic} from "./multilingualEvidence"
import type {SemanticBinding} from "./multilingual"

describe("AI source-reference boundaries",()=>{
  it("accepts range separators, attached units and standard time abbreviations without losing numeric protection",()=>{
    for(const [left,right] of [["45-95°C","45–95 °C"],["2000W","2000 W"],["3 seconds","3 Sek."],["3-5 min","3–5 min"]])expect(sameInvariants(left,right)).toBe(true)
    expect(sameInvariants("-5°C","5°C")).toBe(false)
    expect(sameInvariants("45-95°C","45–85°C")).toBe(false)
    expect(sameInvariants("CBBEH3952-2B","CBBEH3952-3B")).toBe(false)
  })
  const row={key:"r",row:7,label:"Water",texts:{EN:"😀 Pure water",DE:"😀 Reines Wasser"}}
  const binding:SemanticBinding={version:1,rowKey:"r",source:referenceFor(row.texts.EN,"Pure water"),targets:{DE:referenceFor(row.texts.DE,"Reines Wasser")}}
  it("keeps exact UTF-16 references compatible with Photoshop and Python",()=>{
    expect(binding.source.start).toBe(3)
    expect(()=>validateSemantic(binding,row,"EN","Pure water",["DE"])).not.toThrow()
  })
  it("rejects oversized ends and ranges splitting an emoji",()=>{
    expect(()=>validateSemantic({...binding,source:{...binding.source,end:1000}},row,"EN","Pure water",["DE"])).toThrow()
    expect(()=>validateSemantic({...binding,source:{start:1,end:2,text:"\ude00"}},row,"EN","Pure water",["DE"])).toThrow(/Unicode/)
  })
  it("rejects repeated cell text and overlapping ownership",()=>{
    expect(referenceFor("Pure\n  water","Pure water")).toEqual({start:0,end:12,text:"Pure\n  water"})
    expect(()=>referenceFor("Pure! water","Pure water")).toThrow()
    expect(()=>validateSemantic({...binding,source:{start:2,end:3,text:" "}},row,"EN","",["DE"])).toThrow(/来源/)
    expect(()=>referenceFor("Boost Boost","Boost")).toThrow(/重复/)
    expect(()=>assertNoOverlap({a:binding,b:binding},["DE"])).toThrow(/重复/)
  })
  it("preserves units associated with values and models",()=>{
    expect(sameInvariants("500 ml + 2 L","500 L + 2 ml")).toBe(false)
    expect(sameInvariants("3 s","3 minutes")).toBe(false)
    expect(sameInvariants("2 Monate","2 months")).toBe(true)
    expect(sameInvariants("CBBEH3952 2000 W","CBBEH392B 2000 W")).toBe(false)
  })
})
