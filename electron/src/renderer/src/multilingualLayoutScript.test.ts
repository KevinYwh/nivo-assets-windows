import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { runInNewContext } from "node:vm"
import { describe, expect, it } from "vitest"

const script = readFileSync(resolve("python/multilingual_ps.jsx"), "utf8")
const helpers = script.split("// Layout helpers begin:")[1].split("// Layout helpers end.")[0]
const {boundedFontFit,choosePointLines, overlaps, outsideRegion, retainedTextCollisions,boardLineWidth} = runInNewContext(`${helpers.slice(helpers.indexOf("\n"))};({boundedFontFit,choosePointLines,overlaps,outsideRegion,retainedTextCollisions,boardLineWidth})`)
const typographyHelpers = script.slice(script.indexOf("  function visualStyle("), script.indexOf("  function groupInfo("))
const kinds = {STRINGTYPE:1,UNITDOUBLE:2,DOUBLETYPE:3,INTEGERTYPE:4,BOOLEANTYPE:5,ENUMERATEDTYPE:6,OBJECTTYPE:7}
const {canonicalTypography, sameTransform,sameVisualStyle} = runInNewContext(`${typographyHelpers};({canonicalTypography,sameTransform,sameVisualStyle})`, {
  s2t: (key: string) => key === "underlineOff" ? 2652 : key === "strikethroughOff" ? 2649 : key,
  DescValueType: kinds,
})
function typography(styles: Array<{from?: number; values: Record<string,unknown>}>) {
  return {getList: () => ({count:styles.length,getObjectValue:(index:number) => ({getInteger:()=>styles[index].from || 0,getObjectValue:()=>{
    const values=styles[index].values
    return {
      hasKey:(key:string)=>key in values,
      getType:(key:string)=>["underline","strikethrough"].includes(key)?kinds.ENUMERATEDTYPE:typeof values[key]==="boolean"?kinds.BOOLEANTYPE:typeof values[key]==="string"?kinds.STRINGTYPE:kinds.DOUBLETYPE,
      getEnumerationValue:(key:string)=>values[key],getBoolean:(key:string)=>values[key],getString:(key:string)=>values[key],getDouble:(key:string)=>values[key],
    }
  }})})}
}

