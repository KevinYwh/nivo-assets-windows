import { describe, expect, it } from "vitest"
import type { MultilingualGroup, MultilingualText } from "../../shared/multilingual"
import { suggestPreservedRegion } from "./multilingualLayout"

const title: MultilingualText = {id: 1, name: "Title", text: "Pure water", indexPath: [0], rect: [400, 100, 600, 140], font: "ArialMT", size: 24, alignment: "Justification.CENTER", position: [500, 130], mixed: false, missingFont: false, locked: false}
const group: MultilingualGroup = {id: 10, name: "EN", language: "EN", parentId: 100, boardId: 100, signature: "original", visible: true, texts: [title], graphics: [], issues: []}

describe("preserved Photoshop text safety regions", () => {
  it("preserves paragraph frame values without mutating the source", () => {
    const text = {...title, frame: {x: 320, y: 100, width: 360, height: 120}}
    const region = suggestPreservedRegion(text, group, [0, 0, 1000, 800])
    expect(region).toEqual(text.frame)
    expect(region).not.toBe(text.frame)
    expect(text.position).toEqual([500, 130])
  })
  it("bounds centered text symmetrically around its actual anchor, not glyph center or a board percentage", () => {
    const text = {...title, rect: [430, 100, 610, 140]}
    const region = suggestPreservedRegion(text, group, [0, 0, 1000, 800])
    expect(region).toEqual({x: 0, y: 100, width: 1000, height: 700})
    expect(region.x + region.width / 2).toBe(text.position[0])
    expect(text.position).toEqual([500, 130])
  })
  it("uses nearby text to prevent a suggested title area from swallowing the subtitle", () => {
    const subtitle = {...title, id: 2, rect: [380, 167, 620, 200], position: [500, 190]}
    const region = suggestPreservedRegion(title, {...group, texts: [title, subtitle]}, [0, 0, 1000, 800])
    expect(region.y + region.height).toBe(159)
    expect(region.y + region.height).toBeLessThan(subtitle.rect[1])
    expect(region.height).toBeGreaterThan(title.rect[3] - title.rect[1])
  })
  it("keeps a centered lane clear of a non-overlapping side icon", () => {
    const region = suggestPreservedRegion(title, {...group, graphics: [{id: 20, rect: [750, 90, 800, 160]}]}, [0, 0, 1000, 800])
    expect(region.x + region.width).toBe(742)
    expect(region.x + region.width / 2).toBe(500)
  })
  it("also respects public product/parameter geometry outside the language group", () => {
    const region = suggestPreservedRegion(title, {...group, scene: [{id: 21, rect: [700, 80, 1000, 600]}]}, [0,0,1000,800])
    expect(region.x + region.width).toBe(692)
    expect(region.x + region.width / 2).toBe(500)
  })
  it("ignores existing overlap and containing backgrounds rather than collapsing available width", () => {
    const region = suggestPreservedRegion(title, {...group, graphics: [{id: 20, rect: [0, 0, 1000, 800]}, {id: 21, rect: [550, 120, 650, 170]}]}, [0, 0, 1000, 800])
    expect(region).toEqual({x: 0, y: 100, width: 1000, height: 700})
  })
  it("uses the left or right anchor while respecting side obstacles and negative board coordinates", () => {
    const left = {...title, alignment: "Justification.LEFT", rect: [-400, -100, -200, -60], position: [-400, -70]}
    const region = suggestPreservedRegion(left, {...group, texts: [left]}, [-500, -200, 500, 600])
    expect(region.x).toBe(-400)
    expect(region.width).toBe(900)
    const right = {...title, alignment: "Justification.RIGHT", position: [600, 130]}
    expect(suggestPreservedRegion(right, {...group, texts: [right]}, [0, 0, 1000, 800])).toMatchObject({x: 0, width: 600})
  })
  it("returns finite conservative bounds for malformed or already out-of-board source geometry", () => {
    const text = {...title, position: [2000, 130]}
    const region = suggestPreservedRegion(text, {...group, texts: [text]}, [0, 0, 1000, 800])
    expect(region).toEqual({x: 400, y: 100, width: 200, height: 700})
    expect(Object.values(suggestPreservedRegion({...title, rect: [NaN, 0, 0, 0]}, group, [0, 0, 1000, 800])).every(Number.isFinite)).toBe(true)
    expect(Object.values(suggestPreservedRegion({...title, rect: [], position: [Infinity, NaN]}, group, [])).every(Number.isFinite)).toBe(true)
  })
})
