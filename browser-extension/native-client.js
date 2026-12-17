(function (scope) {
  const HOST = "com.nivo.assets"

  class NativeClient {
    constructor() {
      this.port = chrome.runtime.connectNative(HOST)
      this.pending = new Map()
      this.closed = false
      this.port.onMessage.addListener((response) => {
        const pending = this.pending.get(response?.id)
        if (!pending) return
        this.pending.delete(response.id)
        clearTimeout(pending.timer)
        response.ok ? pending.resolve(response.result) : pending.reject(new Error(response.error?.message || "Nivo Assets 返回了未知错误。"))
      })
      this.port.onDisconnect.addListener(() => {
        this.closed = true
        const message = chrome.runtime.lastError?.message || "无法连接 Nivo Assets Native Host，请重新安装或修复浏览器集成。"
        for (const pending of this.pending.values()) { clearTimeout(pending.timer); pending.reject(new Error(message)) }
        this.pending.clear()
      })
    }

    request(method, params = {}) {
      if (this.closed) return Promise.reject(new Error("Native Host 连接已关闭。"))
      const id = crypto.randomUUID()
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => { this.pending.delete(id); reject(new Error("等待 Nivo Assets 响应超时，请重试。")) }, 20000)
        this.pending.set(id, { resolve, reject, timer })
        try { this.port.postMessage({ id, method, params }) }
        catch (error) { clearTimeout(timer); this.pending.delete(id); reject(error) }
      })
    }

    disconnect() {
      for (const pending of this.pending.values()) { clearTimeout(pending.timer); pending.reject(new Error("桌面桥接已关闭。")) }
      this.pending.clear()
      if (!this.closed) this.port.disconnect()
      this.closed = true
    }
  }

  scope.NivoNative = { HOST, NativeClient }
})(globalThis)
