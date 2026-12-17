import { describe, expect, it } from "vitest"
import { hasDragLeftRenderer } from "./nativeDrag"

describe("hasDragLeftRenderer", () => {
  it("ignores dragleave events that move between renderer children", () => {
    expect(hasDragLeftRenderer({
      clientX: 420,
      clientY: 260,
      viewportWidth: 1200,
      viewportHeight: 800,
      relatedTargetInside: true,
      hitTargetInside: true
    })).toBe(false)
  })

  it("ignores null-relatedTarget events while the pointer remains inside", () => {
    expect(hasDragLeftRenderer({
      clientX: 420,
      clientY: 260,
      viewportWidth: 1200,
      viewportHeight: 800,
      relatedTargetInside: false,
      hitTargetInside: true
    })).toBe(false)
  })

  it("detects an exit when Chromium clamps the pointer to a viewport edge", () => {
    expect(hasDragLeftRenderer({
      clientX: 1199,
      clientY: 260,
      viewportWidth: 1200,
      viewportHeight: 800,
      relatedTargetInside: false,
      hitTargetInside: true
    })).toBe(true)
  })

  it("detects an exit when there is no renderer hit target", () => {
    expect(hasDragLeftRenderer({
      clientX: 420,
      clientY: 260,
      viewportWidth: 1200,
      viewportHeight: 800,
      relatedTargetInside: false,
      hitTargetInside: false
    })).toBe(true)
  })
})
