import { describe, expect, it } from "vitest"
import { moveByStep, reorderByDrop } from "./namingRuleOrder"

const rules = ["a", "b", "c", "d"].map((id) => ({ id }))

describe("naming rule order", () => {
  it("drops a rule before or after the target", () => {
    expect(reorderByDrop(rules, "d", "b", "before").map((item) => item.id)).toEqual(["a", "d", "b", "c"])
    expect(reorderByDrop(rules, "a", "c", "after").map((item) => item.id)).toEqual(["b", "c", "a", "d"])
  })

  it("moves a focused handle by one position", () => {
    expect(moveByStep(rules, "b", -1).map((item) => item.id)).toEqual(["b", "a", "c", "d"])
    expect(moveByStep(rules, "c", 1).map((item) => item.id)).toEqual(["a", "b", "d", "c"])
  })

  it("keeps the original order for invalid moves", () => {
    expect(moveByStep(rules, "a", -1)).toBe(rules)
    expect(reorderByDrop(rules, "a", "a", "before")).toBe(rules)
  })
})
