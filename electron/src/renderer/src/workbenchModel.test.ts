import { describe, expect, it } from "vitest"
import { applySwitch, contextKey, dimensionForScope, nextMode } from "./workbenchModel"
const dimension = {current: "EN", counts: {EN: 2, DE: 1}, visibleCounts: {EN: 2, DE: 0}, targetsByToken: {EN: [{id: 1, scopeKey: "a", visible: true}, {id: 2, scopeKey: "b", visible: true}], DE: [{id: 3, scopeKey: "a", visible: false}]}}
describe("version workbench model", () => {
  it("separates same-named documents and Adobe applications", () => {
    expect(contextKey("PS", {documentId: 1, path: ""})).not.toBe(contextKey("PS", {documentId: 2, path: ""}))
    expect(contextKey("PS", {documentId: 1, path: "a"})).not.toBe(contextKey("AI", {documentId: 1, path: "a"}))
  })
  it("keeps unselected scopes visible and reports mixed state", () => {
    const updated = applySwitch(dimension, "DE", [1,3])
    expect(updated.targetsByToken.EN[1].visible).toBe(true)
    expect(updated.current).toBe("")
    expect(dimensionForScope(updated, ["a"]).current).toBe("DE")
    expect(dimensionForScope(updated, ["b"]).current).toBe("EN")
    expect(dimensionForScope(updated, []).counts).toEqual({EN: 0, DE: 0})
  })
  it("supports keyboard tab wrapping", () => {
    expect(nextMode("preview", -1)).toBe("export")
    expect(nextMode("export", 1)).toBe("preview")
  })
})
