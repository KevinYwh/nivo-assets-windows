import { readFileSync } from "node:fs"
import { runInNewContext } from "node:vm"
import { describe, expect, it } from "vitest"

const source=readFileSync(new URL("../../../python/naming_selection.jsx",import.meta.url),"utf8")
const recognize=runInNewContext(source+"\nnamingAiSelectedBoards") as (doc:unknown)=>{targets?:number[];error?:string}
const boards=[{name:"长条",artboardRect:[0,0,300,-40]},{name:"短条",artboardRect:[0,-65,100,-105]},{name:"详情",artboardRect:[0,-125,180,-245]}]
const item=(bounds:number[])=>({typename:"PathItem",visibleBounds:bounds})

describe("Illustrator naming selection",()=>{
  it("uses a group mask or ancestor mask rather than the underlying raster bounds",()=>{
    const child={typename:"RasterItem",visibleBounds:[-10,20,310,-240],parent:undefined as unknown}
    const mask={typename:"CompoundPathItem",pathItems:[{clipping:true}],geometricBounds:[0,-65,100,-105],parent:undefined as unknown}
    const group={typename:"GroupItem",clipped:true,visibleBounds:child.visibleBounds,pageItems:[child,mask]}
    mask.parent=group;child.parent=group
    expect(recognize({artboards:boards,selection:[group]}).targets).toEqual([1])
    expect(recognize({artboards:boards,selection:[child,item([10,-5,20,-20]),item([15,-5,30,-20])]}).targets).toEqual([0,1])
  })
  it("handles a raster clip with only one intersecting artboard",()=>{
    const rasterGroup={typename:"GroupItem",clipped:true,visibleBounds:[-5,-45,102,-120],pageItems:[]}
    expect(recognize({artboards:boards,selection:[rasterGroup]}).targets).toEqual([1])
  })
  it("lists candidate names and does not return partial targets on ambiguity",()=>{
    const ambiguous={typename:"GroupItem",clipped:true,visibleBounds:[0,10,310,-115],pageItems:[]}
    const result=recognize({artboards:boards,selection:[ambiguous,item([5,-130,15,-140])]})
    expect(result.error).toContain("长条")
    expect(result.error).toContain("短条")
    expect(result.targets).toBeUndefined()
  })
  it("supports thin strokes and does not guess the active board when nothing intersects",()=>{
    expect(recognize({artboards:boards,selection:[item([2,-20,5,-20])]}).targets).toEqual([0])
    expect(recognize({artboards:boards,selection:[item([330,-20,350,-30])]}).error).toBe("NO_ARTBOARD_FROM_SELECTION")
    expect(recognize({artboards:boards,selection:[]}).error).toBe("NO_SEL_AI_OBJECT")
  })
})
