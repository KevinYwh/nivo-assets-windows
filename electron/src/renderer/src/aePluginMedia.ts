import { useEffect, useState } from "react"
import type { AssetInfo } from "../../shared/types"
import { loadAssetThumbnail } from "./assetThumbnail"

export function usePluginPoster(image?: AssetInfo, video?: AssetInfo) {
  const [failedImage, setFailedImage] = useState("")
  const [frame, setFrame] = useState({ key: "", url: "" })
  const imageUrl = image?.previewUrl || ""
  const still = imageUrl && imageUrl !== failedImage ? imageUrl : ""
  const key = video ? `${video.path}:${video.modifiedAt}` : ""
  useEffect(() => {
    if (still || !video) return
    let current = true
    void loadAssetThumbnail(video, false, 480, true).then(({ url }) => {
      if (current) setFrame({ key, url })
    }).catch(() => undefined)
    return () => { current = false }
  }, [still, video, key])
  return { url: still || (frame.key === key ? frame.url : ""), rejectImage: () => { if (still) setFailedImage(still) } }
}