describe("preserved Photoshop composition helpers", () => {
  it("accepts native sub-millipoint serialization drift without accepting style loss",()=>{
    const style="fontPostScriptName:AnekLatinExpanded-Regular|size:23.2897|impliedFontSize:24.2187|color:RGB-255.0001"
    expect(sameVisualStyle(style,style.replace('24.2187','24.2188'))).toBe(true)
    expect(sameVisualStyle(style,style.replace('24.2187','24.2208'))).toBe(false)
    expect(sameVisualStyle(style,style.replace('Regular','Bold'))).toBe(false)
    expect(sameVisualStyle(style,style.replace('RGB-255.0001','RGB-255.0002'))).toBe(false)
    expect(sameVisualStyle(style,style.replace('23.2897','default'))).toBe(false)
  })
  it("fits paragraph fonts in at most eight measurements and never enlarges",()=>{
    for(const threshold of [0.75,0.8,0.91,1,0.5]){
      let calls=0
      const result=boundedFontFit((scale:number)=>{calls++;return {fits:scale<=threshold}},0.75)
      expect(calls).toBeLessThanOrEqual(8)
      expect(result.scale).toBeGreaterThanOrEqual(0.75)
      expect(result.scale).toBeLessThanOrEqual(1)
      if(threshold>=0.75){expect(result.measurement.fits).toBe(true);expect(threshold-result.scale).toBeLessThan(0.004)}
      else expect(result.measurement.fits).toBe(false)
      if(threshold===1)expect(calls).toBe(1)
    }
  })
  it("computes widths around the preserved center/left/right anchors",()=>{
    expect(boardLineWidth(500,"CENTER",[0,0,900,900])).toBe(797)
    expect(boardLineWidth(500,"LEFT",[0,0,900,900])).toBe(397)
    expect(boardLineWidth(500,"RIGHT",[0,0,900,900])).toBe(497)
  })
  it("wraps CJK at legal characters without inserting spaces or isolating punctuation",()=>{
    const source="纯净水，适合全家使用。"
    const wrapped=choosePointLines(source,5,1,(text:string)=>[...text].length,undefined,true)
    expect(wrapped).toContain("\r");expect(wrapped.replace(/\r/g,"")).toBe(source)
    expect(wrapped.split("\r").some((line:string)=>/^[，。]/.test(line))).toBe(false)
    const japanese="か\u3099きくけこ"
    expect(choosePointLines(japanese,2,1,(text:string)=>[...text].length,undefined,true).split("\r").some((line:string)=>line.startsWith("\u3099"))).toBe(false)
  })
  it("does not normalize spaces when no break is needed",()=>{
    expect(choosePointLines("Pure  water for all",100,1,(text:string)=>text.length,undefined,true)).toBe("Pure  water for all")
  })
  it("prefers balanced lines and never changes the translated words", () => {
    const text = "Pure water for every family member"
    const result = choosePointLines(text, 24, 2, (value: string) => value.length)
    expect(result.replace(/\r/g, " ")).toBe(text)
    const lengths = result.split("\r").map((line: string) => line.length)
    expect(Math.max(...lengths)).toBeLessThanOrEqual(24)
    expect(Math.min(...lengths)).toBeGreaterThan(8)
  })
  it("does not force breaks on short one-line labels or split unbreakable words", () => {
    expect(choosePointLines("Plug In & Use", 30, 1, (value: string) => value.length)).toBe("Plug In & Use")
    expect(choosePointLines("Leistungsstufeneinstellung", 8, 1, (value: string) => value.length)).toBe("Leistungsstufeneinstellung")
  })
  it("detects actual intersections but not touching rectangles", () => {
    expect(overlaps([0,0,100,20],[0,19,100,40])).toBe(false)
    expect(overlaps([0,0,100,20],[0,15,100,40])).toBe(true)
  })
  it("prefers a collision-free alternative over preserving the original line count", () => {
    const result = choosePointLines("Pure water for every family member", 40, 1, (value: string) => value.length, (value: string) => value.includes("\r") ? 0 : 1000)
    expect(result).toContain("\r")
    expect(result.replace(/\r/g, " ")).toBe("Pure water for every family member")
  })
  it("checks the actual four edges of a region with a small glyph-overhang tolerance", () => {
    const area={x:100,y:100,width:200,height:50}
    expect(outsideRegion([98,98,302,152],area,3)).toBe(false)
    for(const bounds of [[96,100,200,140],[100,96,200,140],[100,100,304,140],[100,100,200,154]]) expect(outsideRegion(bounds,area,3)).toBe(true)
    // Width and height alone fit, but the text is nowhere inside its region.
    expect(outsideRegion([400,100,500,140],area,3)).toBe(true)
  })
  it("reports collisions with retained unbound target text, but not mapped text or existing overlaps", () => {
    const rendered=[{id:100,sourceId:1,original:[0,0,100,20],bounds:[0,0,100,60]}]
    expect(retainedTextCollisions(rendered,[{id:100,rect:[0,0,100,20]},{id:200,rect:[0,40,100,70]}],true)).toEqual([{layerId:100,otherId:200}])
    expect(retainedTextCollisions(rendered,[{id:1,rect:[0,0,100,20]}],false)).toEqual([])
    expect(retainedTextCollisions(rendered,[{id:200,rect:[0,10,100,70]}],true)).toEqual([])
  })
  it("canonicalizes missing versus explicit neutral typography without hiding a real style change", () => {
    const base={fontPostScriptName:"ArialMT",size:24}
    const neutral={tracking:0,horizontalScale:100,verticalScale:100,baselineShift:0,syntheticBold:false,syntheticItalic:false,underline:2652,strikethrough:2649}
    const before=canonicalTypography(typography([{values:base}]),"Title")
    const after=canonicalTypography(typography([{values:{...base,...neutral}},{from:5,values:{...base,size:12}}]),"Title")
    expect(after).toBe(before)
    expect(canonicalTypography(typography([{values:{...base,...neutral,tracking:40}}]),"Title")).not.toBe(before)
    expect(canonicalTypography(typography([{values:base},{from:2,values:{...base,size:12}}]),"Title")).not.toBe(before)
  })
  it("treats missing transform as identity, but rejects scaling and translation changes", () => {
    expect(sameTransform(null,[1,0,0,1,0,0])).toBe(true)
    expect(sameTransform([null,null,null,null,null,null],[1,0,0,1,0,0])).toBe(true)
    expect(sameTransform([1,0,0,1,0,0],[1.0000001,0,0,1,0,0])).toBe(true)
    expect(sameTransform(null,[2,0,0,1,0,0])).toBe(false)
    expect(sameTransform([1,0,0,1,0,0],[1,0,0,1,0.1,0])).toBe(false)
  })
})
