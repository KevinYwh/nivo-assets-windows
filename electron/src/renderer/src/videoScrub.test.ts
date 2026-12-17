import { describe, expect, it } from "vitest"
import { pointerScrubRatio, scrubTimeForRatio } from "./videoScrub"

describe("video scrub helpers", () => {
  it("maps and clamps a pointer position across the preview", () => {
    expect(pointerScrubRatio(100, 100, 200)).toBe(0)
    expect(pointerScrubRatio(200, 100, 200)).toBe(.5)
    expect(pointerScrubRatio(400, 100, 200)).toBe(1)
  })

  it("maps scrub ratios to a safe time inside the video", () => {
    expect(scrubTimeForRatio(0, 20)).toBe(0)
    expect(scrubTimeForRatio(.5, 20)).toBe(10)
    expect(scrubTimeForRatio(1, 20)).toBeCloseTo(19.96)
    expect(scrubTimeForRatio(.5, Number.NaN)).toBe(0)
  })
})
