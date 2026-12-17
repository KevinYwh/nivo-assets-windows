import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import { webcrypto } from "node:crypto"
import vm from "node:vm"

const source = await readFile(new URL("./background.js", import.meta.url), "utf8")
const statuses = []
const requests = []
const fetches = []
let runtimeListener
let contextMenuListener

class MockNativeClient {
  async request(method,params) {
    requests.push({method,params})
    if (method === "begin") return { uploadId: "upload-1", chunkBytes: 4 }
    if (method === "commit") return { asset: { name: "image.png", category: "灵感" } }
    return {}
  }
  disconnect() {}
}

const context = vm.createContext({
  console,
  crypto: webcrypto,
  AbortSignal,
  URL,
  Uint8Array,
  btoa,
  setTimeout: () => 1,
  importScripts: () => undefined,
  NivoNative: { NativeClient: MockNativeClient },
  fetch: async (url,options) => {
    fetches.push({url,options})
    return new Response(new Uint8Array([137,80,78,71,13,10,26,10,1,2]),{headers:{"content-type":"image/png"}})
  },
  chrome: {
    storage: {
      local: {
        get: async () => ({ category: "灵感", shortcut: { ctrl: true } }),
        set: async () => undefined
      }
    },
    contextMenus: {
      removeAll: (callback) => callback(),
      create: () => undefined,
      onClicked: { addListener: (callback) => { contextMenuListener = callback } }
    },
    runtime: {
      onInstalled: { addListener: () => undefined },
      onStartup: { addListener: () => undefined },
      onMessage: { addListener: (callback) => { runtimeListener = callback } }
    },
    tabs: {
      sendMessage: async (_tabId, message, options) => { statuses.push({ ...message, frameId: options?.frameId }) }
    }
  }
})

vm.runInContext(await readFile(new URL("./shortcut.js", import.meta.url), "utf8"), context)
vm.runInContext(source, context)
assert.equal(typeof runtimeListener, "function")
assert.equal(typeof contextMenuListener, "function")

const disabled = await new Promise((resolve) => {
  runtimeListener({type:"nivo-collect-image",srcUrl:"https://example.com/image.png"},{tab:{id:7},frameId:2},resolve)
})
assert.equal(disabled.ok,false)
assert.match(disabled.error,/维护中/)
assert.equal(fetches.length,0,"maintenance must not fetch an image")
assert.equal(requests.length,0,"maintenance must not open an upload")
context.NivoCapture = {maintenance:false}

const captured = await new Promise((resolve) => {
  runtimeListener({ type: "nivo-collect-image", operationId: "op-capture", srcUrl: "https://example.com/image.png", pageUrl: "https://example.com" }, { tab: { id: 7, title: "Example" }, frameId: 2 }, resolve)
})
assert.equal(captured.ok, true)
assert.equal(statuses.at(-1).state,"success")
assert.equal(statuses.at(-1).frameId,2)
assert.deepEqual(requests.map(row=>row.method),["begin","chunk","chunk","chunk","commit"])
assert.equal(requests[0].params.category,"灵感")
assert.equal(requests[0].params.pageUrl,"https://example.com")
assert.equal(fetches[0].options.credentials,"omit")
const unsupported = await new Promise((resolve) => {
  runtimeListener({type:"nivo-collect-image",srcUrl:"file:///a.png"},{tab:{id:7},frameId:2},resolve)
})
assert.equal(unsupported.ok,false)
assert.equal(statuses.at(-1).state,"error")
assert.equal(fetches.length,1)

console.log("background collection feedback tests passed")
