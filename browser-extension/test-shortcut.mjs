import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import vm from "node:vm"
import { webcrypto } from "node:crypto"

const source = await readFile(new URL("./content-script.js", import.meta.url), "utf8")
let contextListener
let pointerListener
let storageListener
let sent
let listenerCount = 0
let runtimeListener

class MockImage {
  constructor(src) {
    this.currentSrc = src
    this.src = src
  }
}

class MockElement {
  constructor() {
    this.children = []
    this.nodes = new Map()
    this.style = { setProperty: () => undefined }
    this.isConnected = true
    this.hidden = false
    this.textContent = ""
  }
  set innerHTML(value) {
    this._innerHTML = value
    if (value.includes("class=\"icon\"")) {
      for (const selector of [".icon", ".message", ".detail", ".progress", ".close"]) this.nodes.set(selector, new MockElement())
      this.nodes.get(".progress").nodes.set("i", new MockElement())
    }
  }
  get innerHTML() { return this._innerHTML }
  attachShadow() {
    const shadow = new MockElement()
    const stack = new MockElement()
    shadow.nodes.set("#stack", stack)
    this.shadow = shadow
    return shadow
  }
  querySelector(selector) { return this.nodes.get(selector) }
  appendChild(element) { this.children.push(element); return element }
  remove() { this.removed = true }
  addEventListener(_name, callback) { this.listener = callback }
}

const documentRoot = new MockElement()
const createdElements = []
let successTimer

const context = vm.createContext({
  console,
  crypto: webcrypto,
  setTimeout: (callback) => { successTimer = callback; return 1 },
  clearTimeout: () => { successTimer = undefined },
  location: { href: "https://example.com/page" },
  HTMLImageElement: MockImage,
  window: {
    addEventListener: (_name, callback) => { pointerListener = callback; listenerCount += 1 }
  },
  document: {
    title: "Example",
    documentElement: documentRoot,
    createElement: () => { const element = new MockElement(); createdElements.push(element); return element },
    addEventListener: (_name, callback) => { contextListener = callback; listenerCount += 1 }
  },
  chrome: {
    storage: {
      local: { get: async () => ({ shortcut: { enabled: true, ctrl: true, alt: false, shift: false } }) },
      onChanged: { addListener: (callback) => { storageListener = callback } }
    },
    runtime: {
      sendMessage: async (message) => { sent = message },
      onMessage: { addListener: (callback) => { runtimeListener = callback } }
    }
  }
})

vm.runInContext(await readFile(new URL("./shortcut.js", import.meta.url), "utf8"), context)
vm.runInContext(source, context)
assert.equal(listenerCount,0,"maintenance must not intercept page input")
context.NivoCapture = {maintenance:false}
vm.runInContext(source, context)
await Promise.resolve()
vm.runInContext(source, context)
assert.equal(listenerCount, 2, "re-injection must not register duplicate listeners")

let prevented = false
pointerListener({
  button: 2,
  ctrlKey: false,
  altKey: true,
  shiftKey: false,
  composedPath: () => [new MockImage("https://cdn.example.com/image.png")],
  preventDefault: () => { prevented = true },
  stopImmediatePropagation: () => undefined
})
await Promise.resolve()
assert.equal(prevented, true)
assert.equal(sent?.type, "nivo-collect-image")
assert.equal(typeof sent?.operationId, "string")
const feedbackHost = documentRoot.children[0]
const feedbackStack = feedbackHost.shadow.querySelector("#stack")
assert.equal(feedbackStack.children.length, 1, "shortcut must immediately create a reading card")
const operationId = sent.operationId
contextListener({altKey:true,ctrlKey:false,shiftKey:false,composedPath:()=>[new MockImage("https://cdn.example.com/image.png")],preventDefault:()=>undefined,stopImmediatePropagation:()=>undefined})
assert.equal(sent.operationId, operationId, "pointerdown and contextmenu must not double collect")
runtimeListener({ type: "nivo-collection-status", operationId, state: "success", message: "已收藏", detail: "image.png · 未分类" }, {}, () => undefined)
assert.equal(feedbackStack.children.length, 1, "same operation must update instead of duplicating the card")
assert.equal(feedbackStack.children[0].querySelector(".message").textContent, "已收藏")
assert.equal(typeof successTimer, "function", "success card must schedule automatic removal")
successTimer()
assert.equal(feedbackStack.children[0].removed, true)
let pingResponse
runtimeListener({ type: "nivo-shortcut-ping" }, {}, (value) => { pingResponse = value })
assert.equal(pingResponse?.ready, true)

sent = undefined
storageListener({ shortcut: { newValue: { enabled: true, ctrl: false, alt: true, shift: false } } }, "local")
pointerListener({
  button: 2,
  ctrlKey: true,
  altKey: false,
  shiftKey: false,
  composedPath: () => [new MockImage("https://cdn.example.com/image.png")],
  preventDefault: () => undefined,
  stopImmediatePropagation: () => undefined
})
assert.equal(sent, undefined, "old modifier combination must stop matching")

storageListener({ shortcut: { newValue: { enabled: false, ctrl: false, alt: false, shift: false } } }, "local")
pointerListener({
  button: 2,
  ctrlKey: false,
  altKey: true,
  shiftKey: false,
  composedPath: () => [new MockImage("https://cdn.example.com/image.png")],
  preventDefault: () => undefined,
  stopImmediatePropagation: () => undefined
})
assert.equal(sent?.type, "nivo-collect-image", "legacy disabled config must migrate to Alt + right click")

sent = undefined
let ordinaryMenuPrevented = false
contextListener({altKey:false,ctrlKey:false,shiftKey:false,composedPath:()=>[new MockImage("https://cdn.example.com/image.png")],preventDefault:()=>{ordinaryMenuPrevented=true},stopImmediatePropagation:()=>undefined})
assert.equal(ordinaryMenuPrevented,false)
assert.equal(sent,undefined)
storageListener({shortcut:{newValue:{version:2,ctrl:true,alt:false,shift:false}}},"local")
pointerListener({button:2,ctrlKey:true,altKey:false,shiftKey:false,composedPath:()=>[new MockImage("https://cdn.example.com/image.png")],preventDefault:()=>undefined,stopImmediatePropagation:()=>undefined})
assert.equal(sent?.type,"nivo-collect-image","a newly saved Ctrl customization is preserved")

sent = undefined
context.document.elementsFromPoint = () => [new MockElement(),new MockImage("https://cdn.example.com/covered.png")]
pointerListener({button:2,ctrlKey:true,altKey:false,shiftKey:false,clientX:10,clientY:20,composedPath:()=>[new MockElement()],preventDefault:()=>undefined,stopImmediatePropagation:()=>undefined})
assert.equal(sent?.srcUrl,"https://cdn.example.com/covered.png","transparent overlays must not hide the image from the shortcut")

console.log("shortcut content script tests passed")
