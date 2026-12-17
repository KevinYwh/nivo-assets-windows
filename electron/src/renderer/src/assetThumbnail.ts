import type { AssetInfo } from "../../shared/types"

interface AssetThumbnailResult { url: string; width: number; height: number }
const requests = new Map<string, Promise<AssetThumbnailResult>>()
const queue: Array<() => void> = []
let active = 0

function drain() {
  while (active < 2 && queue.length) {
    active += 1
    queue.shift()?.()
  }
}

export function loadAssetThumbnail(asset: AssetInfo, priority = false, size = 480, videoPoster = false): Promise<AssetThumbnailResult> {
  const key = `${asset.path}:${asset.modifiedAt}:${size}:${videoPoster}`
  const existing = requests.get(key)
  if (existing) return existing
  const request = new Promise<AssetThumbnailResult>((resolve, reject) => {
    const task = () => {
      void window.nivo.backend.request<{ path: string; width: number; height: number }>({
        method: "thumbnail.generate",
        params: { path: asset.path, size, ...(videoPoster ? { videoPoster: true } : {}) }
      }).then((result) => resolve({
        url: window.nivo.library.assetUrl(result.path), width: result.width, height: result.height
      })).catch((reason) => {
        requests.delete(key)
        reject(reason)
      }).finally(() => { active -= 1; drain() })
    }
    if (priority) queue.unshift(task)
    else queue.push(task)
    drain()
  })
  requests.set(key, request)
  return request
}
