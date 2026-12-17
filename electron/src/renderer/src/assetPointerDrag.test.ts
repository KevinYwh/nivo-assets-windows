import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { beginAssetPointerDrag } from "./assetPointerDrag"

describe("asset pointer drag lifecycle", () => {
  let doc: EventTarget & Record<string, any>
  let win: EventTarget & Record<string, any>
  let remove: ReturnType<typeof vi.fn>
  const mouse = (target: EventTarget, type: string, fields = {}) => {
    const event = new Event(type, { cancelable: true })
    Object.assign(event, { clientX: 150, clientY: 100, button: 0, buttons: 1, ...fields })
    target.dispatchEvent(event)
  }
  beforeEach(() => {
    vi.useFakeTimers()
    remove = vi.fn()
    doc = Object.assign(new EventTarget(), {
      body: { appendChild: vi.fn() }, documentElement: new EventTarget(),
      createElement: () => ({ style: {}, remove }),
      elementFromPoint: () => ({ closest: () => ({ dataset: { categoryDrop: "视频" } }) })
    })
    win = Object.assign(new EventTarget(), { innerWidth: 1200, innerHeight: 800 })
    vi.stubGlobal("document", doc)
    vi.stubGlobal("window", win)
  })
  afterEach(() => {
    vi.runAllTimers()
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })
  const options = () => ({ x: 100, y: 100, count: 2, onTarget: vi.fn(), onDrop: vi.fn(), onExternal: vi.fn(), onEnd: vi.fn() })

  it("removes the preview and ends internal state before starting exactly one native drag", () => {
    const callbacks = options()
    callbacks.onExternal.mockImplementation(() => {
      expect(remove).toHaveBeenCalledOnce()
      expect(callbacks.onEnd).toHaveBeenCalledOnce()
    })
    beginAssetPointerDrag(callbacks)
    mouse(doc, "mousemove", { clientX: 1199 })
    mouse(doc.documentElement, "mouseleave")
    mouse(doc, "mouseup")
    expect(callbacks.onExternal).toHaveBeenCalledOnce()
    expect(callbacks.onDrop).not.toHaveBeenCalled()
  })

  it("moves to an internal category on release without starting an external drag", () => {
    const callbacks = options()
    beginAssetPointerDrag(callbacks)
    mouse(doc, "mouseup")
    expect(callbacks.onDrop).toHaveBeenCalledWith("视频")
    expect(callbacks.onExternal).not.toHaveBeenCalled()
    expect(remove).toHaveBeenCalledOnce()
  })

  it.each(["blur", "Escape", "released"])("cleans up cancellation: %s", (reason) => {
    const callbacks = options()
    const cleanup = beginAssetPointerDrag(callbacks)
    if (reason === "blur") win.dispatchEvent(new Event("blur"))
    else if (reason === "Escape") doc.dispatchEvent(Object.assign(new Event("keydown"), { key: "Escape" }))
    else mouse(doc, "mousemove", { buttons: 0 })
    cleanup()
    mouse(doc.documentElement, "mouseleave")
    expect(remove).toHaveBeenCalledOnce()
    expect(callbacks.onExternal).not.toHaveBeenCalled()
    expect(callbacks.onDrop).not.toHaveBeenCalled()
  })
})
