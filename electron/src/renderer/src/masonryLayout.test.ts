import { describe, expect, it } from "vitest"
import { fixedMasonryLayout, normalizeThumbnailSize } from "./masonryLayout"

describe("fixed masonry thumbnail layout", () => {
  it("does not enlarge cards when a column no longer fits", () => {
    expect(fixedMasonryLayout(860, 162)).toEqual({ columnCount: 5, columnWidth: 162 })
    expect(fixedMasonryLayout(860, 163)).toEqual({ columnCount: 4, columnWidth: 163 })
  })

  it("keeps one responsive column when the viewport is narrower than a card", () => {
    expect(fixedMasonryLayout(120, 220)).toEqual({ columnCount: 1, columnWidth: 120 })
  })

  it("normalizes persisted slider values", () => {
    expect(normalizeThumbnailSize(80)).toBe(96)
    expect(normalizeThumbnailSize(171.6)).toBe(172)
    expect(normalizeThumbnailSize(300)).toBe(220)
  })
})
