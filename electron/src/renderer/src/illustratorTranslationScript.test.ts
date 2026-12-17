import {readFileSync} from "node:fs"
import {resolve} from "node:path"
import {runInNewContext} from "node:vm"
import {describe,expect,it} from "vitest"

const script=readFileSync(resolve("python/multilingual_ai.jsx"),"utf8")
describe("Illustrator translation safety",()=>{
  it("wraps at ordinary whitespace without splitting words, NBSP or Unicode",()=>{
    const helper=script.slice(script.indexOf('  function pointWrapText('),script.indexOf('  function wrapPoint('))
    const wrap=runInNewContext(`${helper};pointWrapText`)
    const text='Long words électricité\rNext paragraph ① 😀 end '
    const result=wrap(text,10)
    expect(result.length).toBe(text.length)
    expect(result.replace(/\r/g,' ')).toBe(text.replace(/\r/g,' '))
    expect(result).toContain('électricité')
    expect(result).toContain('😀')
    expect(result.endsWith(' ')).toBe(true)
    expect(wrap('unbreakablelongword',2)).toBe('unbreakablelongword')
    expect(wrap('do\u00a0not',2)).toBe('do\u00a0not')
  })
  it("does not activate Illustrator ghost strokes when restoring NoColor text",()=>{
    const helper=script.slice(script.indexOf('  function applyStyle('),script.indexOf('  function applySegments('))
    const apply=runInNewContext(`${helper};applyStyle`,{app:{textFonts:{getByName:(name:string)=>name}},colorFrom:(color:unknown)=>color,attributeNames:['size','strokeWeight']})
    const attributes={strokeWeight:1,size:38.4}
    apply(attributes,{font:'FilsonPro-Medium',fill:{type:'RGBColor'},stroke:{type:'NoColor'},strokeWeight:1,size:38.4},1)
    expect(attributes.strokeWeight).toBe(0)
    expect(attributes.size).toBe(38.4)
    apply(attributes,{font:'FilsonPro-Medium',fill:{type:'RGBColor'},stroke:{type:'RGBColor'},strokeWeight:2,size:38.4},1)
    expect(attributes.strokeWeight).toBe(2)
  })
  it("uses ES3-safe collections and never saves or persists native DOM references",()=>{
    expect(script).not.toMatch(/\.map\(|\.filter\(|\.forEach\(|JSON\.parse|\.save\(|\.saveAs\(/)
    expect(script).not.toMatch(/objects\.push\(|document:doc[,}]|object:object/)
    expect(script).toContain('target.visible=false')
    expect(script).toContain('target.remove()')
  })
  it("returns a successful identity without touching layers or invoking translation",()=>{
    const doc={name:"sample.ai",fullName:{fsName:"E:/sample.ai"}}
    const result=runInNewContext(`(function(){${script}})()`,{app:{documents:[doc],activeDocument:doc},$:{global:{}},operation:"context",payload:{},encoded:(value:unknown)=>value})
    expect(result).toMatchObject({ok:true,app:"AI",path:"E:/sample.ai",document:"sample.ai"})
    expect(result.documentId).toBeGreaterThan(0)
  })
  it("fits actual composed lines in at most eight measurements without enlarging",()=>{
    const helper=script.slice(script.indexOf('  function complete('),script.indexOf('  function inside('))
    for(const threshold of [1,.96,.85,.75,.6]){
      let scale=1,writes=0,reads=0
      const frame={contents:"Pure\rwater",get lines(){reads++;return [{contents:scale<=threshold?"Purewater":"Pure"}]}}
      const fit=runInNewContext(`${helper};fit`,{require:(value:boolean,message:string)=>{if(!value)throw new Error(message)},applySegments:(_frame:unknown,_styles:unknown,_segments:unknown,next:number)=>{writes++;scale=next}})
      const result=fit(frame,[],[])
      expect(result.measurements).toBeLessThanOrEqual(8)
      expect(result.scale).toBeGreaterThanOrEqual(.75)
      expect(result.scale).toBeLessThanOrEqual(1)
      expect(result.complete).toBe(threshold>=.75)
      if(threshold===1){expect(writes).toBe(0);expect(result.measurements).toBe(1)}
      expect(reads).toBeGreaterThan(0)
    }
  })
  it("rejects a switched document before writing or focusing any layer",()=>{
    const doc={name:"other.ai",fullName:{fsName:"E:/other.ai"}}
    const result=runInNewContext(`(function(){${script}})()`,{app:{documents:[doc],activeDocument:doc},$:{global:{}},operation:"execute",payload:{documentId:999},encoded:(value:unknown)=>value})
    expect(result.ok).toBe(false)
    expect(result.message).toContain("文档已切换")
  })
})
