import { describe, expect, it } from "vitest"
import { categoryDropEdgeForPointer, categoryMovePlacement } from "./categoryTree"

describe("category tree drag placement", () => {
  it("uses three vertical drop zones", () => {
    expect(categoryDropEdgeForPointer("目标", 10, 0, 100)).toBe("before")
    expect(categoryDropEdgeForPointer("目标", 50, 0, 100)).toBe("inside")
    expect(categoryDropEdgeForPointer("目标", 90, 0, 100)).toBe("after")
    expect(categoryDropEdgeForPointer("未分类", 10, 0, 100)).toBe("inside")
  })

  it("computes nesting, sibling ordering and moving back to root", () => {
    const categories = ["甲", "甲/A", "乙", "丙"]
    expect(categoryMovePlacement(categories, "丙", "甲", "inside")).toMatchObject({ targetParent: "甲", targetCategory: "甲/丙" })
    expect(categoryMovePlacement(categories, "丙", "乙", "before")).toMatchObject({ targetParent: "", targetCategory: "丙", before: "乙" })
    expect(categoryMovePlacement(categories, "甲/A", "未分类", "inside")).toMatchObject({ targetParent: "", targetCategory: "A" })
  })

  it("rejects moving a category into its descendant", () => {
    expect(() => categoryMovePlacement(["甲", "甲/A"], "甲", "甲/A", "inside")).toThrow("自身")
  })
})
