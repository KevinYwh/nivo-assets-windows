import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { runInNewContext } from "node:vm"
import { describe, expect, it } from "vitest"

const script = readFileSync(resolve("python/multilingual_ps.jsx"), "utf8")
function scan(brokenRequired = false, explicitNeutral = false, phantomArtboard = false, nativeParent = false) {
  const unit = (n: number) => ({ as: () => n })
  const text = {
    contents: "Test title", font: "ArialMT", size: unit(24),
    get leading() { throw new Error("Auto or mixed leading has no scalar value") },
    get tracking() { throw new Error("Mixed tracking is not available") },
    get justification() { if (brokenRequired) throw new Error("Unreadable alignment"); return "LEFT" },
    kind: "POINT", position: [unit(10), unit(20)],
  }
  const layer = { id: 2, name: "Title", kind: "TEXT", textItem: text,
    bounds: [unit(10), unit(20), unit(100), unit(50)], visible: true, allLocked: false }
  const doc = { id: 1, name: "fixture.psd", width: unit(900), height: unit(900), layers: [] as unknown[] }
  const group = { id: 3, name: "EN", typename: "LayerSet", parent: doc, visible: true, allLocked: false, layers: [layer] }
  const board = { id: 231, name: '能效', typename: 'LayerSet', parent: doc, visible: true, allLocked: false, layers: [group] }
  if(nativeParent)Object.assign(group,{parent:board})
  doc.layers.push(nativeParent?board:group)
  let descriptorId=0
  const kinds={STRINGTYPE:1,UNITDOUBLE:2,DOUBLETYPE:3,INTEGERTYPE:4,BOOLEANTYPE:5,ENUMERATEDTYPE:6,OBJECTTYPE:7}
  const neutral: Record<string,unknown>={tracking:0,horizontalScale:100,verticalScale:100,baselineShift:0,syntheticBold:false,syntheticItalic:false,underline:"underlineOff",strikethrough:"strikethroughOff"}
  const style=(values:Record<string,unknown>)=>({hasKey:(key:string)=>key in values,getType:(key:string)=>typeof values[key]==="boolean"?kinds.BOOLEANTYPE:typeof values[key]==="string"?kinds.ENUMERATEDTYPE:kinds.INTEGERTYPE,getInteger:(key:string)=>values[key],getBoolean:(key:string)=>values[key],getEnumerationValue:(key:string)=>values[key]})
  const textDescriptor = { getList: () => explicitNeutral ? {count:2,getObjectValue:(index:number)=>({getInteger:()=>index*5,getObjectValue:()=>style(index?neutral:{})})} : {count:0}, toStream: () => "original-styling" }
  return runInNewContext(`(function(){${script}})()`, {
    $:{global:{}},
    app: { documents: [doc], activeDocument: doc, fonts: [{ postScriptName: "ArialMT" }] },
    stringIDToTypeID: (key: string) => key,
    ActionReference: function(this: {putIdentifier?: (key:string,id:number) => void}) { this.putIdentifier = (_key,id) => {descriptorId=id} },
    executeActionGet: () => {
      const isBoard=nativeParent&&descriptorId===231
      const coordinates:Record<string,number>={left:552,top:604,right:3052,bottom:3104}
      return {hasKey:(key:string)=>(isBoard||phantomArtboard)&&['artboard','artboardEnabled'].includes(key),getBoolean:()=>isBoard,getObjectValue:(key:string)=>key==='artboard'&&isBoard?{getObjectValue:()=>({hasKey:()=>true,getType:()=>kinds.DOUBLETYPE,getDouble:(k:string)=>coordinates[k]})}:textDescriptor}
    },
    LayerKind: { TEXT: "TEXT" }, TextType: { PARAGRAPHTEXT: "PARAGRAPH" },
    DescValueType:kinds,
    operation: "scan", payload: { languages: ["EN"] }, encoded: (value: unknown) => value,
  })
}

describe("Photoshop multilingual scan compatibility", () => {
  it('inherits the real parent artboard instead of the phantom EN artboard',()=>{
    const result=scan(false,false,true,true)
    expect(result.ok).toBe(true)
    expect(result.boards).toHaveLength(1)
    expect(result.boards[0]).toMatchObject({id:231,rect:[552,604,3052,3104]})
    expect(result.boards[0].groups[0]).toMatchObject({name:'EN',boardId:231})
  })
  it("does not treat a PS 2019 ordinary EN group with a phantom artboard object as a board",()=>{
    const result=scan(false,false,true)
    expect(result.ok).toBe(true)
    expect(result.boards).toHaveLength(1)
    expect(result.boards[0].id).toBe(0)
    expect(result.boards[0].groups[0].name).toBe('EN')
    expect(result.boards[0].groups[0].boardId).toBe(0)
  })
  it("reads artboard numbers using their native descriptor type",()=>{
    const helper=script.slice(script.indexOf('  function descriptorNumber('),script.indexOf('  function rect('))
    const kinds={UNITDOUBLE:1,DOUBLETYPE:2,INTEGERTYPE:3}
    for(const type of Object.values(kinds)){
      const values:Record<string,number>={left:552,top:604,right:3052,bottom:3104},calls:string[]=[]
      const numeric={hasKey:(key:string)=>key in values,getType:()=>type,getUnitDoubleValue:(key:string)=>{calls.push('unit');return values[key]},getDouble:(key:string)=>{calls.push('double');return values[key]},getInteger:(key:string)=>{calls.push('integer');return values[key]}}
      const read=runInNewContext(`${helper};readArtboardRect`,{s2t:(key:string)=>key,DescValueType:kinds})
      expect(read({getObjectValue:()=>({getObjectValue:()=>numeric})})).toEqual([552,604,3052,3104])
      expect(calls).toEqual(Array(4).fill(type===1?'unit':type===2?'double':'integer'))
    }
  })
  it("accepts unavailable optional leading/tracking without changing typography", () => {
    const result = scan()
    expect(result.ok).toBe(true)
    const group = result.boards[0].groups[0]
    expect(group.issues).toEqual([])
    expect(group.texts[0]).toMatchObject({size: 24, leading: null, tracking: null})
    expect(group.texts[0].styleFingerprint).toMatch(/^\d+:[a-f0-9]+:[a-f0-9]+$/)
  })
  it("isolates unreadable required text properties to a blocking group issue", () => {
    const result = scan(true)
    expect(result.ok).toBe(true)
    expect(result.boards[0].groups[0].issues.join(" ")).toContain("Unreadable alignment")
    expect(result.boards[0].groups[0].texts).toHaveLength(0)
  })
  it("does not call implicit and explicit neutral typography mixed styles",()=>{
    const result=scan(false,true)
    expect(result.ok).toBe(true)
    expect(result.boards[0].groups[0].texts[0].mixed).toBe(false)
    expect(result.boards[0].groups[0].issues).toEqual([])
  })
})
