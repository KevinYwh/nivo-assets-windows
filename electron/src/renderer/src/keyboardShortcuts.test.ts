import { describe, expect, it } from "vitest"
import { isSelectAllShortcut } from "./keyboardShortcuts"

describe("asset library keyboard shortcuts", () => {
  it("recognizes Ctrl+A and Command+A", () => {
    expect(isSelectAllShortcut({ key: "a", ctrlKey: true, metaKey: false, altKey: false })).toBe(true)
    expect(isSelectAllShortcut({ key: "A", ctrlKey: false, metaKey: true, altKey: false })).toBe(true)
  })

  it("does not consume plain or Alt-modified A", () => {
    expect(isSelectAllShortcut({ key: "a", ctrlKey: false, metaKey: false, altKey: false })).toBe(false)
    expect(isSelectAllShortcut({ key: "a", ctrlKey: true, metaKey: false, altKey: true })).toBe(false)
  })
})
