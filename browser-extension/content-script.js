if (!NivoCapture.maintenance && !globalThis.__nivoAssetsShortcutInstalled) {
  globalThis.__nivoAssetsShortcutInstalled = true
  let shortcut = { enabled: true, ...NivoShortcut.normalize() }
  const collectionCards = new Map()
  const collectionTimers = new Map()
  let collectionContainer = null

  function ensureCollectionContainer() {
    if (collectionContainer?.isConnected) return collectionContainer
    const host = document.createElement("div")
    host.id = "nivo-assets-collection-feedback"
    host.style.setProperty("all", "initial", "important")
    host.style.setProperty("position", "fixed", "important")
    host.style.setProperty("inset", "0", "important")
    host.style.setProperty("z-index", "2147483647", "important")
    host.style.setProperty("pointer-events", "none", "important")
    const shadow = host.attachShadow({ mode: "closed" })
    shadow.innerHTML = `<style>
      :host { all: initial; }
      #stack { position: fixed; top: 18px; right: 18px; width: min(360px, calc(100vw - 36px)); display: flex; flex-direction: column; gap: 10px; font-family: "Segoe UI", "Microsoft YaHei", sans-serif; pointer-events: none; }
      .card { box-sizing: border-box; display: grid; grid-template-columns: 30px minmax(0, 1fr) 24px; gap: 10px; align-items: start; padding: 13px 12px; color: #202725; background: rgba(255,253,248,.98); border: 1px solid #d9d6cc; border-radius: 10px; box-shadow: 0 10px 30px rgba(23,29,32,.2); pointer-events: auto; animation: enter .16s ease-out; }
      .icon { width: 30px; height: 30px; display: grid; place-items: center; border-radius: 8px; color: #896117; background: #f5e6bf; font-size: 17px; font-weight: 800; }
      .reading .icon, .uploading .icon { font-size: 0; }
      .reading .icon::after, .uploading .icon::after { content: ""; width: 14px; height: 14px; border: 2px solid #c79a43; border-top-color: transparent; border-radius: 50%; animation: spin .8s linear infinite; }
      .success { border-color: #b9d3c7; } .success .icon { color: #376c57; background: #dcece4; }
      .error { border-color: #e1b8bd; } .error .icon { color: #a74450; background: #f5dfe2; }
      .copy { min-width: 0; } .message { display: block; margin: 1px 0 3px; font-size: 13px; line-height: 1.35; font-weight: 700; overflow-wrap: anywhere; }
      .detail { display: block; color: #69716e; font-size: 12px; line-height: 1.4; overflow-wrap: anywhere; }
      .progress { height: 3px; margin-top: 8px; overflow: hidden; border-radius: 4px; background: #e9e5dc; } .progress > i { display: block; height: 100%; background: #c28a27; transition: width .16s ease; }
      .close { width: 24px; height: 24px; padding: 0; color: #69716e; background: transparent; border: 0; border-radius: 5px; font: 18px/1 sans-serif; cursor: pointer; } .close:hover { color: #202725; background: #ece9e1; }
      @media (prefers-color-scheme: dark) { .card { color: #eef2ee; background: rgba(28,34,36,.98); border-color: #4a5351; } .detail { color: #aeb8b4; } .close { color: #aeb8b4; } .close:hover { color: #fff; background: #39413f; } .progress { background: #46504d; } }
      @keyframes spin { to { transform: rotate(360deg); } } @keyframes enter { from { opacity: 0; transform: translateY(-6px); } }
    </style><div id="stack" role="status" aria-live="polite"></div>`
    document.documentElement.appendChild(host)
    collectionContainer = shadow.querySelector("#stack")
    return collectionContainer
  }

  function removeCollectionCard(operationId) {
    const timer = collectionTimers.get(operationId)
    if (timer) clearTimeout(timer)
    collectionTimers.delete(operationId)
    collectionCards.get(operationId)?.element.remove()
    collectionCards.delete(operationId)
  }

  function pruneCollectionCards() {
    while (collectionCards.size > 3) {
      const entries = [...collectionCards.entries()]
      const removable = entries.find(([, card]) => card.state === "success" || card.state === "error") || entries[0]
      removeCollectionCard(removable[0])
    }
  }

  function showCollectionStatus(status) {
    if (!status?.operationId || !["reading", "uploading", "success", "error"].includes(status.state)) return
    const container = ensureCollectionContainer()
    let card = collectionCards.get(status.operationId)
    if (!card) {
      const element = document.createElement("div")
      element.innerHTML = `<span class="icon"></span><span class="copy"><strong class="message"></strong><span class="detail"></span><span class="progress"><i></i></span></span><button class="close" type="button" aria-label="关闭">×</button>`
      element.querySelector(".close").addEventListener("click", () => removeCollectionCard(status.operationId))
      container.appendChild(element)
      card = { element, state: status.state }
      collectionCards.set(status.operationId, card)
    }
    const oldTimer = collectionTimers.get(status.operationId)
    if (oldTimer) clearTimeout(oldTimer)
    collectionTimers.delete(status.operationId)
    card.state = status.state
    card.element.className = `card ${status.state}`
    card.element.querySelector(".icon").textContent = status.state === "success" ? "✓" : status.state === "error" ? "!" : ""
    card.element.querySelector(".message").textContent = status.message || "Nivo Assets"
    const detail = card.element.querySelector(".detail")
    detail.textContent = status.detail || ""
    detail.hidden = !status.detail
    const progress = card.element.querySelector(".progress")
    const progressValue = Math.max(0, Math.min(100, Number(status.progress) || 0))
    progress.hidden = status.state !== "uploading"
    progress.querySelector("i").style.width = `${progressValue}%`
    card.element.querySelector(".close").hidden = status.state !== "error"
    if (status.state === "success") collectionTimers.set(status.operationId, setTimeout(() => removeCollectionCard(status.operationId), 3000))
    pruneCollectionCards()
  }

  function updateShortcut(value) {
    shortcut = { enabled: true, ...NivoShortcut.normalize(value) }
  }

  void chrome.storage.local.get("shortcut").then(({ shortcut: saved }) => updateShortcut(saved))
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes.shortcut) updateShortcut(changes.shortcut.newValue)
  })
  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type === "nivo-collection-status") {
      showCollectionStatus(message)
      sendResponse({ shown: true })
      return false
    }
    if (message?.type !== "nivo-shortcut-ping") return false
    sendResponse({ ready: true, shortcut })
    return false
  })

  function imageFromEvent(event) {
    for (const node of event.composedPath()) {
      if (node instanceof HTMLImageElement) return node
    }
    // Some galleries put a transparent action layer over the actual image.
    // Use the rendered hit stack, not arbitrary images elsewhere on the page.
    if (!Number.isFinite(event.clientX) || !Number.isFinite(event.clientY)) return null
    return document.elementsFromPoint?.(event.clientX, event.clientY).find((node) => node instanceof HTMLImageElement) || null
  }

  let lastShortcutAt = 0

  function matchesShortcut(event) {
    if (!shortcut.enabled) return
    return event.ctrlKey === shortcut.ctrl && event.altKey === shortcut.alt && event.shiftKey === shortcut.shift
  }

  function collectFromEvent(event) {
    if (!matchesShortcut(event)) return false
    const image = imageFromEvent(event)
    if (!image) return false
    const srcUrl = image.currentSrc || image.src
    if (!srcUrl) return false
    event.preventDefault()
    event.stopImmediatePropagation()
    lastShortcutAt = Date.now()
    const operationId = crypto.randomUUID()
    showCollectionStatus({ type: "nivo-collection-status", operationId, state: "reading", message: "正在读取图片…" })
    void chrome.runtime.sendMessage({
      type: "nivo-collect-image",
      operationId,
      srcUrl,
      pageUrl: location.href,
      pageTitle: document.title
    }).then((result) => {
      if (result?.ok === false) showCollectionStatus({operationId, state:"error", message:"Nivo Assets 收藏失败", detail:result.error})
    }).catch(() => showCollectionStatus({operationId, state:"error", message:"无法连接收藏扩展", detail:"请刷新当前网页后重试。"}))
    return true
  }

  window.addEventListener("pointerdown", (event) => {
    if (event.button !== 2) return
    collectFromEvent(event)
  }, true)

  document.addEventListener("contextmenu", (event) => {
    if (!matchesShortcut(event)) return
    const image = imageFromEvent(event)
    if (!image) return
    event.preventDefault()
    event.stopImmediatePropagation()
    if (Date.now() - lastShortcutAt > 800) collectFromEvent(event)
  }, true)
}
