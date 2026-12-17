import {describe,it,expect} from "vitest"
import {mergeAlignment,removeConflictingEvidence} from "./semanticAlignment"
import type {SemanticBinding} from "../shared/multilingual"
const evidence=(start=0):SemanticBinding=>({version:1,rowKey:"row",source:{start,end:start+3,text:"one"},targets:{DE:{start,end:start+3,text:"ein"}}})
describe("partial semantic evidence",()=>{
  it("retains independent layers when two source owners overlap",()=>{
    const checked=removeConflictingEvidence({bindings:{a:evidence(),b:evidence(),c:evidence(10)},issues:[]},["DE"])
    expect(Object.keys(checked.bindings)).toEqual(["c"]);expect(checked.issues.length).toBeGreaterThan(0)
  })
  it("removes only the conflicting target language",()=>{
    const left=evidence(),right=evidence(10)
    left.targets.FR={start:0,end:3,text:"un"};right.targets.FR={start:0,end:3,text:"un"}
    const checked=removeConflictingEvidence({bindings:{a:left,b:right},issues:[]},["DE","FR"])
    expect(checked.bindings.a.targets.DE).toBeDefined();expect(checked.bindings.b.targets.DE).toBeDefined()
    expect(checked.bindings.a.targets.FR).toBeUndefined();expect(checked.bindings.b.targets.FR).toBeUndefined()
  })
  it("merges valid targets from two verification responses",()=>{
    const first=evidence(),second=evidence();second.targets={FR:{start:0,end:2,text:"un"}}
    const merged=mergeAlignment({bindings:{a:first},issues:[]},{bindings:{a:second},issues:[]})
    expect(Object.keys(merged.bindings.a.targets).sort()).toEqual(["DE","FR"])
    expect(first.targets.FR).toBeUndefined()
  })
  it("rejects disagreement instead of overwriting the first verified row",()=>{
    const merged=mergeAlignment({bindings:{a:evidence()},issues:[]},{bindings:{a:{...evidence(),rowKey:"different"}},issues:[]})
    expect(merged.bindings.a).toBeUndefined();expect(merged.issues.join()).toContain("不一致")
  })
})
