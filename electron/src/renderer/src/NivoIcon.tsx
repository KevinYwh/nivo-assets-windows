import type { CSSProperties } from "react"

const iconUrls = import.meta.glob("./icons/nivo_icon_*.svg", {
  eager: true,
  query: "?url",
  import: "default"
}) as Record<string, string>

export type NivoIconName =
  | "captions" | "check" | "close" | "color-profile" | "compare"
  | "download" | "drag" | "error" | "exif" | "export" | "favorite"
  | "filter" | "fit" | "folder" | "fullscreen" | "grid" | "histogram"
  | "info" | "language" | "library" | "link" | "list" | "marker"
  | "media" | "more" | "music" | "next" | "pin" | "play" | "previous"
  | "refresh" | "remix" | "rename" | "render" | "rotate" | "search"
  | "settings" | "sort" | "split" | "tag" | "timeline" | "trim"
  | "upload" | "warning" | "window-maximize" | "window-minimize" | "window-restore" | "zoom-in" | "zoom-out"

interface NivoIconProps {
  name: NivoIconName
  size?: number
  className?: string
  label?: string
}

export function NivoIcon({ name, size = 20, className = "", label }: NivoIconProps) {
  const iconUrl = iconUrls[`./icons/nivo_icon_${name}.svg`]
  const style = {
    width: size,
    height: size,
    "--nivo-icon-url": `url("${iconUrl}")`
  } as CSSProperties

  return (
    <span
      className={`nivo-icon ${className}`.trim()}
      style={style}
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    />
  )
}
