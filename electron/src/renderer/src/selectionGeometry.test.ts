import { describe, expect, it } from "vitest"
import { rectsIntersect } from "./selectionGeometry"

describe("selection rectangle geometry", () => {
  it("selects overlapping and edge-touching cards", () => {
    const marquee = { left: 20, top: 20, right: 100, bottom: 100 }
    expect(rectsIntersect(marquee, { left: 40, top: 40, right: 80, bottom: 80 })).toBe(true)
    expect(rectsIntersect(marquee, { left: 100, top: 60, right: 140, bottom: 90 })).toBe(true)
  })

  it("does not select cards outside the marquee", () => {
    expect(rectsIntersect(
      { left: 20, top: 20, right: 100, bottom: 100 },
      { left: 101, top: 40, right: 160, bottom: 80 }
    )).toBe(false)
  })
})
