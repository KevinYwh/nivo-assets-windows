import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type DragEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type RefObject } from "react"
import { createPortal } from "react-dom"
import {
  AlertTriangle, AppWindow, ArchiveRestore, Check, ChevronDown, ChevronRight, Copy, ExternalLink, FileImage, Folder, FolderOpen, Globe2, GripVertical, Languages,
  Info, ListFilter, Moon, MoreHorizontal, PackageOpen, Palette, Pause, Pin, Play, Plus, RefreshCw, Search, Star, Sun, Tag, Trash2,
  Upload, WandSparkles, X
} from "lucide-react"
import { useMasonry, usePositioner, useResizeObserver, type RenderComponentProps } from "masonic"
import { NivoIcon } from "./NivoIcon"
import { VersionWorkbench } from "./VersionWorkbench"
import { AutoTagPanel } from "./AutoTagPanel"
import { applySwitch, dimensionForScope, type WorkbenchMode } from "./workbenchModel"
import { AIServiceSettings } from "./AIServiceSettings"
import { AboutWebsite } from "./AboutWebsite"
import { pointerScrubRatio, scrubTimeForRatio } from "./videoScrub"
import { rectsIntersect } from "./selectionGeometry"
import { moveByStep, reorderByDrop, type RuleDropEdge } from "./namingRuleOrder"
import { categoryDropEdgeForPointer, categoryMovePlacement, type CategoryDropEdge } from "./categoryTree"
import { isSelectAllShortcut } from "./keyboardShortcuts"
import { beginAssetPointerDrag } from "./assetPointerDrag"
import { fixedMasonryLayout, MASONRY_GUTTER, normalizeThumbnailSize } from "./masonryLayout"
import type {
  AppSettings,
  AssetInfo,
  AssetKind,
  AssetTechnicalMetadata,
  ColorStandardData,
  ImportDecision,
  ImportDecisionAction,
  ImportPlan,
  LanguagePreset,
  LanguagePresetMode,
  LanguagePresetScopeMode,
  LibraryPackageManifest,
  LibraryState,
  LibraryTransferProgress,
  QuickSwitchDimension,
  NamingRuleType,
  StartupSettings,
  ThemeMode,
  UpdateDownloadProgress,
  UpdateInfo
} from "@shared/types"

type Page = "library" | "commerce"
import {AePluginDetails} from "./AePluginDetails"
import { usePluginPoster } from "./aePluginMedia"
import { loadAssetThumbnail } from "./assetThumbnail"
type KindFilter = "all" | "image" | "video" | "audio" | "vector" | "psd" | "pdf" | "color" | "ae-plugin"
type SortMode = "recent" | "name" | "size"
type RuleType = NamingRuleType
type SettingsSection = "about" | "startup" | "migration" | "browser" | "ai"
const SETTINGS_SECTIONS: Record<SettingsSection, { eyebrow: string; title: string; label: string }> = {
  about: { eyebrow: "ABOUT", title: "关于与更新", label: "关于与更新" },
  startup: { eyebrow: "GENERAL", title: "开机启动", label: "开机启动" },
  migration: { eyebrow: "TRANSFER", title: "素材库迁移", label: "素材库迁移" },
  browser: { eyebrow: "BROWSER", title: "浏览器收藏", label: "浏览器收藏" },
  ai: {eyebrow:"AI SERVICES",title:"AI 服务",label:"AI 服务"}
}
interface NamingRule { id: string; type: RuleType; value: string }
interface RuleDropTarget { id: string; edge: RuleDropEdge }
interface LanguageTarget {
  scopeKey?: string
  id: number
  name: string
  type: "group" | "layer"
  artboard: string
  visible: boolean
}
interface QuickSwitchDimensionScan {
  id: string
  name: string
  tokens: string[]
  counts: Record<string, number>
  visibleCounts: Record<string, number>
  hiddenParentCounts: Record<string, number>
  artboardsByToken: Record<string, string[]>
  targetsByToken: Record<string, LanguageTarget[]>
  artboardEntriesByToken: Record<string, Array<{ key: string; artboard: string; count: number }>>
  duplicatesByToken: Record<string, Array<{ artboard: string; count: number }>>
  current: string
}
interface LanguageScanData {
  app?: "PS" | "AI"
  document: string
  dimensions: Record<string, QuickSwitchDimensionScan>
  dimensionOrder: string[]
  duplicateCount: number
  unmatched: string[]
  documentId: number
  layerCount: number
  presetSignature: string
}
interface AppDialogState {
  kind: "input" | "confirm" | "alert"
  tone?: "default" | "success" | "error"
  title: string
  message?: string
  initial?: string
  multiline?: boolean
  resolve(value: string | boolean | null): void
}
interface ExtractDialogState {
  app: "AI" | "PS"
  name: string
  category: string
  status: string
}
interface ColorStandardDraft extends ColorStandardData { id: string }
interface ColorDialogState {
  path?: string
  name: string
  value: string
  note: string
  category: string
  cmyk: { c: string; m: string; y: string; k: string; profile: string }
  standards: ColorStandardDraft[]
}
interface ImportConflictDialogState {
  plan: ImportPlan
  decisions: Record<string, ImportDecisionAction>
}

const emptyLibrary: LibraryState = { root: "", categories: [], assets: [] }
const kindLabels: Record<KindFilter, string> = {
  all: "全部",
  image: "图片",
  video: "视频",
  audio: "音频",
  vector: "矢量",
  psd: "PSD",
  pdf: "PDF",
  color: "色彩",
  "ae-plugin": "AE 插件"
}
const sortLabels: Record<SortMode, string> = { recent: "最近更新", name: "名称", size: "大小" }

function categoryParts(category: string): string[] {
  return category.split("/").filter(Boolean)
}

function categoryParent(category: string): string {
  return categoryParts(category).slice(0, -1).join("/")
}

function categoryLabel(category: string): string {
  return categoryParts(category).at(-1) || category
}

function categoryIncludes(parent: string, child: string): boolean {
  if (parent === "全部") return true
  if (parent === "未分类") return child === "未分类"
  return child === parent || child.startsWith(parent + "/")
}

function formatBytes(value: number): string {
  if (value < 1024) return `${value} B`
  if (value < 1024 ** 2) return `${(value / 1024).toFixed(1)} KB`
  if (value >= 1024 ** 3) return `${(value / 1024 ** 3).toFixed(1)} GB`
  return `${(value / 1024 ** 2).toFixed(1)} MB`
}

function formatTechnicalDuration(milliseconds = 0): string {
  if (!milliseconds || milliseconds < 0) return "—"
  return formatMediaTime(milliseconds / 1000)
}

function formatDownloadSpeed(value: number): string {
  return value > 0 ? `${formatBytes(value)}/s` : "计算中"
}

function cleanDialogMessage(value: unknown): string {
  let message = value instanceof Error ? value.message : String(value ?? "")
  for (let index = 0; index < 4; index += 1) {
    const next = message
      .replace(/^Error invoking remote method '[^']+':\s*/i, "")
      .replace(/^Error:\s*/i, "")
      .replace(/^[A-Z][A-Z0-9_]+:\s*/, "")
      .trim()
    if (next === message) break
    message = next
  }
  return message || "操作未完成，请稍后重试。"
}

function parseLanguageTokens(value: string): string[] {
  return value.split(/[,，;；/\n]+/).map((token) => token.trim()).filter(Boolean)
}

function ThemeIcon({ mode }: { mode: ThemeMode }) {
  if (mode === "light") return <Sun size={16} />
  if (mode === "dark") return <Moon size={16} />
  return <AppWindow size={16} />
}

interface NivoSelectProps<T extends string> {
  value: T
  options: readonly T[]
  onChange(value: T): void
  disabled?: boolean
  className?: string
  ariaLabel?: string
}

function NivoSelect<T extends string>({ value, options, onChange, disabled = false, className = "", ariaLabel }: NivoSelectProps<T>) {
  const triggerRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const [highlightedIndex, setHighlightedIndex] = useState(() => Math.max(0, options.indexOf(value)))
  const [menuStyle, setMenuStyle] = useState({ left: 0, top: 0, width: 160, maxHeight: 220 })

  const updateMenuPosition = useCallback(() => {
    const trigger = triggerRef.current
    if (!trigger) return
    const bounds = trigger.getBoundingClientRect()
    const maxHeight = Math.min(240, Math.max(120, window.innerHeight - 24))
    const expectedHeight = Math.min(options.length * 34 + 8, maxHeight)
    const roomBelow = window.innerHeight - bounds.bottom - 12
    const top = roomBelow >= expectedHeight ? bounds.bottom + 6 : Math.max(8, bounds.top - expectedHeight - 6)
    setMenuStyle({
      left: Math.min(Math.max(8, bounds.left), Math.max(8, window.innerWidth - bounds.width - 8)),
      top,
      width: bounds.width,
      maxHeight
    })
  }, [options.length])

  useEffect(() => {
    if (!open) return
    setHighlightedIndex(Math.max(0, options.indexOf(value)))
    updateMenuPosition()
    const closeOutside = (event: MouseEvent): void => {
      const target = event.target as Node
      if (!triggerRef.current?.contains(target) && !menuRef.current?.contains(target)) setOpen(false)
    }
    document.addEventListener("mousedown", closeOutside)
    document.addEventListener("scroll", updateMenuPosition, true)
    window.addEventListener("resize", updateMenuPosition)
    return () => {
      document.removeEventListener("mousedown", closeOutside)
      document.removeEventListener("scroll", updateMenuPosition, true)
      window.removeEventListener("resize", updateMenuPosition)
    }
  }, [open, updateMenuPosition, value])

  const choose = (next: T): void => {
    onChange(next)
    setOpen(false)
    triggerRef.current?.focus()
  }

  return <div className={`nivo-select ${open ? "open" : ""} ${className}`.trim()}>
    <button
      ref={triggerRef}
      type="button"
      className="nivo-select-trigger"
      disabled={disabled}
      aria-label={ariaLabel}
      aria-haspopup="listbox"
      aria-expanded={open}
      onClick={() => { if (!disabled) setOpen((current) => !current) }}
      onKeyDown={(event) => {
        if (disabled) return
        if (event.key === "Escape") {
          setOpen(false)
          return
        }
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          event.preventDefault()
          if (!open) {
            setOpen(true)
            setHighlightedIndex(Math.max(0, options.indexOf(value)))
            return
          }
          const direction = event.key === "ArrowDown" ? 1 : -1
          setHighlightedIndex((current) => (current + direction + options.length) % options.length)
          return
        }
        if ((event.key === "Enter" || event.key === " ") && open) {
          event.preventDefault()
          const next = options[highlightedIndex]
          if (next) choose(next)
        }
      }}
    >
      <span>{value}</span>
      <ChevronDown size={14} aria-hidden="true" />
    </button>
    {open && createPortal(
      <div ref={menuRef} className="nivo-select-menu" role="listbox" aria-label={ariaLabel} style={menuStyle}>
        {options.map((option, index) => <button
          key={option}
          type="button"
          role="option"
          aria-selected={option === value}
          className={`${option === value ? "selected" : ""} ${index === highlightedIndex ? "highlighted" : ""}`.trim()}
          onMouseEnter={() => setHighlightedIndex(index)}
          onClick={() => choose(option)}
        >
          <span>{option}</span>
          {option === value && <Check size={13} aria-hidden="true" />}
        </button>)}
      </div>,
      document.body
    )}
  </div>
}

function GeneratedThumbnailVisual({ asset, detail }: { asset: AssetInfo; detail: boolean }) {
  const [preview, setPreview] = useState("")
  const [error, setError] = useState("")
  useEffect(() => {
    let active = true
    setPreview("")
    setError("")
    void loadAssetThumbnail(asset, true, detail ? 900 : 480).then((result) => {
      if (active) setPreview(result.url)
    }).catch((reason) => { if (active) setError(cleanDialogMessage(reason)) })
    return () => { active = false }
  }, [asset.path, detail])
  if (preview) return <img className={detail ? "detail-media" : "asset-media"} src={preview} alt={asset.name} loading={detail ? "eager" : "lazy"} decoding="async" draggable={false} />
  const label = asset.extension === ".ai" ? "AI" : asset.extension === ".pdf" ? "PDF" : "PSD"
  return <div title={error} className={detail ? "fallback-preview detail-media" : "fallback-preview asset-media"}><FileImage size={detail ? 48 : 34} /><span>{label}</span>{detail && error && <small>{error}</small>}</div>
}

function formatMediaTime(value: number): string {
  if (!Number.isFinite(value) || value < 0) return "0:00"
  const minutes = Math.floor(value / 60)
  return `${minutes}:${Math.floor(value % 60).toString().padStart(2, "0")}`
}

const cardMediaPlaybackEvent = "nivo-card-media-playback"

function playExclusiveMedia(media: HTMLMediaElement, playbackId: string): void {
  window.dispatchEvent(new CustomEvent<string>(cardMediaPlaybackEvent, { detail: playbackId }))
  void media.play().catch(() => undefined)
}

interface CachedWaveform {
  size: number
  modifiedAt: number
  duration: number
  peaks: number[]
}

const waveformRequests = new Map<string, Promise<CachedWaveform>>()
const waveformQueue: Array<() => void> = []
let activeWaveformDecodes = 0
const maximumWaveformDecodes = 2

function waveformCacheKey(asset: AssetInfo): string {
  return "nivo-waveform-v1:" + asset.path
}

function readCachedWaveform(asset: AssetInfo): CachedWaveform | null {
  try {
    const raw = localStorage.getItem(waveformCacheKey(asset))
    if (!raw) return null
    const cached = JSON.parse(raw) as CachedWaveform
    if (cached.size !== asset.size || cached.modifiedAt !== asset.modifiedAt || !Array.isArray(cached.peaks)) return null
    return cached
  } catch {
    return null
  }
}

function runWaveformQueue(): void {
  while (activeWaveformDecodes < maximumWaveformDecodes && waveformQueue.length) {
    activeWaveformDecodes += 1
    waveformQueue.shift()?.()
  }
}

function loadWaveform(asset: AssetInfo): Promise<CachedWaveform> {
  const cached = readCachedWaveform(asset)
  if (cached) return Promise.resolve(cached)
  const existing = waveformRequests.get(asset.path)
  if (existing) return existing
  const request = new Promise<CachedWaveform>((resolve, reject) => {
    waveformQueue.push(() => {
      const context = new AudioContext()
      void fetch(asset.previewUrl)
        .then((response) => {
          if (!response.ok) throw new Error("无法读取声音素材。")
          return response.arrayBuffer()
        })
        .then((buffer) => context.decodeAudioData(buffer))
        .then((audio) => {
          const samples = 256
          const channel = audio.getChannelData(0)
          const block = Math.max(1, Math.floor(channel.length / samples))
          const values = Array.from({ length: samples }, (_, index) => {
            const start = index * block
            const end = Math.min(channel.length, start + block)
            let maximum = 0
            for (let sample = start; sample < end; sample += 1) maximum = Math.max(maximum, Math.abs(channel[sample]))
            return maximum
          })
          const maximum = Math.max(...values, .001)
          const result = { size: asset.size, modifiedAt: asset.modifiedAt, duration: audio.duration, peaks: values.map((value) => value / maximum) }
          try { localStorage.setItem(waveformCacheKey(asset), JSON.stringify(result)) } catch { /* Cache is optional. */ }
          resolve(result)
        })
        .catch(reject)
        .finally(() => {
          waveformRequests.delete(asset.path)
          activeWaveformDecodes -= 1
          void context.close().catch(() => undefined)
          runWaveformQueue()
        })
    })
    runWaveformQueue()
  })
  waveformRequests.set(asset.path, request)
  return request
}

function SeekableVideo({ asset }: { asset: AssetInfo }) {
  const mediaRef = useRef<HTMLVideoElement>(null)
  const [duration, setDuration] = useState(0)
  const [currentTime, setCurrentTime] = useState(0)
  const [playing, setPlaying] = useState(false)
  const updateDuration = (media: HTMLVideoElement): void => {
    if (Number.isFinite(media.duration) && media.duration > 0) {
      setDuration(media.duration)
      return
    }
    if (media.seekable.length) setDuration(media.seekable.end(media.seekable.length - 1))
  }
  return <div className="detail-video-player detail-media">
    <video
      key={asset.path}
      ref={mediaRef}
      data-asset-path={asset.path}
      src={asset.previewUrl}
      preload="auto"
      playsInline
      onClick={() => {
        const media = mediaRef.current
        if (!media) return
        if (media.paused) void media.play(); else media.pause()
      }}
      onLoadedMetadata={(event) => updateDuration(event.currentTarget)}
      onDurationChange={(event) => updateDuration(event.currentTarget)}
      onProgress={(event) => updateDuration(event.currentTarget)}
      onTimeUpdate={(event) => setCurrentTime(event.currentTarget.currentTime)}
      onPlay={() => setPlaying(true)}
      onPause={() => setPlaying(false)}
      onEnded={() => setPlaying(false)}
    />
    <div className="media-controls video-controls">
      <button aria-label={playing ? "暂停视频" : "播放视频"} onClick={() => {
        const media = mediaRef.current
        if (!media) return
        if (media.paused) void media.play(); else media.pause()
      }}>{playing ? <Pause size={13} /> : <Play size={13} />}</button>
      <input
        aria-label="视频播放位置"
        type="range"
        min="0"
        max={Math.max(duration, .01)}
        step="0.01"
        value={Math.min(currentTime, Math.max(duration, .01))}
        onInput={(event) => {
          const next = Number(event.currentTarget.value)
          if (mediaRef.current && Number.isFinite(next)) mediaRef.current.currentTime = next
          setCurrentTime(next)
        }}
      />
      <span>{formatMediaTime(currentTime)} / {formatMediaTime(duration)}</span>
    </div>
  </div>
}

function ScrubbableVideo({ asset }: { asset: AssetInfo }) {
  const mediaRef = useRef<HTMLVideoElement>(null)
  const hoveringRef = useRef(false)
  const pendingRatioRef = useRef<number | null>(null)
  const frameRef = useRef<number | null>(null)
  const [hovering, setHovering] = useState(false)
  const [shouldLoad, setShouldLoad] = useState(false)
  const [videoReady, setVideoReady] = useState(false)
  const [thumbnail, setThumbnail] = useState("")
  const [duration, setDuration] = useState(0)
  const [currentTime, setCurrentTime] = useState(0)
  const playbackId = "video-card:" + asset.path

  const updateDuration = (media: HTMLVideoElement): number => {
    const next = Number.isFinite(media.duration) && media.duration > 0
      ? media.duration
      : media.seekable.length ? media.seekable.end(media.seekable.length - 1) : 0
    if (next > 0) setDuration(next)
    return next
  }

  const flushPendingSeek = (media: HTMLVideoElement): void => {
    if (!hoveringRef.current || media.seeking || pendingRatioRef.current === null) return
    const mediaDuration = updateDuration(media)
    if (mediaDuration <= 0) return
    const ratio = pendingRatioRef.current
    pendingRatioRef.current = null
    const target = scrubTimeForRatio(ratio, mediaDuration)
    if (!Number.isFinite(target)) return
    setCurrentTime(target)
    try {
      if (Math.abs(media.currentTime - target) > .035) media.currentTime = target
    } catch {
      // Unsupported codecs remain on their current thumbnail without breaking the card.
    }
  }

  const queuePointerSeek = (event: ReactPointerEvent<HTMLVideoElement>): void => {
    if (event.pointerType === "touch" || event.buttons !== 0) return
    const bounds = event.currentTarget.getBoundingClientRect()
    hoveringRef.current = true
    pendingRatioRef.current = pointerScrubRatio(event.clientX, bounds.left, bounds.width)
    setHovering(true)
    if (frameRef.current !== null) return
    frameRef.current = requestAnimationFrame(() => {
      frameRef.current = null
      const media = mediaRef.current
      if (media) flushPendingSeek(media)
    })
  }

  const beginHoverPlayback = (event: ReactPointerEvent<HTMLVideoElement>): void => {
    setShouldLoad(true)
    queuePointerSeek(event)
    playExclusiveMedia(event.currentTarget, playbackId)
  }

  const stopPreview = (): void => {
    hoveringRef.current = false
    pendingRatioRef.current = null
    setHovering(false)
    setCurrentTime(0)
    if (frameRef.current !== null) cancelAnimationFrame(frameRef.current)
    frameRef.current = null
    const media = mediaRef.current
    if (!media) return
    media.pause()
    try { media.currentTime = 0 } catch { /* Keep the last decodable frame. */ }
  }

  useEffect(() => {
    stopPreview()
    setShouldLoad(false)
    setVideoReady(false)
    setThumbnail("")
    return () => stopPreview()
  }, [asset.path])

  useEffect(() => {
    let active = true
    void loadAssetThumbnail(asset, true)
      .then((result) => { if (active) setThumbnail(result.url) })
      .catch(() => undefined)
    return () => { active = false }
  }, [asset.path, asset.modifiedAt])

  useEffect(() => {
    const pauseOtherMedia = (event: Event): void => {
      if ((event as CustomEvent<string>).detail !== playbackId) stopPreview()
    }
    window.addEventListener(cardMediaPlaybackEvent, pauseOtherMedia)
    return () => window.removeEventListener(cardMediaPlaybackEvent, pauseOtherMedia)
  }, [playbackId])

  return <>
    {thumbnail
      ? <img className="asset-media video-card-poster" src={thumbnail} alt={asset.name} loading="eager" decoding="async" draggable={false} />
      : <div className="fallback-preview asset-media video-card-poster-loading"><FileImage size={28} /><span>VIDEO</span></div>}
    <video
      key={asset.path}
      ref={mediaRef}
      data-asset-path={asset.path}
      className={`asset-media asset-video-scrubber ${hovering && videoReady ? "active" : ""}`}
      src={shouldLoad ? asset.previewUrl : undefined}
      preload={shouldLoad ? "metadata" : "none"}
      playsInline
      draggable={false}
      onPointerEnter={beginHoverPlayback}
      onPointerMove={queuePointerSeek}
      onPointerDown={stopPreview}
      onPointerLeave={stopPreview}
      onLoadedMetadata={(event) => {
        updateDuration(event.currentTarget)
        flushPendingSeek(event.currentTarget)
        if (hoveringRef.current) playExclusiveMedia(event.currentTarget, playbackId)
      }}
      onLoadedData={() => setVideoReady(true)}
      onDurationChange={(event) => updateDuration(event.currentTarget)}
      onTimeUpdate={(event) => setCurrentTime(event.currentTarget.currentTime)}
      onSeeked={(event) => {
        setCurrentTime(event.currentTarget.currentTime)
        flushPendingSeek(event.currentTarget)
      }}
      onEnded={(event) => {
        if (hoveringRef.current) {
          event.currentTarget.currentTime = 0
          void event.currentTarget.play().catch(() => undefined)
        }
      }}
      onError={() => { setVideoReady(false); setDuration(0); setCurrentTime(0) }}
    />
    {hovering && <span className="video-scrub-timecode">{formatMediaTime(currentTime)} / {formatMediaTime(duration)}</span>}
  </>
}

function AudioWaveform({ asset, detail }: { asset: AssetInfo; detail: boolean }) {
  const containerRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const mediaRef = useRef<HTMLAudioElement>(null)
  const hoveringRef = useRef(false)
  const pendingRatioRef = useRef<number | null>(null)
  const frameRef = useRef<number | null>(null)
  const initialCache = readCachedWaveform(asset)
  const [peaks, setPeaks] = useState<number[]>(initialCache?.peaks || [])
  const [duration, setDuration] = useState(initialCache?.duration || 0)
  const [currentTime, setCurrentTime] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [hovering, setHovering] = useState(false)
  const [error, setError] = useState("")
  const [shouldLoadWaveform, setShouldLoadWaveform] = useState(detail || Boolean(initialCache))
  const [canvasSize, setCanvasSize] = useState({ width: 0, height: 0 })
  const playbackId = (detail ? "audio-detail:" : "audio-card:") + asset.path

  useEffect(() => {
    const cached = readCachedWaveform(asset)
    setPeaks(cached?.peaks || [])
    setDuration(cached?.duration || 0)
    setCurrentTime(0)
    setError("")
    setShouldLoadWaveform(detail || Boolean(cached))
    if (detail || cached) return
    const container = containerRef.current
    if (!container) return
    let loadTimer = 0
    const observer = new IntersectionObserver(([entry]) => {
      window.clearTimeout(loadTimer)
      if (!entry.isIntersecting) return
      // Do not decode large WAV files while the user is actively scrolling past them.
      // A card that remains visible briefly is useful enough to warm its persistent cache.
      loadTimer = window.setTimeout(() => {
        setShouldLoadWaveform(true)
        observer.disconnect()
      }, 500)
    }, { rootMargin: "80px" })
    observer.observe(container)
    return () => {
      window.clearTimeout(loadTimer)
      observer.disconnect()
    }
  }, [asset.path, asset.size, asset.modifiedAt, detail])

  useEffect(() => {
    if (!shouldLoadWaveform) return
    let active = true
    void loadWaveform(asset)
      .then((result) => {
        if (!active) return
        setPeaks(result.peaks)
        setDuration(result.duration)
      })
      .catch((reason) => { if (active) setError(cleanDialogMessage(reason)) })
    return () => { active = false }
  }, [asset.path, asset.previewUrl, asset.size, asset.modifiedAt, shouldLoadWaveform])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const observer = new ResizeObserver(([entry]) => {
      const width = Math.round(entry.contentRect.width)
      const height = Math.round(entry.contentRect.height)
      setCanvasSize((current) => current.width === width && current.height === height ? current : { width, height })
    })
    observer.observe(canvas)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ratio = window.devicePixelRatio || 1
    const width = Math.max(48, canvasSize.width || Math.round(canvas.getBoundingClientRect().width || 256))
    const height = Math.max(20, canvasSize.height || Math.round(canvas.getBoundingClientRect().height || (detail ? 58 : 36)))
    canvas.width = width * ratio
    canvas.height = height * ratio
    const context = canvas.getContext("2d")
    if (!context) return
    context.setTransform(ratio, 0, 0, ratio, 0, 0)
    context.clearRect(0, 0, width, height)
    const middle = height / 2
    const progress = duration > 0 ? currentTime / duration : 0
    const computedStyle = getComputedStyle(document.documentElement)
    const accent = computedStyle.getPropertyValue("--nivo-waveform").trim()
      || computedStyle.getPropertyValue("--accent").trim()
      || "#8b919a"
    context.fillStyle = accent
    context.globalAlpha = detail ? .16 : .3
    context.fillRect(0, Math.floor(middle), width, 1)
    if (peaks.length) {
      const barCount = Math.max(16, Math.min(peaks.length, Math.floor(width / (detail ? 2 : 1.7))))
      const bars = Array.from({ length: barCount }, (_, index) => {
        const start = Math.floor(index / barCount * peaks.length)
        const end = Math.max(start + 1, Math.floor((index + 1) / barCount * peaks.length))
        return Math.max(...peaks.slice(start, end))
      })
      const step = width / bars.length
      bars.forEach((peak, index) => {
        const amplitude = Math.max(detail ? 1 : 1.5, peak * Math.max(3, middle - (detail ? 9 : 3)))
        context.globalAlpha = index / bars.length <= progress ? 1 : detail ? .45 : .78
        context.fillRect(index * step, middle - amplitude, Math.max(1, step * .62), amplitude * 2)
      })
      context.globalAlpha = 1
      if (duration > 0 && (detail || hovering)) {
        context.fillRect(Math.min(width - 1, progress * width), detail ? 5 : 2, 1, height - (detail ? 10 : 4))
      }
    }
  }, [peaks, currentTime, duration, detail, hovering, canvasSize])

  const applyRatio = (ratio: number): void => {
    pendingRatioRef.current = ratio
    const media = mediaRef.current
    const mediaDuration = duration > 0 ? duration : media && Number.isFinite(media.duration) ? media.duration : 0
    if (!media || mediaDuration <= 0) return
    const next = scrubTimeForRatio(ratio, mediaDuration)
    pendingRatioRef.current = null
    try {
      if (Math.abs(media.currentTime - next) > .025) media.currentTime = next
    } catch { /* Keep the last playable sample. */ }
    setCurrentTime(next)
  }

  const queueCardSeek = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (detail || event.pointerType === "touch" || event.buttons !== 0) return
    const canvas = canvasRef.current
    if (!canvas) return
    const bounds = canvas.getBoundingClientRect()
    pendingRatioRef.current = pointerScrubRatio(event.clientX, bounds.left, bounds.width)
    if (frameRef.current !== null) return
    frameRef.current = requestAnimationFrame(() => {
      frameRef.current = null
      if (pendingRatioRef.current !== null) applyRatio(pendingRatioRef.current)
    })
  }

  const beginCardPlayback = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (detail || event.pointerType === "touch" || event.buttons !== 0) return
    setShouldLoadWaveform(true)
    hoveringRef.current = true
    setHovering(true)
    queueCardSeek(event)
    const media = mediaRef.current
    if (media) playExclusiveMedia(media, playbackId)
  }

  const stopCardPlayback = (): void => {
    if (detail) return
    hoveringRef.current = false
    pendingRatioRef.current = null
    setHovering(false)
    setCurrentTime(0)
    if (frameRef.current !== null) cancelAnimationFrame(frameRef.current)
    frameRef.current = null
    const media = mediaRef.current
    if (!media) return
    media.pause()
    try { media.currentTime = 0 } catch { /* Keep the last playable sample. */ }
  }

  const seekDetail = (event: ReactPointerEvent<HTMLCanvasElement>): void => {
    const bounds = event.currentTarget.getBoundingClientRect()
    applyRatio(pointerScrubRatio(event.clientX, bounds.left, bounds.width))
  }

  useEffect(() => {
    const pauseOtherMedia = (event: Event): void => {
      if ((event as CustomEvent<string>).detail !== playbackId) {
        if (detail) mediaRef.current?.pause()
        else stopCardPlayback()
      }
    }
    window.addEventListener(cardMediaPlaybackEvent, pauseOtherMedia)
    return () => window.removeEventListener(cardMediaPlaybackEvent, pauseOtherMedia)
  }, [playbackId, detail])

  useEffect(() => () => {
    if (frameRef.current !== null) cancelAnimationFrame(frameRef.current)
    mediaRef.current?.pause()
  }, [])

  return <div
    ref={containerRef}
    className={detail ? "detail-audio-player detail-media" : "asset-audio-waveform"}
    title={error || (detail ? "点击或拖动波形定位播放" : "悬停播放，横向移动定位")}
    onPointerEnter={beginCardPlayback}
    onPointerMove={queueCardSeek}
    onPointerDown={stopCardPlayback}
    onPointerLeave={stopCardPlayback}
    onClick={detail ? (event) => event.stopPropagation() : undefined}
    onDoubleClick={detail ? (event) => event.stopPropagation() : undefined}
    onDragStart={detail ? (event) => { event.preventDefault(); event.stopPropagation() } : undefined}
  >
    <canvas
      ref={canvasRef}
      className="audio-waveform-canvas"
      onPointerDown={detail ? (event) => {
        event.stopPropagation()
        event.currentTarget.setPointerCapture(event.pointerId)
        seekDetail(event)
        if (mediaRef.current?.paused) playExclusiveMedia(mediaRef.current, playbackId)
      } : undefined}
      onPointerMove={detail ? (event) => {
        event.stopPropagation()
        if (event.currentTarget.hasPointerCapture(event.pointerId)) seekDetail(event)
      } : undefined}
      onPointerUp={detail ? (event) => {
        event.stopPropagation()
        if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
      } : undefined}
    />
    {error && <small className="audio-waveform-error">{error}</small>}
    {detail ? <div className="media-controls audio-waveform-controls" onPointerDown={(event) => event.stopPropagation()}>
      <button aria-label={playing ? "暂停" : "播放"} onClick={() => {
        const media = mediaRef.current
        if (!media) return
        if (media.paused) playExclusiveMedia(media, playbackId); else media.pause()
      }}>{playing ? <Pause size={13} /> : <Play size={13} />}</button>
      <span>{formatMediaTime(currentTime)} / {formatMediaTime(duration)}</span>
    </div> : hovering && <span className="audio-hover-timecode">{formatMediaTime(currentTime)} / {formatMediaTime(duration)}</span>}
    <audio
      key={asset.path}
      ref={mediaRef}
      data-asset-path={asset.path}
      src={asset.previewUrl}
      preload={detail ? "auto" : "none"}
      onLoadedMetadata={(event) => {
        const nextDuration = event.currentTarget.duration || duration
        setDuration(nextDuration)
        if (pendingRatioRef.current !== null) applyRatio(pendingRatioRef.current)
        if (hoveringRef.current) playExclusiveMedia(event.currentTarget, playbackId)
      }}
      onTimeUpdate={(event) => setCurrentTime(event.currentTarget.currentTime)}
      onPlay={() => setPlaying(true)}
      onPause={() => setPlaying(false)}
      onEnded={(event) => {
        setPlaying(false)
        if (hoveringRef.current && !detail) {
          event.currentTarget.currentTime = 0
          void event.currentTarget.play().catch(() => undefined)
        } else {
          event.currentTarget.currentTime = 0
          setCurrentTime(0)
        }
      }}
    />
  </div>
}

function ColorAssetVisual({ asset, detail }: { asset: AssetInfo; detail: boolean }) {
  const value = asset.color?.value || "#D4A13A"
  const standards = asset.color?.standards || []
  const badges = [asset.color?.cmyk ? "CMYK" : "", standards.some((item) => item.system === "Pantone") ? "PANTONE" : "", standards.some((item) => item.system === "RAL") ? "RAL" : ""].filter(Boolean)
  return <div
    className={detail ? "detail-color-swatch detail-media" : "asset-color-swatch"}
    style={{ backgroundColor: value }}
    title={detail ? colorLabel(value) + "，点击复制" : colorLabel(value)}
    onClick={detail ? () => void navigator.clipboard.writeText(value) : undefined}
  >
    <span>{value}</span>
    {!detail && badges.length > 0 && <div className="color-standard-badges">{badges.map((badge) => <small key={badge}>{badge}</small>)}</div>}
    {detail ? null : <button className="color-card-copy" title="复制 HEX" onPointerDown={(event) => event.stopPropagation()} onClick={(event) => { event.stopPropagation(); void navigator.clipboard.writeText(value) }}><Copy size={11} />复制</button>}
  </div>
}

function AssetVisual({ asset, detail = false }: { asset: AssetInfo; detail?: boolean }) {
  if (asset.kind === "color") return <ColorAssetVisual asset={asset} detail={detail} />
  if (asset.kind === "psd" || asset.kind === "pdf" || asset.extension === ".ai") return <GeneratedThumbnailVisual asset={asset} detail={detail} />
  if (asset.kind === "video") {
    if (detail) return <SeekableVideo asset={asset} />
    return <ScrubbableVideo asset={asset} />
  }
  if (asset.kind === "audio") {
    return <AudioWaveform asset={asset} detail={detail} />
  }
  if (asset.previewUrl) {
    return <img className={detail ? "detail-media" : "asset-media"} src={asset.previewUrl} alt={asset.name} loading={detail ? "eager" : "lazy"} decoding="async" draggable={false} />
  }
  return (
    <div className={detail ? "fallback-preview detail-media" : "fallback-preview asset-media"}>
      <FileImage size={detail ? 48 : 34} />
      <span>{asset.extension.slice(1).toUpperCase()}</span>
    </div>
  )
}

function normalizedScreenHex(color: string): string | null {
  const compact = color.trim().replace(/^#/, "")
  const expanded = /^[0-9a-f]{3}$/i.test(compact) ? compact.split("").map((part) => part + part).join("") : compact
  return /^[0-9a-f]{6}$/i.test(expanded) ? "#" + expanded.toUpperCase() : null
}

function rgbForColor(color: string): [number, number, number] | null {
  const value = normalizedScreenHex(color)?.slice(1)
  if (!value) return null
  return [Number.parseInt(value.slice(0, 2), 16), Number.parseInt(value.slice(2, 4), 16), Number.parseInt(value.slice(4, 6), 16)]
}

function colorLabel(color: string): string {
  const rgb = rgbForColor(color)
  return rgb ? `${color.toUpperCase()} · RGB(${rgb.join(", ")})` : color
}

function SpecificationCopyRow({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return <div className="color-spec-row">
    <div><span>{label}</span><strong>{value}</strong>{hint && <small>{hint}</small>}</div>
    <button title={"复制 " + label} onClick={() => void navigator.clipboard.writeText(value)}><Copy size={12} />复制</button>
  </div>
}

function ColorSpecificationDetails({ asset }: { asset: AssetInfo }) {
  const color = asset.color
  const hex = color?.value || ""
  const rgb = rgbForColor(hex)
  const cmyk = color?.cmyk
  const standards = color?.standards || []
  const lines = [asset.stem, color?.note && "用途: " + color.note, hex && "HEX: " + hex, rgb && "RGB: " + rgb.join(", "), cmyk && "CMYK: " + [cmyk.c, cmyk.m, cmyk.y, cmyk.k].join(", ") + (cmyk.profile ? " (" + cmyk.profile + ")" : ""), ...standards.map((item) => item.system + ": " + item.code + (item.variant ? " · " + item.variant : "") + (item.note ? " · " + item.note : ""))].filter(Boolean)
  return <section className="color-specifications">
    <header><strong>颜色规范</strong><button onClick={() => void navigator.clipboard.writeText(lines.join("\n"))}><Copy size={12} />复制全部</button></header>
    <div className="color-spec-group"><h3>屏幕色</h3>
      <SpecificationCopyRow label="HEX" value={hex} />
      {rgb && <SpecificationCopyRow label="RGB" value={rgb.join(", ")} hint="由 HEX 精确换算" />}
    </div>
    {cmyk && <div className="color-spec-group"><h3>四色印刷</h3><SpecificationCopyRow label="CMYK" value={[cmyk.c, cmyk.m, cmyk.y, cmyk.k].join(" / ")} hint={cmyk.profile || "未指定印刷配置"} /></div>}
    {standards.length > 0 && <div className="color-spec-group"><h3>标准色与专色</h3>{standards.map((item, index) => <SpecificationCopyRow key={item.system + item.code + index} label={item.system} value={item.code} hint={[item.variant, item.note].filter(Boolean).join(" · ")} />)}</div>}
    <small className="color-preview-warning">屏幕色块仅作视觉参考；Pantone、RAL 和印刷色请以实体色卡及指定生产条件为准。</small>
  </section>
}

function DetailAssetPreview({ asset }: { asset: AssetInfo }) {
  const [ratio, setRatio] = useState(asset.kind === "audio" ? 2.8 : asset.kind === "video" ? 16 / 9 : asset.kind === "pdf" ? 3 / 4 : 1)
  useEffect(() => {
    let active = true
    const fallback = asset.kind === "audio" ? 2.8 : asset.kind === "video" ? 16 / 9 : asset.kind === "pdf" ? 3 / 4 : 1
    setRatio(fallback)
    if (asset.kind === "audio" || asset.kind === "color") return () => { active = false }
    void window.nivo.backend.request<{ width: number; height: number }>({
      method: "thumbnail.generate",
      params: { path: asset.path, size: 900 }
    }).then((result) => {
      if (active && result.width > 0 && result.height > 0) setRatio(result.width / result.height)
    }).catch(() => undefined)
    return () => { active = false }
  }, [asset.path, asset.kind])
  return <div className="detail-preview-frame">
    <div className={`detail-preview ${asset.kind === "video" ? "detail-preview-video" : ""} ${asset.kind === "color" ? "detail-preview-color" : ""}`} style={asset.kind === "video" ? undefined : { aspectRatio: String(ratio) }}><AssetVisual asset={asset} detail /></div>
  </div>
}

function AssetPalette({ asset }: { asset: AssetInfo }) {
  const [colors, setColors] = useState<string[]>([])
  const [histogram, setHistogram] = useState<number[][]>([])
  const [status, setStatus] = useState("正在提取色盘…")
  useEffect(() => {
    let active = true
    setColors([])
    setHistogram([])
    setStatus("正在提取色盘…")
    void window.nivo.backend.request<{ colors: string[]; histogram: number[][] }>({
      method: "palette.extract",
      params: { path: asset.path, count: 8 }
    }).then((result) => {
      if (!active) return
      const nextColors = Array.isArray(result.colors)
        ? result.colors.map((color) => normalizedScreenHex(String(color))).filter((color): color is string => Boolean(color))
        : []
      setColors(nextColors)
      setHistogram(Array.isArray(result.histogram) ? result.histogram : [])
      setStatus(nextColors.length ? "点击色块复制色值" : "没有提取到可用颜色")
    }).catch((reason) => { if (active) setStatus(cleanDialogMessage(reason)) })
    return () => { active = false }
  }, [asset.path])
  return <section className="asset-color-analysis">
    <div className={`palette-dots ${colors.length ? "" : "loading"}`} title={colors.length ? undefined : status}>
      {(colors.length ? colors : Array.from({ length: 8 }, () => "")).map((color, index) => (
        <button
          key={color || index}
          aria-label={color ? `${colorLabel(color)}，点击复制` : "正在提取颜色"}
          data-color-label={color ? colorLabel(color) : undefined}
          disabled={!color}
          onClick={() => color && void navigator.clipboard.writeText(color)}
          style={color ? { "--palette-color": color } as CSSProperties : undefined}
        />
      ))}
    </div>
    <div className="histogram-section"><strong>RGB 直方图</strong><RgbHistogram channels={histogram} /></div>
  </section>
}

function RgbHistogram({ channels }: { channels: number[][] }) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ratio = window.devicePixelRatio || 1
    canvas.width = 256 * ratio
    canvas.height = 108 * ratio
    const context = canvas.getContext("2d")
    if (!context) return
    context.setTransform(ratio, 0, 0, ratio, 0, 0)
    context.clearRect(0, 0, 256, 108)
    if (channels.length !== 3) return
    const maximum = Math.max(1, ...channels.flat())
    const fills = ["rgba(239,80,94,.5)", "rgba(61,191,122,.5)", "rgba(78,132,242,.5)"]
    channels.forEach((channel, channelIndex) => {
      context.beginPath()
      context.moveTo(0, 108)
      channel.forEach((value, index) => context.lineTo(index, 108 - value / maximum * 102))
      context.lineTo(256, 108)
      context.closePath()
      context.fillStyle = fills[channelIndex]
      context.fill()
    })
  }, [channels])
  return <canvas ref={canvasRef} className="rgb-histogram" />
}

interface CardData {
  asset: AssetInfo
  pluginMedia?: AssetInfo[]
  selected: boolean
  onSelect(asset: AssetInfo, additive: boolean, range: boolean): void
  onOpen(asset: AssetInfo): void
  onDragStart(asset: AssetInfo, event: DragEvent<HTMLElement>): void
  onDragEnd(): void
  onContextMenu(asset: AssetInfo, event: ReactMouseEvent<HTMLElement>): void
}

function PluginCardVisual({ media, name }: { media?: AssetInfo[]; name: string }) {
  const poster = usePluginPoster(media?.find((item) => item.kind === "image"), media?.find((item) => item.kind === "video"))
  return poster.url
    ? <img className="asset-media" src={poster.url} alt={`${name} 宣传封面`} loading="lazy" decoding="async" draggable={false} onError={poster.rejectImage} />
    : <div className="fallback-preview asset-media"><FileImage size={34} /><span>AEX</span></div>
}

function AssetCard({ data }: RenderComponentProps<CardData>) {
  const { asset, selected, onSelect, onOpen, onDragStart, onDragEnd, onContextMenu } = data
  const fallbackRatio = asset.kind === "audio" ? "3 / 1" : asset.kind === "video" ? "16 / 10" : asset.kind === "pdf" ? "3 / 4" : asset.kind === "color" ? "4 / 3" : "1 / 1"
  return (
    <article
      className={`asset-card ${selected ? "selected" : ""}`}
      data-asset-path={asset.path}
      draggable
      onClick={(event) => onSelect(asset, event.ctrlKey, event.shiftKey)}
      onDoubleClick={() => onOpen(asset)}
      onDragStart={(event) => onDragStart(asset, event)}
      onDragEnd={onDragEnd}
      onContextMenu={(event) => onContextMenu(asset, event)}
      title="拖到左侧分类移动；拖到其他软件直接导入"
    >
      <div className="asset-visual" style={{ aspectRatio: fallbackRatio }}>
        {asset.kind === "ae-plugin" ? <PluginCardVisual media={data.pluginMedia} name={asset.stem} /> : <AssetVisual asset={asset} />}
        {selected && <span className="selection-badge" aria-hidden="true"><Check size={14} strokeWidth={2.6} /></span>}
        {asset.pinned && <span className="pin-badge"><Pin size={12} fill="currentColor" /></span>}
        {asset.rating > 0 && <span className="asset-rating-badge" title={`${asset.rating} 星`}><Star size={11} fill="currentColor" />{asset.rating}</span>}
      </div>
      <div className="asset-caption">
        <span title={asset.name}>{asset.stem}</span>
        <small>{asset.extension.slice(1).toUpperCase()}</small>
      </div>
    </article>
  )
}

interface AssetMasonryProps {
  scrollRef: RefObject<HTMLDivElement>
  items: CardData[]
  columnWidth: number
}

/**
 * Masonic's convenience component virtualizes against the browser window.
 * The asset library scrolls inside `.masonry-wrap`, so large libraries need
 * the inner scroller's own viewport metrics or later rows are never mounted.
 */
function AssetMasonry({ scrollRef, items, columnWidth }: AssetMasonryProps) {
  const gridRef = useRef<HTMLElement | null>(null)
  const [viewport, setViewport] = useState({ width: 1, height: 1, scrollTop: 0 })

  useEffect(() => {
    const scroller = scrollRef.current
    if (!scroller) return
    let scrollFrame = 0
    let scrollIdleTimer = 0

    const measure = () => {
      const style = window.getComputedStyle(scroller)
      const horizontalPadding = Number.parseFloat(style.paddingLeft) + Number.parseFloat(style.paddingRight)
      const width = Math.max(1, scroller.clientWidth - (Number.isFinite(horizontalPadding) ? horizontalPadding : 0))
      const height = Math.max(1, scroller.clientHeight)
      setViewport((current) => current.width === width && current.height === height
        ? current
        : { ...current, width, height })
    }
    const commitScroll = () => {
      if (scrollFrame) return
      scrollFrame = window.requestAnimationFrame(() => {
        scrollFrame = 0
        const scrollTop = scroller.scrollTop
        setViewport((current) => current.scrollTop === scrollTop ? current : { ...current, scrollTop })
      })
    }
    const handleScroll = () => {
      if (scroller.dataset.scrolling !== "true") {
        scroller.dataset.scrolling = "true"
        window.dispatchEvent(new CustomEvent(cardMediaPlaybackEvent, { detail: "library-scroll" }))
      }
      if (scrollIdleTimer) window.clearTimeout(scrollIdleTimer)
      scrollIdleTimer = window.setTimeout(() => { delete scroller.dataset.scrolling }, 140)
      commitScroll()
    }

    measure()
    const resizeObserver = new ResizeObserver(measure)
    resizeObserver.observe(scroller)
    scroller.addEventListener("scroll", handleScroll, { passive: true })
    return () => {
      resizeObserver.disconnect()
      scroller.removeEventListener("scroll", handleScroll)
      if (scrollFrame) window.cancelAnimationFrame(scrollFrame)
      if (scrollIdleTimer) window.clearTimeout(scrollIdleTimer)
      delete scroller.dataset.scrolling
    }
  }, [scrollRef])

  const layout = fixedMasonryLayout(viewport.width, columnWidth)
  const positioner = usePositioner({
    width: viewport.width,
    columnWidth: layout.columnWidth,
    columnCount: layout.columnCount,
    maxColumnWidth: layout.columnWidth,
    columnGutter: MASONRY_GUTTER,
    rowGutter: MASONRY_GUTTER
  })
  const resizeObserver = useResizeObserver(positioner)

  return useMasonry({
    containerRef: gridRef,
    positioner,
    resizeObserver,
    items,
    itemKey: (item) => item.asset.path,
    itemHeightEstimate: layout.columnWidth + 40,
    height: viewport.height,
    scrollTop: viewport.scrollTop,
    isScrolling: false,
    render: AssetCard,
    overscanBy: 1.75
  })
}

export default function App() {
  const [settings, setSettings] = useState<AppSettings | null>(null)
  const [library, setLibrary] = useState<LibraryState>(emptyLibrary)
  const [page, setPage] = useState<Page>("library")
  const [category, setCategory] = useState("全部")
  const [kind, setKind] = useState<KindFilter>("all")
  const [pinnedOnly, setPinnedOnly] = useState(false)
  const [minimumRating, setMinimumRating] = useState(0)
  const [tagFilter, setTagFilter] = useState("")
  const thumbnailPreviewFrame = useRef(0)
  const pendingThumbnailSize = useRef(144)
  const [sortMode, setSortMode] = useState<SortMode>("recent")
  const [search, setSearch] = useState("")
  const [debouncedSearch, setDebouncedSearch] = useState("")
  const [selected, setSelected] = useState<string[]>([])
  const [lastSelected, setLastSelected] = useState("")
  const [systemDark, setSystemDark] = useState(false)
  const [busy, setBusy] = useState(false)
  const [alwaysOnTop, setAlwaysOnTop] = useState(false)
  const [windowMaximized, setWindowMaximized] = useState(false)
  const themeTitles: Record<ThemeMode, string> = { system: "跟随系统", light: "浅色", dark: "深色" }
  const themeShortTitles: Record<ThemeMode, string> = { system: "系统", light: "亮色", dark: "暗色" }
  const [namingMode, setNamingMode] = useState<"selected" | "all">("selected")
  const [separator, setSeparator] = useState("-")
  const [numberPad, setNumberPad] = useState(2)
  const [textFormat, setTextFormat] = useState("保持原样")
  const [noSpace, setNoSpace] = useState(false)
  const [namingStatus, setNamingStatus] = useState("尚未读取 Adobe 文档")
  const defaultRules = (): NamingRule[] => [
    { id: crypto.randomUUID(), type: "自定义文本", value: "春促" },
    { id: crypto.randomUUID(), type: "自定义文本", value: "广告素材" },
    { id: crypto.randomUUID(), type: "尺寸 (WxH)", value: "" },
    { id: crypto.randomUUID(), type: "数字顺位", value: "" }
  ]
  const [namingRules, setNamingRules] = useState<NamingRule[]>(defaultRules)
  const namingSettingsHydrated = useRef(false)
  const [draggedRuleId, setDraggedRuleId] = useState("")
  const [ruleDropTarget, setRuleDropTarget] = useState<RuleDropTarget | null>(null)
  const [languageScan, setLanguageScan] = useState<LanguageScanData | null>(null)
  const [languageApp, setLanguageApp] = useState<"PS" | "AI">("PS")
  const namingApp=languageApp
  const [commerceMode,setCommerceMode]=useState<WorkbenchMode>("naming")
  const [namingRevision,setNamingRevision]=useState(0)
  const [namingDocument,setNamingDocument]=useState("")
  const [namingDocumentContext,setNamingDocumentContext]=useState<{documentId:number;path:string;document:string}|null>(null)
  useEffect(()=>{setNamingDocument("");setNamingDocumentContext(null)},[languageApp])
  const [tagBusy,setTagBusy]=useState(false)
  const languageAppChosen = useRef(false)
  useEffect(()=>{
    let active=true
    void window.nivo.translation.loadPreferences().then(preferences=>{
      if(active&&!languageAppChosen.current&&(preferences.app==="AI"||preferences.app==="PS"))setLanguageApp(preferences.app)
    }).catch(()=>{})
    return()=>{active=false}
  },[])
  const [versionBusy, setVersionBusy] = useState(false)
  const [previewVersion, setPreviewVersion] = useState(0)
  const [previewScopeKeys, setPreviewScopeKeys] = useState<string[] | null>(null)
  const [previewScopeQuery, setPreviewScopeQuery] = useState("")
  const previewScopes = useMemo(() => [...new Map(Object.values(languageScan?.dimensions || {}).flatMap(dimension => Object.values(dimension.artboardEntriesByToken).flat()).map(entry => [entry.key, entry])).values()], [languageScan])
  useEffect(() => {setPreviewScopeKeys(null)}, [languageApp, languageScan?.documentId])
  const [languageStatus, setLanguageStatus] = useState("尚未扫描当前 Photoshop 文档")
  const [languageManagerOpen, setLanguageManagerOpen] = useState(false)
  const [languageManagerDrafts, setLanguageManagerDrafts] = useState<LanguagePreset[]>([])
  const [languageManagerSelectedId, setLanguageManagerSelectedId] = useState("")
  const [languageManagerError, setLanguageManagerError] = useState("")
  const [languageManagerSaving, setLanguageManagerSaving] = useState(false)
  const [languageManagerTokenTexts, setLanguageManagerTokenTexts] = useState<Record<string, string>>({})
  const [appDialog, setAppDialog] = useState<AppDialogState | null>(null)
  const [dialogValue, setDialogValue] = useState("")
  const [extractDialog, setExtractDialog] = useState<ExtractDialogState | null>(null)
  const [colorDialog, setColorDialog] = useState<ColorDialogState | null>(null)
  const [extracting, setExtracting] = useState(false)
  const [checkingUpdate, setCheckingUpdate] = useState(false)
  const [updateProgress, setUpdateProgress] = useState<UpdateDownloadProgress | null>(null)
  const [availableUpdate, setAvailableUpdate] = useState<UpdateInfo | null>(null)
  const [automaticUpdateReminder, setAutomaticUpdateReminder] = useState(false)
  const [updateDownloading, setUpdateDownloading] = useState(false)
  const [updateCancelling, setUpdateCancelling] = useState(false)
  const updateCancelRequested = useRef(false)
  const [transferProgress, setTransferProgress] = useState<LibraryTransferProgress | null>(null)
  const [transferPackage, setTransferPackage] = useState<LibraryPackageManifest | null>(null)
  const [transferRunning, setTransferRunning] = useState(false)
  const [transferCancelling, setTransferCancelling] = useState(false)
  const [transferMessage, setTransferMessage] = useState("")

  const [settingsDialogOpen, setSettingsDialogOpen] = useState(false)
  const [settingsSection, setSettingsSection] = useState<SettingsSection>("about")
  const [appVersion, setAppVersion] = useState("")
  const [startupSettings, setStartupSettings] = useState<StartupSettings>({ supported: true, enabled: false, openAtLogin: false })
  const [startupSaving, setStartupSaving] = useState(false)
  const [startupMessage, setStartupMessage] = useState("")
  const [startupError, setStartupError] = useState("")
  const [draggedCategory, setDraggedCategory] = useState("")
  const [categoryDropTarget, setCategoryDropTarget] = useState<{ category: string; edge: CategoryDropEdge } | null>(null)
  const [assetDropTarget, setAssetDropTarget] = useState("")
  const [assetDropAction, setAssetDropAction] = useState<"move" | "import">("move")
  const [collapsedCategories, setCollapsedCategories] = useState<Set<string>>(() => new Set())
  const [moveMenuOpen, setMoveMenuOpen] = useState(false)
  const [importConflictDialog, setImportConflictDialog] = useState<ImportConflictDialogState | null>(null)
  const [technicalMetadata, setTechnicalMetadata] = useState<AssetTechnicalMetadata | null>(null)
  const [assetTagDraft, setAssetTagDraft] = useState("")
  const technicalMetadataCache = useRef(new Map<string, AssetTechnicalMetadata>())
  const [contextMenu, setContextMenu] = useState<null | {
    kind: "asset" | "category" | "pool"
    x: number
    y: number
    category?: string
    paths?: string[]
    primaryPath?: string
  }>(null)
  const internalAssetDrag = useRef(false)
  const internalDraggedPaths = useRef<string[]>([])
  const externalNativeDragStarted = useRef(false)
  const assetPointerDragCleanup = useRef<(() => void) | null>(null)
  useEffect(() => () => assetPointerDragCleanup.current?.(), [])
  const masonryRef = useRef<HTMLDivElement>(null)
  const marqueeDrag = useRef<null | {
    pointerId: number
    startX: number
    startY: number
    basePaths: string[]
  }>(null)
  const [marquee, setMarquee] = useState<null | { left: number; top: number; width: number; height: number }>(null)

  const previewThumbnailSize = useCallback((value: number) => {
    pendingThumbnailSize.current = normalizeThumbnailSize(value)
    if (thumbnailPreviewFrame.current) return
    thumbnailPreviewFrame.current = window.requestAnimationFrame(() => {
      thumbnailPreviewFrame.current = 0
      const thumbnailSize = pendingThumbnailSize.current
      setSettings((current) => current && current.thumbnailSize !== thumbnailSize
        ? { ...current, thumbnailSize }
        : current)
    })
  }, [])

  const commitThumbnailSize = useCallback((value: number) => {
    const thumbnailSize = normalizeThumbnailSize(value)
    pendingThumbnailSize.current = thumbnailSize
    if (thumbnailPreviewFrame.current) {
      window.cancelAnimationFrame(thumbnailPreviewFrame.current)
      thumbnailPreviewFrame.current = 0
    }
    setSettings((current) => current && current.thumbnailSize !== thumbnailSize
      ? { ...current, thumbnailSize }
      : current)
    void window.nivo.settings.update({ thumbnailSize })
  }, [])

  useEffect(() => () => {
    if (thumbnailPreviewFrame.current) window.cancelAnimationFrame(thumbnailPreviewFrame.current)
  }, [])

  useEffect(() => {
    if (!contextMenu) return
    const close = () => { setContextMenu(null); setMoveMenuOpen(false) }
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") close() }
    window.addEventListener("pointerdown", close)
    window.addEventListener("blur", close)
    window.addEventListener("keydown", escape)
    return () => {
      window.removeEventListener("pointerdown", close)
      window.removeEventListener("blur", close)
      window.removeEventListener("keydown", escape)
    }
  }, [contextMenu])

  const effectiveTheme = settings?.themeMode === "system" ? (systemDark ? "dark" : "light") : settings?.themeMode ?? "light"
  const selectedAsset = library.assets.find((asset) => asset.path === selected.at(-1))
  const availableAssetTags = useMemo(() => [...new Set(library.assets.flatMap((asset) => asset.tags))]
    .sort((a, b) => a.localeCompare(b, "zh-Hans-CN")), [library.assets])

  useEffect(() => {
    setAssetTagDraft("")
  }, [selectedAsset?.path])

  useEffect(() => {
    if (!selectedAsset) return
    const closeCompactInspector = (event: KeyboardEvent) => {
      if (event.key === "Escape" && window.matchMedia("(max-width: 1100px)").matches) {
        setSelected([])
        setLastSelected("")
      }
    }
    window.addEventListener("keydown", closeCompactInspector)
    return () => window.removeEventListener("keydown", closeCompactInspector)
  }, [selectedAsset?.path])

  useEffect(() => {
    if (tagFilter && !availableAssetTags.includes(tagFilter)) setTagFilter("")
  }, [availableAssetTags, tagFilter])

  useEffect(() => {
    let cancelled = false
    if (!selectedAsset || (selectedAsset.kind !== "video" && selectedAsset.extension !== ".gif")) {
      setTechnicalMetadata(null)
      return () => { cancelled = true }
    }
    const key = `${selectedAsset.path}|${selectedAsset.size}|${selectedAsset.modifiedAt}`
    const cached = technicalMetadataCache.current.get(key)
    if (cached) {
      setTechnicalMetadata(cached)
      return () => { cancelled = true }
    }
    setTechnicalMetadata(null)
    void window.nivo.backend.request<AssetTechnicalMetadata>({ method: "asset.inspect", params: { path: selectedAsset.path } })
      .then((metadata) => {
        if (cancelled) return
        technicalMetadataCache.current.set(key, metadata)
        setTechnicalMetadata(metadata)
      })
      .catch((reason) => {
        if (!cancelled) setTechnicalMetadata({ decodeWarning: cleanDialogMessage(reason) })
      })
    return () => { cancelled = true }
  }, [selectedAsset?.path, selectedAsset?.size, selectedAsset?.modifiedAt, selectedAsset?.kind, selectedAsset?.extension])

  const visibleAssets = useMemo(() => {
    const query = debouncedSearch.trim().toLocaleLowerCase()
    const filtered = library.assets.filter((asset) => {
      if (!categoryIncludes(category, asset.category)) return false
      if (kind !== "all" && asset.kind !== kind) return false
      if (pinnedOnly && !asset.pinned) return false
      if (minimumRating && asset.rating < minimumRating) return false
      if (tagFilter && !asset.tags.includes(tagFilter)) return false
      return !query || [
        asset.name,
        asset.stem,
        asset.extension,
        asset.category,
        asset.kind,
        asset.tags.join(" "),
        asset.source?.pageTitle ?? "",
        asset.source?.pageUrl ?? ""
      ].some((value) => value.toLocaleLowerCase().includes(query))
    })
    return [...filtered].sort((a, b) => {
      if (Number(b.pinned) !== Number(a.pinned)) return Number(b.pinned) - Number(a.pinned)
      if (sortMode === "name") return a.name.localeCompare(b.name, "zh-Hans-CN")
      if (sortMode === "size") return b.size - a.size
      return b.modifiedAt - a.modifiedAt
    })
  }, [library.assets, category, kind, pinnedOnly, minimumRating, tagFilter, sortMode, debouncedSearch])

  const visibleCategories = useMemo(() => library.categories.filter((item) => {
    let parent = categoryParent(item)
    while (parent) {
      if (collapsedCategories.has(parent)) return false
      parent = categoryParent(parent)
    }
    return true
  }), [library.categories, collapsedCategories])

  useEffect(() => {
    const selectAllAssets = (event: KeyboardEvent): void => {
      if (!isSelectAllShortcut(event)) return
      const target = event.target instanceof HTMLElement ? event.target : null
      if (target?.closest("input, textarea, [contenteditable='true'], [role='textbox']")) return
      const dialogOpen = settingsDialogOpen || Boolean(appDialog || extractDialog || colorDialog || importConflictDialog || languageManagerOpen)
      if (page !== "library" || dialogOpen) return
      event.preventDefault()
      window.getSelection()?.removeAllRanges()
      const paths = visibleAssets.map((asset) => asset.path)
      setSelected(paths)
      setLastSelected(paths.at(-1) || "")
    }
    window.addEventListener("keydown", selectAllAssets)
    return () => window.removeEventListener("keydown", selectAllAssets)
  }, [page, visibleAssets, settingsDialogOpen, appDialog, extractDialog, colorDialog, importConflictDialog, languageManagerOpen])

  const categoryParents = useMemo(() => new Set(library.categories.map(categoryParent).filter(Boolean)), [library.categories])

  const toggleCategory = (item: string): void => {
    setCollapsedCategories((current) => {
      const next = new Set(current)
      if (next.has(item)) next.delete(item); else next.add(item)
      return next
    })
  }

  const libraryStats = useMemo(() => {
    const byKind = library.assets.reduce((counts, asset) => {
      counts[asset.kind] = (counts[asset.kind] ?? 0) + 1
      return counts
    }, {} as Partial<Record<AssetKind, number>>)
    const totalSize = library.assets.reduce((sum, asset) => sum + asset.size, 0)
    return {
      byKind,
      totalSize,
      pinned: library.assets.filter((asset) => asset.pinned).length
    }
  }, [library.assets])
  const hasLibraryFilters = Boolean(search || category !== "全部" || kind !== "all" || pinnedOnly || minimumRating || tagFilter)

  useEffect(() => {
    const timeout = window.setTimeout(() => setDebouncedSearch(search), 150)
    return () => window.clearTimeout(timeout)
  }, [search])

  useEffect(() => {
    const visiblePaths = new Set(visibleAssets.map((asset) => asset.path))
    setSelected((current) => current.filter((path) => visiblePaths.has(path)))
    setLastSelected((current) => current && visiblePaths.has(current) ? current : "")
  }, [visibleAssets])

  async function run<T>(operation: () => Promise<T>): Promise<T | undefined> {
    setBusy(true)
    try {
      return await operation()
    } catch (reason) {
      showAlert("操作失败", cleanDialogMessage(reason))
      return undefined
    } finally {
      setBusy(false)
    }
  }

  function openColorDialog(asset?: AssetInfo): void {
    void window.nivo.window.ensureSize(1530, 880)
    const targetCategory = asset?.category || (category === "全部" ? "未分类" : category)
    const cmyk = asset?.color?.cmyk
    setColorDialog({
      path: asset?.kind === "color" ? asset.path : undefined,
      name: asset?.kind === "color" ? asset.stem : "",
      value: asset?.color?.value || "#D4A13A",
      note: asset?.color?.note || "",
      category: targetCategory,
      cmyk: { c: cmyk === undefined ? "" : String(cmyk.c), m: cmyk === undefined ? "" : String(cmyk.m), y: cmyk === undefined ? "" : String(cmyk.y), k: cmyk === undefined ? "" : String(cmyk.k), profile: cmyk?.profile || "" },
      standards: (asset?.color?.standards || []).map((item) => ({ ...item, id: crypto.randomUUID() }))
    })
  }

  async function saveColor(): Promise<void> {
    if (!colorDialog || !library.root) return
    const channels = [colorDialog.cmyk.c, colorDialog.cmyk.m, colorDialog.cmyk.y, colorDialog.cmyk.k]
    const hasCmyk = channels.some((value) => value.trim() !== "")
    if (hasCmyk && channels.some((value) => value.trim() === "" || !Number.isFinite(Number(value)) || Number(value) < 0 || Number(value) > 100)) {
      showAlert("CMYK 数值不完整", "请完整填写 C、M、Y、K 四个 0-100 的数值，或全部留空。")
      return
    }
    const next = await run(() => window.nivo.library.saveColor(library.root, {
      path: colorDialog.path,
      name: colorDialog.name,
      value: colorDialog.value,
      note: colorDialog.note,
      category: colorDialog.category,
      cmyk: hasCmyk ? { c: Number(channels[0]), m: Number(channels[1]), y: Number(channels[2]), k: Number(channels[3]), profile: colorDialog.cmyk.profile } : undefined,
      standards: colorDialog.standards.filter((item) => item.code.trim()).map(({ id: _id, ...item }) => item)
    }))
    if (!next) return
    setLibrary(next)
    setKind("color")
    setColorDialog(null)
  }

  async function refresh(root = settings?.libraryPath || library.root) {
    if (!root) return setLibrary(emptyLibrary)
    const next = await run(() => window.nivo.library.scan(root))
    if (next) setLibrary(next)
  }

  useEffect(() => window.nivo.library.onChanged(() => void refresh()), [settings?.libraryPath, library.root])

  useEffect(() => {
    const videos = library.assets.filter((asset) => asset.kind === "video")
    if (!videos.length) return
    let cancelled = false
    let index = 0
    let timer = 0
    const warmNext = () => {
      if (cancelled || index >= videos.length) return
      const asset = videos[index++]
      void loadAssetThumbnail(asset).finally(() => {
        if (!cancelled) timer = window.setTimeout(warmNext, 24)
      })
    }
    timer = window.setTimeout(warmNext, 500)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [library.root, library.assets])

  useEffect(() => window.nivo.updater.onProgress(setUpdateProgress), [])

  useEffect(() => {
    let active = true
    const timeout = window.setTimeout(() => {
      void (async () => {
        try {
          const reminder = await window.nivo.updater.reminderState()
          if (!active || reminder.suppressedUntilRestart) return
          const update = await window.nivo.updater.check()
          if (!active || !update.available) return
          setAutomaticUpdateReminder(true)
          setAvailableUpdate(update)
        } catch {
          // Automatic checks stay silent when the network or update service is unavailable.
        }
      })()
    }, 1000)
    return () => {
      active = false
      window.clearTimeout(timeout)
    }
  }, [])

  useEffect(() => window.nivo.library.onTransferProgress(setTransferProgress), [])

  useEffect(() => {
    if (!settingsDialogOpen || settingsSection !== "startup") return
    let active = true
    void window.nivo.startup.get().then((result) => {
      if (active) setStartupSettings(result)
    }).catch((reason) => {
      if (active) setStartupError(cleanDialogMessage(reason))
    })
    return () => { active = false }
  }, [settingsDialogOpen, settingsSection])

  async function toggleStartup() {
    if (!startupSettings.supported || startupSaving) return
    setStartupSaving(true)
    setStartupMessage("")
    setStartupError("")
    try {
      const result = await window.nivo.startup.set(!startupSettings.enabled)
      if (!result.ok) {
        setStartupError(result.error || "开机启动设置失败。")
        return
      }
      setStartupSettings(result)
      setStartupMessage(result.enabled ? "已开启开机启动。下次登录 Windows 后，Nivo Assets 会静默进入托盘。" : "已关闭开机启动。")
    } catch (reason) {
      setStartupError(cleanDialogMessage(reason))
    } finally {
      setStartupSaving(false)
    }
  }


  useEffect(() => {
    void (async () => {
      try {
        const [nextSettings, dark, version] = await Promise.all([
          window.nivo.settings.get(),
          window.nivo.system.darkMode(),
          window.nivo.system.version()
        ])
        setSettings(nextSettings)
        setSystemDark(dark)
        setAppVersion(version)
        const savedNaming = nextSettings.namingSettings
        setNamingMode(savedNaming.mode)
        setSeparator(savedNaming.separator)
        setNumberPad(savedNaming.numberPad)
        setTextFormat(savedNaming.textFormat)
        setNoSpace(savedNaming.noSpace)
        setNamingRules(savedNaming.rules.map((rule) => ({ ...rule, id: crypto.randomUUID() })))
        if (nextSettings.libraryPath) {
          try {
            setLibrary(await window.nivo.library.scan(nextSettings.libraryPath))
          } catch (reason) {
            showAlert("素材库读取失败", cleanDialogMessage(reason))
            setLibrary(emptyLibrary)
          }
        }
      } catch (reason) {
        showAlert("初始化失败", cleanDialogMessage(reason))
        setSettings({
          libraryPath: "",
          themeMode: "system",
          thumbnailSize: 144,
          transparentBgMode: "interface",
          languagePresets: [{
            id: "europe-five", name: "欧洲五语", mode: "groups",
            scopeMode: "unified",
            dimensions: [{ id: "language", name: "语种", tokens: ["EN", "ES", "IT", "FR", "DE"], mode: "groups" }]
          }],
          currentLanguagePresetId: "europe-five",
          namingSettings: {
            app: "AI", mode: "selected", separator: "-", numberPad: 2, textFormat: "保持原样", noSpace: false,
            rules: defaultRules().map(({ type, value }) => ({ type, value }))
          },
          migrationComplete: false
        })
      }
    })()
    return window.nivo.system.onThemeChanged(setSystemDark)
  }, [])

  useEffect(() => {
    if (!settings) return
    if (!namingSettingsHydrated.current) {
      namingSettingsHydrated.current = true
      return
    }
    void window.nivo.settings.update({
      namingSettings: {
        app: namingApp,
        mode: namingMode,
        separator,
        numberPad,
        textFormat,
        noSpace,
        rules: namingRules.map(({ type, value }) => ({ type, value }))
      }
    }).catch(() => undefined)
  }, [Boolean(settings), namingApp, namingMode, separator, numberPad, textFormat, noSpace, namingRules])

  useEffect(() => {
    document.documentElement.dataset.theme = effectiveTheme
    void window.nivo.window.setTitleBarTheme(effectiveTheme)
  }, [effectiveTheme])

  useEffect(() => {
    void window.nivo.window.isMaximized().then(setWindowMaximized)
    return window.nivo.window.onMaximizedChanged(setWindowMaximized)
  }, [])

  async function chooseLibrary() {
    const path = await window.nivo.library.choose()
    if (!path || !settings) return
    const nextSettings = await window.nivo.settings.update({ libraryPath: path })
    setSettings(nextSettings)
    setCategory("全部")
    setSelected([])
    await refresh(path)
  }

  async function changeTheme(themeMode: ThemeMode) {
    if (!settings) return
    setSettings(await window.nivo.settings.update({ themeMode }))
  }

  function cycleTheme() {
    if (!settings) return
    const modes: ThemeMode[] = ["system", "light", "dark"]
    const currentIndex = modes.indexOf(settings.themeMode)
    void changeTheme(modes[(currentIndex + 1) % modes.length])
  }

  async function checkForUpdate() {
    setCheckingUpdate(true)
    setAutomaticUpdateReminder(false)
    setUpdateProgress(null)
    try {
      const update = await window.nivo.updater.check()
      if (!update.available) {
        await requestAlert("当前已是最新版", `Nivo Assets v${update.currentVersion} 已经是最新版本。`)
        return
      }
      setAvailableUpdate(update)
    } catch (reason) {
      await requestAlert("检查更新失败", cleanDialogMessage(reason))
    } finally {
      setCheckingUpdate(false)
    }
  }

  async function startUpdateDownload() {
    if (!availableUpdate || updateDownloading) return
    updateCancelRequested.current = false
    setUpdateDownloading(true)
    setUpdateCancelling(false)
    setUpdateProgress({ status: "starting", downloaded: 0, total: 0, percent: 0, speed: 0 })
    try {
      await window.nivo.updater.install(availableUpdate)
      setAvailableUpdate(null)
      setUpdateProgress(null)
    } catch (reason) {
      if (!updateCancelRequested.current) {
        const error = cleanDialogMessage(reason)
        setUpdateProgress((current) => current?.status === "failed"
          ? current
          : { status: "failed", downloaded: current?.downloaded ?? 0, total: current?.total ?? 0, percent: current?.percent ?? 0, speed: 0, error })
      }
    } finally {
      if (updateCancelRequested.current) setUpdateProgress(null)
      setUpdateDownloading(false)
      setUpdateCancelling(false)
      updateCancelRequested.current = false
    }
  }

  async function cancelUpdateDownload() {
    if (automaticUpdateReminder && availableUpdate) {
      await window.nivo.updater.defer(availableUpdate.latestVersion).catch(() => undefined)
    }
    setAutomaticUpdateReminder(false)
    if (!updateDownloading) {
      setAvailableUpdate(null)
      setUpdateProgress(null)
      return
    }
    updateCancelRequested.current = true
    setUpdateCancelling(true)
    await window.nivo.updater.cancel().catch(() => false)
    setAvailableUpdate(null)
    setUpdateProgress(null)
  }

  function initialTransferProgress(operation: "export" | "import", status: LibraryTransferProgress["status"]): LibraryTransferProgress {
    return { operation, status, currentFile: "", processed: 0, total: 0, percent: 0, speed: 0 }
  }

  async function exportLibraryArchive() {
    if (!library.root || transferRunning) return
    setTransferMessage("")
    setTransferProgress(initialTransferProgress("export", "preparing"))
    setTransferRunning(true)
    try {
      const result = await window.nivo.library.exportPackage(library.root)
      if (!result) {
        setTransferProgress(null)
        return
      }
      setTransferMessage("素材库迁移包已保存至：" + result.path)
      setTransferProgress((current) => current?.status === "completed" ? current : {
        ...initialTransferProgress("export", "completed"),
        processed: result.manifest.totalBytes, total: result.manifest.totalBytes, percent: 100
      })
    } catch (reason) {
      const error = cleanDialogMessage(reason)
      setTransferProgress((current) => current?.status === "cancelled" || current?.status === "failed" ? current : {
        ...(current || initialTransferProgress("export", "failed")), status: "failed", error
      })
    } finally {
      setTransferRunning(false)
      setTransferCancelling(false)
    }
  }

  async function chooseLibraryArchive() {
    if (transferRunning) return
    try {
      const manifest = await window.nivo.library.inspectPackage()
      if (manifest) {
        setTransferPackage(manifest)
        setTransferMessage("")
      }
    } catch (reason) {
      await requestAlert("无法读取迁移包", cleanDialogMessage(reason))
    }
  }

  async function importLibraryArchive() {
    if (!transferPackage?.packagePath || transferRunning) return
    setTransferMessage("")
    setTransferProgress(initialTransferProgress("import", "validating"))
    setTransferRunning(true)
    try {
      const result = await window.nivo.library.importPackage(transferPackage.packagePath)
      if (!result) {
        setTransferProgress(null)
        return
      }
      const nextSettings = await window.nivo.settings.get()
      setSettings(nextSettings)
      setLibrary(await window.nivo.library.scan(result.path))
      setCategory("全部")
      setSelected([])
      setTransferPackage(null)
      setTransferMessage("已恢复 " + result.manifest.assetCount + " 个素材、" + result.manifest.categoryCount + " 个分类，并切换到新素材库。缩略图缓存将在浏览时自动重建。")
      setTransferProgress((current) => current?.status === "completed" ? current : {
        ...initialTransferProgress("import", "completed"),
        processed: result.manifest.totalBytes, total: result.manifest.totalBytes, percent: 100
      })
    } catch (reason) {
      const error = cleanDialogMessage(reason)
      setTransferProgress((current) => current?.status === "cancelled" || current?.status === "failed" ? current : {
        ...(current || initialTransferProgress("import", "failed")), status: "failed", error
      })
    } finally {
      setTransferRunning(false)
      setTransferCancelling(false)
    }
  }

  async function cancelLibraryTransferTask() {
    if (!transferRunning) {
      setTransferProgress(null)
      setTransferMessage("")
      return
    }
    setTransferCancelling(true)
    await window.nivo.library.cancelTransfer().catch(() => false)
  }

  function selectAsset(asset: AssetInfo, additive: boolean, range: boolean) {
    if (range && lastSelected) {
      const start = visibleAssets.findIndex((item) => item.path === lastSelected)
      const end = visibleAssets.findIndex((item) => item.path === asset.path)
      if (start >= 0 && end >= 0) {
        setSelected(visibleAssets.slice(Math.min(start, end), Math.max(start, end) + 1).map((item) => item.path))
        return
      }
    }
    setSelected((current) => additive
      ? current.includes(asset.path) ? current.filter((path) => path !== asset.path) : [...current, asset.path]
      : [asset.path])
    setLastSelected(asset.path)
  }

  async function updateLibrary(operation: () => Promise<LibraryState>) {
    const next = await run(operation)
    if (next) {
      setLibrary(next)
      setSelected((current) => current.filter((path) => next.assets.some((asset) => asset.path === path)))
    }
  }

  async function updateSelectedAssetMetadata(rating: number, tags: string[]) {
    if (!selectedAsset) return
    const next = await run(() => window.nivo.library.setMetadata(library.root, {
      path: selectedAsset.path,
      rating,
      tags
    }))
    if (next) setLibrary(next)
  }

  function addSelectedAssetTags() {
    if (!selectedAsset) return
    const additions = assetTagDraft.split(/[,，;；\n]/).map((tag) => tag.trim()).filter(Boolean)
    if (!additions.length) return
    const seen = new Set(selectedAsset.tags.map((tag) => tag.toLocaleLowerCase()))
    const tags = [...selectedAsset.tags]
    additions.forEach((tag) => {
      if (!seen.has(tag.toLocaleLowerCase())) {
        seen.add(tag.toLocaleLowerCase())
        tags.push(tag)
      }
    })
    setAssetTagDraft("")
    void updateSelectedAssetMetadata(selectedAsset.rating, tags)
  }

  function removeSelectedAssetTag(tag: string) {
    if (!selectedAsset) return
    void updateSelectedAssetMetadata(selectedAsset.rating, selectedAsset.tags.filter((item) => item !== tag))
  }

  function applyImportResult(result: Awaited<ReturnType<typeof window.nivo.library.commitImport>>) {
    setLibrary(result.state)
    setSelected((current) => current.filter((path) => result.state.assets.some((asset) => asset.path === path)))
    const pieces: string[] = []
    if (result.imported.length) pieces.push(`已导入 ${result.imported.length} 个`)
    if (result.skipped.length) pieces.push(`跳过 ${result.skipped.length} 个`)
    if (result.failures.length) pieces.push(`失败 ${result.failures.length} 个`)
    if (result.failures.length) {
      showAlert("部分素材导入失败", `导入结果：${pieces.join("，")}\n\n${cleanDialogMessage(result.failures[0].reason)}`)
    } else if (!result.imported.length && result.skipped.length) {
      showAlert("未导入素材", cleanDialogMessage(result.skipped[0].reason), "default")
    } else if (pieces.length) {
      showAlert("导入结果", pieces.join("，"), "default")
    }
  }

  async function commitPreparedImport(plan: ImportPlan, decisions: ImportDecision[]) {
    setImportConflictDialog(null)
    const result = await run(() => window.nivo.library.commitImport(library.root, plan, decisions))
    if (!result) return
    applyImportResult(result)
  }

  async function importFiles(paths?: string[], targetCategory?: string) {
    if (!library.root) return
    const destination = targetCategory || (category === "全部" ? "未分类" : category)
    const plan = await run(() => window.nivo.library.prepareImport(library.root, destination, paths))
    if (!plan) return
    const conflicts = plan.items.filter((item) => item.conflict)
    if (conflicts.length) {
      setImportConflictDialog({
        plan,
        decisions: Object.fromEntries(conflicts.map((item) => [item.sourcePath, "skip" as ImportDecisionAction]))
      })
      return
    }
    await commitPreparedImport(plan, [])
  }

  function openExtractDialog(app: "AI" | "PS") {
    if (!library.root) return
    setExtractDialog({
      app,
      name: "",
      category: category === "全部" ? "未分类" : category,
      status: app === "AI"
        ? "请先在 Illustrator 中选中要提取的对象。"
        : "将提取 Photoshop 当前活动图层并裁切透明边界。"
    })
  }

  async function executeExtract() {
    if (!extractDialog || !library.root || !extractDialog.name.trim()) return
    setExtracting(true)
    setExtractDialog({ ...extractDialog, status: `正在从 ${extractDialog.app === "AI" ? "Illustrator" : "Photoshop"} 提取素材…` })
    const targetDirectory = extractDialog.category === "未分类"
      ? library.root
      : `${library.root.replace(/[\\/]+$/, "")}\\${extractDialog.category}`
    try {
      const result = await window.nivo.backend.request<{ path: string; extension: string; kind: string }>({
        method: "adobe.extract",
        params: {
          app: extractDialog.app,
          libraryRoot: library.root,
          targetDirectory,
          name: extractDialog.name.trim()
        }
      })
      const next = await window.nivo.library.scan(library.root)
      setLibrary(next)
      setCategory(extractDialog.category)
      setSelected([result.path])
      setExtractDialog(null)
    } catch (reason) {
      const message = cleanDialogMessage(reason)
      setExtractDialog(null)
      showAlert("素材提取失败", message)
    } finally {
      setExtracting(false)
    }
  }

  async function createCategory(parent = "") {
    if (!library.root) return
    const parentLabel = parent ? categoryLabel(parent) : ""
    const name = await requestText(parent ? `在“${parentLabel}”中新建子分类` : "新建分类", "输入分类名称")
    if (!name?.trim()) return
    const target = parent ? parent + "/" + name.trim() : name.trim()
    await updateLibrary(() => window.nivo.library.move(library.root, { paths: [], category: target }))
    if (parent) setCollapsedCategories((current) => { const next = new Set(current); next.delete(parent); return next })
  }

  async function renameSelected(path = selectedAsset?.path || "") {
    const asset = library.assets.find((item) => item.path === path)
    if (!asset) return
    const name = await requestText("重命名素材", "输入新的素材名称", asset.stem)
    if (!name?.trim()) return
    await updateLibrary(() => window.nivo.library.rename(library.root, { path: asset.path, newName: name.trim() }))
  }

  async function deleteSelected(paths = selected) {
    if (!paths.length || !await requestConfirm("移到系统回收站", `确定将选中的 ${paths.length} 个素材移到系统回收站吗？`)) return
    await updateLibrary(() => window.nivo.library.remove(library.root, paths))
  }

  async function moveSelected(target: string, paths = selected) {
    if (!paths.length) return
    const movingPaths = paths.filter((path) => library.assets.find((asset) => asset.path === path)?.category !== target)
    if (!movingPaths.length) return
    const restoreMediaHandles = await releaseMediaHandles(movingPaths)
    const next = await run(() => window.nivo.library.move(library.root, { paths: movingPaths, category: target }))
    if (!next) return restoreMediaHandles()
    setLibrary(next)
    setSelected((current) => current.filter((path) => next.assets.some((asset) => asset.path === path)))
  }

  async function releaseMediaHandles(paths: string[]): Promise<() => void> {
    const affected = new Set(paths.map((path) => path.toLocaleLowerCase()))
    const released = [...document.querySelectorAll<HTMLMediaElement>("audio[data-asset-path], video[data-asset-path]")]
      .filter((media) => affected.has(media.dataset.assetPath?.toLocaleLowerCase() || ""))
      .map((media) => ({
        media,
        src: media.getAttribute("src"),
        sources: [...media.querySelectorAll("source")].map((source) => source.getAttribute("src")),
        currentTime: media.currentTime
      }))
    released.forEach(({ media }) => {
      media.pause()
      media.removeAttribute("src")
      media.querySelectorAll("source").forEach((source) => source.removeAttribute("src"))
      media.load()
    })
    await new Promise<void>((resolvePromise) => window.setTimeout(resolvePromise, 100))
    return () => released.forEach(({ media, src, sources, currentTime }) => {
      if (!media.isConnected) return
      if (src) media.setAttribute("src", src)
      media.querySelectorAll("source").forEach((source, index) => {
        const sourceUrl = sources[index]
        if (sourceUrl) source.setAttribute("src", sourceUrl)
      })
      media.addEventListener("loadedmetadata", () => {
        try { media.currentTime = currentTime } catch { /* Keep the restored source playable. */ }
      }, { once: true })
      media.load()
    })
  }

  function applyCategoryPathChange(next: LibraryState, sourceCategory: string, targetCategory: string) {
    const remap = (value: string) => categoryIncludes(sourceCategory, value)
      ? targetCategory + value.slice(sourceCategory.length)
      : value
    const selectedKeys = selected.flatMap((path) => {
      const asset = library.assets.find((item) => item.path === path)
      return asset ? [{ category: remap(asset.category), name: asset.name }] : []
    })
    setLibrary(next)
    setCategory((active) => remap(active))
    setCollapsedCategories((collapsed) => new Set([...collapsed].map(remap)))
    setSelected(selectedKeys.flatMap((key) => {
      const asset = next.assets.find((item) => item.category === key.category && item.name === key.name)
      return asset ? [asset.path] : []
    }))
  }

  async function renameLibraryCategory(current: string) {
    const name = await requestText("重命名分类", "输入新的分类名称", categoryLabel(current))
    if (!name?.trim() || name.trim() === categoryLabel(current)) return
    const parent = categoryParent(current)
    const renamed = parent ? parent + "/" + name.trim() : name.trim()
    const affectedPaths = library.assets
      .filter((asset) => categoryIncludes(current, asset.category))
      .map((asset) => asset.path)
    const restoreMediaHandles = await releaseMediaHandles(affectedPaths)
    const next = await run(() => window.nivo.library.renameCategory(library.root, current, name.trim()))
    if (!next) return restoreMediaHandles()
    applyCategoryPathChange(next, current, renamed)
  }

  async function deleteLibraryCategory(target: string) {
    const count = library.assets.filter((asset) => categoryIncludes(target, asset.category)).length
    const childCount = library.categories.filter((item) => item.startsWith(target + "/")).length
    const confirmed = await requestConfirm("释放素材并删除分类", `将分类“${categoryLabel(target)}”${childCount ? `及 ${childCount} 个子分类` : ""}中的 ${count} 个素材释放到“未分类”，重名素材会自动编号。确认全部移动成功后，空分类目录才会进入系统回收站。`)
    if (!confirmed) return
    const affectedPaths = library.assets
      .filter((asset) => categoryIncludes(target, asset.category))
      .map((asset) => asset.path)
    const restoreMediaHandles = await releaseMediaHandles(affectedPaths)
    const next = await run(() => window.nivo.library.removeCategory(library.root, target))
    if (!next) return restoreMediaHandles()
    setLibrary(next)
    setSelected([])
    if (categoryIncludes(target, category)) setCategory("全部")
  }

  async function moveLibraryCategory(source: string, target: string, edge: CategoryDropEdge) {
    if (!source || source === target) return
    let placement: ReturnType<typeof categoryMovePlacement>
    try {
      placement = categoryMovePlacement(library.categories, source, target, edge)
    } catch (reason) {
      showAlert("无法移动分类", "分类不能移动到自身或自身的子分类中。")
      return
    }
    const affectedPaths = placement.targetCategory === source ? [] : library.assets
      .filter((asset) => categoryIncludes(source, asset.category))
      .map((asset) => asset.path)
    const restoreMediaHandles = await releaseMediaHandles(affectedPaths)
    const next = await run(() => window.nivo.library.moveCategory(library.root, { source, targetParent: placement.targetParent, before: placement.before }))
    if (!next) return restoreMediaHandles()
    applyCategoryPathChange(next, source, placement.targetCategory)
    if (edge === "inside" && target !== "未分类") setCollapsedCategories((current) => {
      const updated = new Set(current)
      updated.delete(target)
      return updated
    })
  }

  function clearLibraryFilters() {
    setSearch("")
    setCategory("全部")
    setKind("all")
    setPinnedOnly(false)
    setMinimumRating(0)
    setTagFilter("")
  }

  function inferRules(names: string[]): NamingRule[] {
    if (!names.length || !separator) return [{ id: crypto.randomUUID(), type: "原画板名", value: "" }]
    const parts = names.map((name) => name.split(separator))
    const length = Math.min(...parts.map((item) => item.length))
    const inferred: NamingRule[] = []
    for (let index = 0; index < length; index++) {
      const values = parts.map((item) => item[index])
      const first = values[0]
      const allSame = values.every((value) => value === first)
      const dimensions = values.every((value) => /^\d+[xX*]\d+$/.test(value.trim()))
      const numbers = values.every((value) => /^\d+$/.test(value.trim()))
      inferred.push({
        id: crypto.randomUUID(),
        type: dimensions ? "尺寸 (WxH)" : numbers && !allSame ? "数字顺位" : "自定义文本",
        value: dimensions || (numbers && !allSame) ? "" : first
      })
    }
    return inferred.length ? inferred : [{ id: crypto.randomUUID(), type: "原画板名", value: "" }]
  }

  async function withNamingDocument<T>(action:(context:{documentId:number;path:string;document:string})=>Promise<T>,validate=false):Promise<T>{
    const context=await window.nivo.backend.request<{documentId:number;path:string;document:string}>({method:"multilingual.context",params:{app:namingApp}})
    if(validate&&namingDocumentContext&&(context.documentId!==namingDocumentContext.documentId||context.path!==namingDocumentContext.path))throw new Error("当前工程已切换，请重新读取画板后再命名。")
    setNamingDocument(context.document);setNamingDocumentContext(context)
    return action(context)
  }

  async function analyzeNames() {
    // The shared document context is checked again before applying the rules.
    setNamingStatus("正在读取 Adobe 画板名称…")
    const result = await run(() => withNamingDocument(() => window.nivo.backend.request<{ names: string[]; count: number }>({
      method: "adobe.readNames",
      params: { app: namingApp, mode: namingMode }
    })))
    if (!result) return setNamingStatus("读取失败，请确认 Adobe 已启动且权限一致")
    setNamingRules(inferRules(result.names))
    setNamingStatus(`已读取 ${result.count} 个画板并生成规则`)
  }

  async function executeRename() {
    if (!namingRules.length) {
      const message = "请至少添加一条命名规则后再执行。"
      setNamingStatus(message)
      showAlert("无法执行画板命名", message)
      return
    }
    setNamingStatus("正在批量重命名…")
    const result = await run(() => withNamingDocument(expectedDocument => window.nivo.backend.request<{ count: number; unchanged: number }>({
      method: "adobe.rename",
      params: {
        app: namingApp, mode: namingMode, separator, pad: numberPad,expectedDocument,
        format: textFormat, noSpace, rules: namingRules.map(({ type, value }) => ({ type, value }))
      }
    }),true))
    if (!result) {
      setNamingStatus("重命名失败")
      return
    }
    const application = namingApp === "AI" ? "Illustrator" : "Photoshop"
    if (result.count > 0 || result.unchanged > 0) {
      const message = result.count > 0
        ? `${application} 已重命名 ${result.count} 个画板。${result.unchanged ? ` 另有 ${result.unchanged} 个名称未变化。` : ""}`
        : `${application} 中的 ${result.unchanged} 个目标画板名称已符合规则，无需修改。`
      setNamingStatus(message)
      if (result.count > 0) { setNamingRevision(value=>value+1);setLanguageScan(null) }
      showAlert("画板命名完成", message, "success")
    } else {
      const message = "没有找到符合当前执行范围的画板，请检查选择范围和命名规则。"
      setNamingStatus(message)
      showAlert("没有需要命名的画板", message, "default")
    }
  }

  const currentPreset = settings?.languagePresets.find((preset) => preset.id === settings.currentLanguagePresetId) ?? settings?.languagePresets[0]
  const languageManagerPreset = languageManagerDrafts.find((preset) => preset.id === languageManagerSelectedId) ?? languageManagerDrafts[0]

  function requestText(title: string, message: string, initial = "", multiline = false): Promise<string | null> {
    setDialogValue(initial)
    return new Promise((resolve) => setAppDialog({
      kind: "input", title, message: cleanDialogMessage(message), initial, multiline,
      resolve: (value) => resolve(typeof value === "string" ? value : null)
    }))
  }

  function requestConfirm(title: string, message: string): Promise<boolean> {
    return new Promise((resolve) => setAppDialog({
      kind: "confirm", title, message: cleanDialogMessage(message),
      resolve: (value) => resolve(value === true)
    }))
  }

  function requestAlert(title: string, message: string): Promise<void> {
    return new Promise((resolve) => setAppDialog({
      kind: "alert", title, message: cleanDialogMessage(message),
      resolve: () => resolve()
    }))
  }

  function showAlert(title: string, message: string, tone: AppDialogState["tone"] = "error") {
    setAppDialog({
      kind: "alert", tone, title, message: cleanDialogMessage(message),
      resolve: () => {}
    })
  }

  function closeDialog(value: string | boolean | null) {
    appDialog?.resolve(value)
    setAppDialog(null)
  }

  async function saveLanguageSettings(languagePresets: LanguagePreset[], currentLanguagePresetId: string) {
    setSettings(await window.nivo.settings.update({ languagePresets, currentLanguagePresetId }))
    setLanguageScan(null)
    setLanguageStatus("预设已更新，请重新扫描当前 PSD")
  }

  const dimensionTextKey = (presetId: string, dimensionId: string) => `${presetId}:${dimensionId}`
  const presetTokenCount = (preset: LanguagePreset): number => preset.dimensions.reduce((sum, dimension) => sum + dimension.tokens.length, 0)
  const dimensionMode = (preset: LanguagePreset, dimension: QuickSwitchDimension): LanguagePresetMode => (
    preset.scopeMode === "individual" ? dimension.mode ?? preset.mode : preset.mode
  )

  function openLanguagePresetManager() {
    if (!settings) return
    const drafts = settings.languagePresets.map((preset) => ({
      ...preset,
      dimensions: preset.dimensions.map((dimension) => ({ ...dimension, tokens: [...dimension.tokens] }))
    }))
    setLanguageManagerDrafts(drafts)
    setLanguageManagerSelectedId(settings.currentLanguagePresetId || drafts[0]?.id || "")
    setLanguageManagerTokenTexts(Object.fromEntries(drafts.flatMap((preset) => preset.dimensions.map((dimension) => [
      dimensionTextKey(preset.id, dimension.id), dimension.tokens.join(" / ")
    ]))))
    setLanguageManagerError("")
    setLanguageManagerOpen(true)
  }

  async function closeLanguagePresetManager() {
    if (!settings || languageManagerSaving) return
    const tokenTextChanged = languageManagerDrafts.some((preset) => preset.dimensions.some((dimension) => (
      languageManagerTokenTexts[dimensionTextKey(preset.id, dimension.id)] ?? dimension.tokens.join(" / ")
    ) !== dimension.tokens.join(" / ")))
    const changed = JSON.stringify(languageManagerDrafts) !== JSON.stringify(settings.languagePresets)
      || tokenTextChanged
      || languageManagerSelectedId !== settings.currentLanguagePresetId
    if (changed && !await requestConfirm("放弃预设修改", "当前修改尚未保存，确定关闭预设管理吗？")) return
    setLanguageManagerOpen(false)
  }

  function updateManagedLanguagePreset(patch: Partial<LanguagePreset>) {
    if (!languageManagerPreset) return
    setLanguageManagerDrafts((presets) => presets.map((preset) => preset.id === languageManagerPreset.id ? { ...preset, ...patch } : preset))
    setLanguageManagerError("")
  }

  function updateManagedDimension(dimensionId: string, patch: Partial<QuickSwitchDimension>) {
    if (!languageManagerPreset) return
    updateManagedLanguagePreset({
      dimensions: languageManagerPreset.dimensions.map((dimension) => dimension.id === dimensionId ? { ...dimension, ...patch } : dimension)
    })
  }

  function addManagedDimension() {
    if (!languageManagerPreset) return
    const dimension: QuickSwitchDimension = {
      id: "dimension-" + Date.now() + "-" + crypto.randomUUID(),
      name: languageManagerPreset.dimensions.length ? "型号" : "语种",
      tokens: [languageManagerPreset.dimensions.length ? "型号 A" : "EN"],
      mode: languageManagerPreset.mode
    }
    updateManagedLanguagePreset({ dimensions: [...languageManagerPreset.dimensions, dimension] })
    setLanguageManagerTokenTexts((values) => ({
      ...values,
      [dimensionTextKey(languageManagerPreset.id, dimension.id)]: dimension.tokens.join(" / ")
    }))
  }

  function removeManagedDimension(dimensionId: string) {
    if (!languageManagerPreset || languageManagerPreset.dimensions.length <= 1) return
    updateManagedLanguagePreset({ dimensions: languageManagerPreset.dimensions.filter((dimension) => dimension.id !== dimensionId) })
    setLanguageManagerTokenTexts((values) => {
      const next = { ...values }
      delete next[dimensionTextKey(languageManagerPreset.id, dimensionId)]
      return next
    })
  }

  function createManagedLanguagePreset() {
    const source = languageManagerPreset ?? currentPreset
    const preset: LanguagePreset = {
      id: "ps-" + Date.now() + "-" + crypto.randomUUID(),
      name: "新快速切换预设",
      mode: source?.mode ?? "groups",
      scopeMode: source?.scopeMode ?? "unified",
      dimensions: [{ id: "language-" + crypto.randomUUID(), name: "语种", tokens: ["EN"], mode: source?.mode ?? "groups" }]
    }
    setLanguageManagerDrafts((presets) => [...presets, preset])
    setLanguageManagerTokenTexts((values) => ({ ...values, [dimensionTextKey(preset.id, preset.dimensions[0].id)]: "EN" }))
    setLanguageManagerSelectedId(preset.id)
    setLanguageManagerError("")
  }

  function copyManagedLanguagePreset() {
    if (!languageManagerPreset) return
    const newId = "ps-" + Date.now() + "-" + crypto.randomUUID()
    const preset: LanguagePreset = {
      ...languageManagerPreset,
      id: newId,
      name: languageManagerPreset.name + " 副本",
      dimensions: languageManagerPreset.dimensions.map((dimension) => ({
        ...dimension,
        id: dimension.id + "-copy-" + crypto.randomUUID(),
        tokens: parseLanguageTokens(languageManagerTokenTexts[dimensionTextKey(languageManagerPreset.id, dimension.id)] ?? dimension.tokens.join(" / "))
      }))
    }
    setLanguageManagerDrafts((presets) => [...presets, preset])
    setLanguageManagerTokenTexts((values) => ({
      ...values,
      ...Object.fromEntries(preset.dimensions.map((dimension) => [dimensionTextKey(newId, dimension.id), dimension.tokens.join(" / ")]))
    }))
    setLanguageManagerSelectedId(preset.id)
    setLanguageManagerError("")
  }

  async function deleteManagedLanguagePreset() {
    if (!languageManagerPreset) return
    if (languageManagerDrafts.length <= 1) {
      setLanguageManagerError("至少需要保留一套快速切换预设")
      return
    }
    if (!await requestConfirm("删除快速切换预设", "确定删除预设“" + languageManagerPreset.name + "”吗？")) return
    const index = languageManagerDrafts.findIndex((preset) => preset.id === languageManagerPreset.id)
    const next = languageManagerDrafts[index + 1] ?? languageManagerDrafts[index - 1]
    setLanguageManagerDrafts((presets) => presets.filter((preset) => preset.id !== languageManagerPreset.id))
    setLanguageManagerTokenTexts((values) => {
      const nextValues = { ...values }
      languageManagerPreset.dimensions.forEach((dimension) => delete nextValues[dimensionTextKey(languageManagerPreset.id, dimension.id)])
      return nextValues
    })
    setLanguageManagerSelectedId(next?.id ?? "")
    setLanguageManagerError("")
  }

  async function saveManagedLanguagePresets() {
    if (!settings || !languageManagerPreset) return
    const names = new Set<string>()
    const normalized: LanguagePreset[] = []
    for (const preset of languageManagerDrafts) {
      const name = preset.name.trim()
      if (!name) {
        setLanguageManagerSelectedId(preset.id)
        setLanguageManagerError("预设名称不能为空")
        return
      }
      const nameKey = name.toLocaleLowerCase()
      if (names.has(nameKey)) {
        setLanguageManagerSelectedId(preset.id)
        setLanguageManagerError("预设名称不能重复")
        return
      }
      names.add(nameKey)
      if (!preset.dimensions.length) {
        setLanguageManagerSelectedId(preset.id)
        setLanguageManagerError("每套预设至少需要一个分类")
        return
      }
      const dimensionNames = new Set<string>()
      const allTokens = new Set<string>()
      const dimensions: QuickSwitchDimension[] = []
      for (const dimension of preset.dimensions) {
        const dimensionName = dimension.name.trim()
        const dimensionNameKey = dimensionName.toLocaleLowerCase()
        if (!dimensionName || dimensionNames.has(dimensionNameKey)) {
          setLanguageManagerSelectedId(preset.id)
          setLanguageManagerError(dimensionName ? "同一预设内的分类名称不能重复" : "分类名称不能为空")
          return
        }
        dimensionNames.add(dimensionNameKey)
        const tokens = parseLanguageTokens(languageManagerTokenTexts[dimensionTextKey(preset.id, dimension.id)] ?? dimension.tokens.join(" / "))
        if (!tokens.length) {
          setLanguageManagerSelectedId(preset.id)
          setLanguageManagerError(`“${dimensionName}”至少需要一个识别词条`)
          return
        }
        for (const token of tokens) {
          const tokenKey = token.toLocaleLowerCase()
          if (allTokens.has(tokenKey)) {
            setLanguageManagerSelectedId(preset.id)
            setLanguageManagerError(`词条“${token}”不能同时出现在多个分类中`)
            return
          }
          allTokens.add(tokenKey)
        }
        dimensions.push({ ...dimension, name: dimensionName, tokens })
      }
      normalized.push({ ...preset, name, dimensions })
    }
    setLanguageManagerSaving(true)
    setLanguageManagerError("")
    try {
      await saveLanguageSettings(normalized, languageManagerSelectedId)
      setLanguageManagerOpen(false)
    } catch (reason) {
      setLanguageManagerError(cleanDialogMessage(reason))
    } finally {
      setLanguageManagerSaving(false)
    }
  }

  async function handleVersionsGenerated(languages: string[], app: "PS" | "AI") {
        languageAppChosen.current=true;setLanguageApp(app);setLanguageScan(null)
        const latest = await window.nivo.settings.get()
        let preset = latest.languagePresets.find((p) => p.id === latest.currentLanguagePresetId) || latest.languagePresets[0]
        if (!preset) throw new Error("请先建立快速切换预设。")
        const dimension = preset.dimensions.find((d) => /语种|语言|language/i.test(d.name)) || preset.dimensions.find((d) => d.tokens.includes("EN"))
        const merged = dimension
          ? {...dimension, mode: "groups" as const, tokens: [...new Map([...dimension.tokens, ...languages].map((code) => [code.toUpperCase(), code])).values()]}
          : {id: "multilingual-language", name: "语种", tokens: [...new Set(["EN", ...languages])], mode: "groups" as const}
        const others = new Set(preset.dimensions.filter((d) => d.id !== merged.id).flatMap((d) => d.tokens.map((token) => token.toUpperCase())))
        if (languages.some((code) => others.has(code.toUpperCase()))) throw new Error("新增语种与其他分类词条重复，请调整预设后扫描。")
        const preservedDimensions = preset.dimensions.map((d) => ({...d, mode: dimensionMode(preset, d)}))
        preset = {...preset, scopeMode: "individual", dimensions: dimension ? preservedDimensions.map((d) => d.id === merged.id ? merged : d) : [...preservedDimensions, merged]}
        setSettings(await window.nivo.settings.update({languagePresets: latest.languagePresets.map((p) => p.id === preset.id ? preset : p)}))
        const refreshed = await window.nivo.backend.request<LanguageScanData>({method: app === "AI" ? "illustrator.scanQuickSwitch" : "photoshop.scanQuickSwitch", params: {dimensions: preset.dimensions.map((d) => ({...d, mode: dimensionMode(preset, d)})), mode: preset.mode}})
        setLanguageScan(refreshed); setLanguageStatus("多语种处理完成，快速切换已刷新")

  }

  async function scanLanguages() {
    if (!currentPreset) return
    setLanguageStatus(`正在扫描 ${languageApp === "AI" ? "Illustrator" : "Photoshop"} 文档…`)
    const result = await run(() => window.nivo.backend.request<LanguageScanData>({
      method: languageApp === "AI" ? "illustrator.scanQuickSwitch" : "photoshop.scanQuickSwitch",
      params: {
        dimensions: currentPreset.dimensions.map((dimension) => ({
          ...dimension,
          mode: dimensionMode(currentPreset, dimension)
        })),
        mode: currentPreset.mode
      }
    }))
    if (!result) return setLanguageStatus(`扫描失败，请确认 ${languageApp === "AI" ? "Illustrator" : "Photoshop"} 已启动且权限一致`)
    setLanguageScan(result)
    const matched = Object.values(result.dimensions).reduce((total, dimension) => total + Object.values(dimension.counts).reduce((sum, count) => sum + count, 0), 0)
    setLanguageStatus(result.duplicateCount
      ? `扫描完成：识别 ${matched} 个对象，发现 ${result.duplicateCount} 个重复项`
      : `扫描完成：识别 ${matched} 个对象`)
  }

  async function changeLanguageApp(app: "PS" | "AI") {
    languageAppChosen.current=true;setLanguageApp(app);setLanguageScan(null);setLanguageStatus("应用已切换，请重新扫描")
    try {
      const preferences=await window.nivo.translation.loadPreferences()
      await window.nivo.translation.savePreferences({...preferences,app})
    } catch {setLanguageStatus("应用已切换；偏好保存失败，下次打开可能需要重新选择")}
  }

  async function switchLanguage(dimensionId: string, target: string) {
    if (!languageScan) return
    const dimension = languageScan.dimensions[dimensionId]
    setLanguageStatus(`正在切换${dimension?.name || "分类"}至 ${target}…`)
    const result = await run(() => window.nivo.backend.request<{ dimensionId: string; current: string; changed: number; affectedIds?: number[] }>({
      method: languageApp === "AI" ? "illustrator.switchQuickSwitch" : "photoshop.switchQuickSwitch",
      params: { dimensionId, target, scanData: languageScan, ...(previewScopeKeys === null ? {} : {scopeKeys: previewScopeKeys}) }
    }))
    if (!result) return setLanguageStatus("切换失败，图层结构可能已变化，请重新扫描")
    setLanguageScan({
      ...languageScan,
      dimensions: {
        ...languageScan.dimensions,
        [dimensionId]: applySwitch(dimension, target, result.affectedIds)
      }
    })
    setPreviewVersion(value => value + 1)
    const dimensionName = dimension?.name || "分类"
    const message = result.changed > 0
      ? `已将${dimensionName}切换至 ${result.current}，共更新 ${result.changed} 个对象。`
      : `当前${dimensionName}已经显示 ${result.current}，没有需要更新的对象。`
    setLanguageStatus(message)
  }


  const handleCardOpen = useCallback((item: AssetInfo) => {
    if (item.kind === "color") openColorDialog(item)
    else void window.nivo.library.open(item.path)
  }, [category, library.root])

  const handleAssetDragStart = useCallback((asset: AssetInfo, event: DragEvent<HTMLElement>) => {
    event.preventDefault()
    event.stopPropagation()
    assetPointerDragCleanup.current?.()
    const selectedAssets = library.assets.filter((item) => selected.includes(item.path))
    const draggedAssets = selected.includes(asset.path) ? selectedAssets : [asset]
    const paths = draggedAssets.map((item) => item.path)
    if (!paths.length) return
    if (!selected.includes(asset.path)) {
      setSelected([asset.path])
      setLastSelected(asset.path)
    }
    internalAssetDrag.current = true
    internalDraggedPaths.current = paths
    externalNativeDragStarted.current = false
    assetPointerDragCleanup.current = beginAssetPointerDrag({
      x: event.clientX, y: event.clientY, count: paths.length,
      onTarget: (target) => { setAssetDropTarget(target); setAssetDropAction("move") },
      onDrop: (target) => { void moveSelected(target, paths) },
      onExternal: () => { void window.nivo.library.startDrag(paths).catch((error) => showAlert("拖出素材失败", String(error))) },
      onEnd: () => {
        internalAssetDrag.current = false
        internalDraggedPaths.current = []
        externalNativeDragStarted.current = false
        setAssetDropTarget("")
      }
    })
  }, [library, selected])

  const handleAssetDragEnd = useCallback(() => {
    internalAssetDrag.current = false
    internalDraggedPaths.current = []
    externalNativeDragStarted.current = false
    setAssetDropTarget("")
  }, [])

  const handleAssetContextMenu = useCallback((asset: AssetInfo, event: ReactMouseEvent<HTMLElement>) => {
    event.preventDefault()
    event.stopPropagation()
    const paths = selected.includes(asset.path) ? selected : [asset.path]
    if (!selected.includes(asset.path)) {
      setSelected([asset.path])
      setLastSelected(asset.path)
    }
    setContextMenu({
      kind: "asset",
      x: Math.max(8, Math.min(event.clientX, window.innerWidth - 230)),
      y: Math.max(8, Math.min(event.clientY, window.innerHeight - 520)),
      paths,
      primaryPath: asset.path
    })
    setMoveMenuOpen(false)
  }, [selected])

  function beginMarqueeSelection(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || !event.isPrimary) return
    const target = event.target as HTMLElement
    if (target.closest(".asset-card") || target.closest("button, input, select, textarea")) return
    const container = masonryRef.current
    if (!container) return
    event.preventDefault()
    setContextMenu(null)
    const bounds = container.getBoundingClientRect()
    const startX = event.clientX - bounds.left + container.scrollLeft
    const startY = event.clientY - bounds.top + container.scrollTop
    const basePaths = event.ctrlKey || event.metaKey ? [...selected] : []
    marqueeDrag.current = {
      pointerId: event.pointerId,
      startX,
      startY,
      basePaths
    }
    event.currentTarget.setPointerCapture(event.pointerId)
    setSelected(basePaths)
    setLastSelected(basePaths.at(-1) || "")
    setMarquee({ left: startX, top: startY, width: 0, height: 0 })
  }

  function updateMarqueeSelection(event: ReactPointerEvent<HTMLDivElement>) {
    const drag = marqueeDrag.current
    const container = masonryRef.current
    if (!drag || !container || drag.pointerId !== event.pointerId) return
    event.preventDefault()
    const bounds = container.getBoundingClientRect()
    const currentX = event.clientX - bounds.left + container.scrollLeft
    const currentY = event.clientY - bounds.top + container.scrollTop
    const selectionRect = {
      left: Math.min(drag.startX, currentX),
      top: Math.min(drag.startY, currentY),
      right: Math.max(drag.startX, currentX),
      bottom: Math.max(drag.startY, currentY)
    }
    setMarquee({
      left: selectionRect.left,
      top: selectionRect.top,
      width: selectionRect.right - selectionRect.left,
      height: selectionRect.bottom - selectionRect.top
    })
    const hits: string[] = []
    container.querySelectorAll<HTMLElement>("[data-asset-path]").forEach((card) => {
      const cardBounds = card.getBoundingClientRect()
      const cardRect = {
        left: cardBounds.left - bounds.left + container.scrollLeft,
        top: cardBounds.top - bounds.top + container.scrollTop,
        right: cardBounds.right - bounds.left + container.scrollLeft,
        bottom: cardBounds.bottom - bounds.top + container.scrollTop
      }
      if (rectsIntersect(selectionRect, cardRect)) hits.push(card.dataset.assetPath || "")
    })
    const next = [...drag.basePaths, ...hits.filter((path) => path && !drag.basePaths.includes(path))]
    setSelected(next)
    setLastSelected(next.at(-1) || "")
  }

  function endMarqueeSelection(event: ReactPointerEvent<HTMLDivElement>) {
    if (marqueeDrag.current?.pointerId !== event.pointerId) return
    marqueeDrag.current = null
    setMarquee(null)
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
  }

  function openPoolContextMenu(event: ReactMouseEvent<HTMLElement>) {
    const target = event.target as HTMLElement
    if (target.closest(".asset-card, button, input, select, textarea")) return
    event.preventDefault()
    setContextMenu({
      kind: "pool",
      x: Math.max(8, Math.min(event.clientX, window.innerWidth - 210)),
      y: Math.max(8, Math.min(event.clientY, window.innerHeight - 130))
    })
    setMoveMenuOpen(false)
  }

  const selectedPaths = useMemo(() => new Set(selected), [selected])
  const masonryItems: CardData[] = useMemo(() => visibleAssets.map((asset) => ({
    asset,
    pluginMedia: asset.pluginMedia,
    selected: selectedPaths.has(asset.path),
    onSelect: selectAsset,
    onOpen: handleCardOpen,
    onDragStart: handleAssetDragStart,
    onDragEnd: handleAssetDragEnd,
    onContextMenu: handleAssetContextMenu
  })), [visibleAssets, selectedPaths, handleCardOpen, handleAssetDragStart, handleAssetDragEnd, handleAssetContextMenu])
  const masonrySignature = useMemo(() => visibleAssets.map((asset) => asset.path).join("\n"), [visibleAssets])
  if (!settings) return <div className="boot-screen">正在启动 Nivo Assets…</div>

  return (
    <main
      className="app-shell"
      data-commerce-mode={page==="commerce"?commerceMode:undefined}
      onDragOver={(event) => event.preventDefault()}
      onDrop={(event) => {
        event.preventDefault()
        setAssetDropTarget("")
        if (internalAssetDrag.current || event.dataTransfer.types.includes("application/x-nivo-asset")) {
          internalAssetDrag.current = false
          internalDraggedPaths.current = []
          return
        }
        const paths = window.nivo.library.pathsFromFiles([...event.dataTransfer.files])
        if (!paths.length) return
        if (page !== "library") return
        void importFiles(paths)
      }}
    >
      <div className="ornament-layer ornament-top-left" aria-hidden="true" />
      <div className="ornament-layer ornament-top-right" aria-hidden="true" />
      <div className="ornament-layer ornament-bottom-left" aria-hidden="true" />
      <div className="ornament-layer ornament-cat" aria-hidden="true" />

      <header className="topbar" onDoubleClick={() => void window.nivo.window.toggleMaximize().then(setWindowMaximized)}>
        <div className="brand">
          <img src="./NivoAssets_AppIcon.png" alt="" />
          <strong>Nivo Assets</strong>
        </div>
        <div className="topbar-controls" onDoubleClick={(event) => event.stopPropagation()}>
          <button
            className={`topbar-pin ${alwaysOnTop ? "active" : ""}`}
            title={alwaysOnTop ? "取消窗口置顶" : "窗口置顶"}
            aria-label={alwaysOnTop ? "取消窗口置顶" : "窗口置顶"}
            aria-pressed={alwaysOnTop}
            onClick={() => void window.nivo.window.setAlwaysOnTop(!alwaysOnTop).then(setAlwaysOnTop)}
          ><NivoIcon name="pin" size={15} /></button>
          <button title="最小化" aria-label="最小化" onClick={() => void window.nivo.window.minimize()}><NivoIcon name="window-minimize" size={15} /></button>
          <button title={windowMaximized ? "还原" : "最大化"} aria-label={windowMaximized ? "还原" : "最大化"} onClick={() => void window.nivo.window.toggleMaximize().then(setWindowMaximized)}>
            <NivoIcon name={windowMaximized ? "window-restore" : "window-maximize"} size={14} />
          </button>
          <button className="topbar-close" title="关闭" aria-label="关闭" onClick={() => void window.nivo.window.close()}><NivoIcon name="close" size={15} /></button>
        </div>
      </header>

      <div className="app-body">
        <aside className="nav-rail">
          <button disabled={versionBusy} className={page === "library" ? "active" : ""} onClick={() => setPage("library")} title="素材库"><NivoIcon name="library" size={22} /><span>素材库</span></button>
          <button disabled={versionBusy} className={page === "commerce" ? "active" : ""} onClick={() => setPage("commerce")} title="电商工作台"><NivoIcon name="language" size={22} /><span>电商</span></button>
          <div className="rail-divider" />
          <button
            className="rail-tool rail-theme-cycle"
            onClick={cycleTheme}
            title={`主题：${themeTitles[settings.themeMode]}，点击切换`}
            aria-label={`当前主题：${themeTitles[settings.themeMode]}，点击切换`}
          >
            <ThemeIcon mode={settings.themeMode} />
            <span>{themeShortTitles[settings.themeMode]}</span>
          </button>
          <button disabled={versionBusy} className="rail-tool rail-settings" title="设置" onClick={() => setSettingsDialogOpen(true)}>
            <NivoIcon name="settings" size={18} />
            <span>设置</span>
          </button>
          <div className="rail-meter"><strong>{library.assets.length}</strong><span>Assets</span></div>
        </aside>

        <section className="workbench">

      {page === "library" ? (
        <>
          <section className={`library-board ${selectedAsset ? "has-selected-asset" : ""}`}>
            <aside
              className="library-control-panel"
              onContextMenu={(event) => {
                const target = event.target as HTMLElement
                if (target.closest(".category-row, button, input, select, textarea")) return
                event.preventDefault()
                setContextMenu({
                  kind: "category",
                  x: Math.max(8, Math.min(event.clientX, window.innerWidth - 220)),
                  y: Math.max(8, Math.min(event.clientY, window.innerHeight - 110))
                })
                setMoveMenuOpen(false)
              }}
            >
              <div className="library-panel-section">
                <span>分类</span>
                <div className="category-list" aria-label="素材分类">
                  {["全部", "未分类", ...visibleCategories].map((item, index) => {
                    const count = library.assets.filter((asset) => categoryIncludes(item, asset.category)).length
                    const special = item === "全部" || item === "未分类"
                    const depth = special ? 0 : categoryParts(item).length - 1
                    const hasChildren = categoryParents.has(item)
                    return (
                      <button
                        key={item}
                        data-category-drop={item}
                        draggable={item !== "全部" && item !== "未分类"}
                        className={`category-row tone-${index % 5} ${category === item ? "active" : ""} ${draggedCategory === item ? "dragging" : ""} ${assetDropTarget === item ? "asset-drop-target" : ""} ${categoryDropTarget?.category === item ? `category-drop-${categoryDropTarget.edge}` : ""}`}
                        style={{ paddingLeft: 9 + depth * 14 }}
                        onClick={() => { setCategory(item); setSelected([]) }}
                        onContextMenu={(event) => {
                          event.preventDefault()
                          event.stopPropagation()
                          setContextMenu({ kind: "category", category: item, x: Math.min(event.clientX, window.innerWidth - 220), y: Math.min(event.clientY, window.innerHeight - 180) })
                        }}
                        onDragStart={(event) => {
                          if (item === "全部" || item === "未分类") return event.preventDefault()
                          setDraggedCategory(item)
                          event.dataTransfer.setData("application/x-nivo-category", item)
                          event.dataTransfer.effectAllowed = "move"
                        }}
                        onDragOver={(event) => {
                          const isCurrentLibraryDrag = internalAssetDrag.current || internalDraggedPaths.current.length > 0
                          const isAssetDrag = isCurrentLibraryDrag
                            || event.dataTransfer.types.includes("application/x-nivo-asset")
                            || event.dataTransfer.types.includes("Files")
                          const isCategoryDrag = Boolean(draggedCategory && item !== "全部" && draggedCategory !== item)
                          if (isCategoryDrag) {
                            event.preventDefault()
                            event.dataTransfer.dropEffect = "move"
                            const bounds = event.currentTarget.getBoundingClientRect()
                            const edge = categoryDropEdgeForPointer(item, event.clientY, bounds.top, bounds.height)
                            if (categoryDropTarget?.category !== item || categoryDropTarget.edge !== edge) setCategoryDropTarget({ category: item, edge })
                            return
                          }
                          if (item !== "全部" && isAssetDrag) {
                            event.preventDefault()
                            event.dataTransfer.dropEffect = isCurrentLibraryDrag ? "move" : "copy"
                            if (isAssetDrag) {
                              if (assetDropTarget !== item) setAssetDropTarget(item)
                              setAssetDropAction(isCurrentLibraryDrag ? "move" : "import")
                            }
                          }
                        }}
                        onDragLeave={(event) => {
                          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
                            if (assetDropTarget === item) setAssetDropTarget("")
                            if (categoryDropTarget?.category === item) setCategoryDropTarget(null)
                          }
                        }}
                        onDrop={(event) => {
                          event.preventDefault()
                          event.stopPropagation()
                          setAssetDropTarget("")
                          const transferred = event.dataTransfer.getData("application/x-nivo-asset")
                          const droppedFiles = window.nivo.library.pathsFromFiles([...event.dataTransfer.files])
                          if ((internalAssetDrag.current || internalDraggedPaths.current.length > 0 || transferred || droppedFiles.length) && item !== "全部") {
                            let paths = [...internalDraggedPaths.current]
                            if (!paths.length && transferred) {
                              try {
                                const parsed = JSON.parse(transferred)
                                if (Array.isArray(parsed)) paths = parsed.filter((path): path is string => typeof path === "string")
                              } catch {
                                paths = [transferred]
                              }
                            }
                            if (!paths.length) paths = droppedFiles
                            internalAssetDrag.current = false
                            internalDraggedPaths.current = []
                            if (paths.length) {
                              const libraryPaths = new Set(library.assets.map((asset) => asset.path.toLocaleLowerCase()))
                              const belongsToLibrary = paths.every((path) => libraryPaths.has(path.toLocaleLowerCase()))
                              if (belongsToLibrary) void moveSelected(item, paths)
                              else void importFiles(paths, item)
                            }
                            return
                          }
                          const source = event.dataTransfer.getData("application/x-nivo-category") || draggedCategory
                          setDraggedCategory("")
                          const edge = categoryDropTarget?.category === item ? categoryDropTarget.edge : "inside"
                          setCategoryDropTarget(null)
                          if (item !== "全部") void moveLibraryCategory(source, item, edge)
                        }}
                        onDragEnd={() => { setDraggedCategory(""); setCategoryDropTarget(null) }}
                      >
                        <span className="category-row-main">
                          {!special && <span
                            className={`category-tree-toggle ${hasChildren ? "has-children" : ""}`}
                            role={hasChildren ? "button" : undefined}
                            aria-label={hasChildren ? (collapsedCategories.has(item) ? "展开子分类" : "收起子分类") : undefined}
                            onPointerDown={(event) => event.stopPropagation()}
                            onClick={(event) => { if (hasChildren) { event.stopPropagation(); toggleCategory(item) } }}
                          >{hasChildren ? (collapsedCategories.has(item) ? <ChevronRight size={13} /> : <ChevronDown size={13} />) : null}</span>}
                          <span className="category-row-name">{special ? item : categoryLabel(item)}</span>
                          {assetDropTarget === item && <em>{assetDropAction === "move" ? "松开移动" : "松开导入"}</em>}
                        </span>
                        <span className="category-row-actions">
                          {!special && <span
                            className="category-add-child"
                            role="button"
                            aria-label={"在" + categoryLabel(item) + "中新建子分类"}
                            title="新建子分类"
                            onPointerDown={(event) => event.stopPropagation()}
                            onClick={(event) => { event.stopPropagation(); void createCategory(item) }}
                          ><Plus size={12} /></span>}
                          <small>{count}</small>
                        </span>
                      </button>
                    )
                  })}
                </div>
              </div>
              <div className="library-panel-section library-tuning">
                <label>排序<select value={sortMode} onChange={(event) => setSortMode(event.target.value as SortMode)} title="排序方式">
                  {(["recent", "name", "size"] as SortMode[]).map((item) => <option key={item} value={item}>{sortLabels[item]}</option>)}
                </select></label>
                <label>缩略图<input
                  type="range"
                  min="96"
                  max="220"
                  value={settings.thumbnailSize}
                  onChange={(event) => previewThumbnailSize(Number(event.currentTarget.value))}
                  onPointerUp={(event) => commitThumbnailSize(Number(event.currentTarget.value))}
                  onPointerCancel={(event) => commitThumbnailSize(Number(event.currentTarget.value))}
                  onKeyUp={(event) => commitThumbnailSize(Number(event.currentTarget.value))}
                  onBlur={(event) => commitThumbnailSize(Number(event.currentTarget.value))}
                /></label>
              </div>
              <div className="library-panel-foot">
                <span title={library.root}>{library.root || "尚未选择素材库"}</span>
              </div>
            </aside>
            <section className="asset-pool" onContextMenu={openPoolContextMenu}>
              <div className="pool-heading">
                <div><strong>素材池</strong><span>{category} · {visibleAssets.length} 个素材</span></div>
                <div className="library-flow-actions">
                  <button className="record-color-button" disabled={!library.root} onClick={() => openColorDialog()}><Palette size={15} />记录颜色</button>
                  <span>Adobe Flow</span>
                  <button disabled={!library.root} onClick={() => openExtractDialog("AI")}><WandSparkles size={15} />AI 提取</button>
                  <button disabled={!library.root} onClick={() => openExtractDialog("PS")}><FileImage size={15} />PS 提取</button>
                </div>
              </div>
              <div className="library-filter-row">
                <div className="asset-metadata-filters" aria-label="素材筛选">
                  <label>
                    <ListFilter size={13} aria-hidden="true" />
                    <span>格式</span>
                    <select value={kind} onChange={(event) => setKind(event.target.value as KindFilter)} aria-label="素材格式">
                      {(["all", "image", "psd", "pdf", "vector", "video", "audio", "color", "ae-plugin"] as KindFilter[]).map((item) => (
                        <option key={item} value={item}>{kindLabels[item]} · {item === "all" ? library.assets.length : libraryStats.byKind[item] ?? 0}</option>
                      ))}
                    </select>
                  </label>
                  <label>
                    <Star size={13} aria-hidden="true" />
                    <span>评分</span>
                    <select value={minimumRating} onChange={(event) => setMinimumRating(Number(event.target.value))} aria-label="最低星级">
                      <option value={0}>全部</option>
                      {[5, 4, 3, 2, 1].map((rating) => <option key={rating} value={rating}>至少 {rating} 星</option>)}
                    </select>
                  </label>
                  <label>
                    <Tag size={13} aria-hidden="true" />
                    <span>标签</span>
                    <select value={tagFilter} onChange={(event) => setTagFilter(event.target.value)} disabled={!availableAssetTags.length} aria-label="自定义标签">
                      <option value="">全部标签</option>
                      {availableAssetTags.map((tag) => <option key={tag} value={tag}>{tag}</option>)}
                    </select>
                  </label>
                  <button className="clear-library-filters" disabled={!hasLibraryFilters} onClick={clearLibraryFilters} title="清除全部筛选条件"><X size={13} />清除筛选</button>
                </div>
                <div className="searchbox pool-search"><Search size={15} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="搜索素材、格式、画板名..." /></div>
              </div>
              {!library.root ? (
                <div className="empty-state"><FolderOpen size={42} /><strong>选择一个素材目录</strong><span>旧版素材库可以直接使用，无需转换。</span><button className="primary" onClick={() => void chooseLibrary()}>选择素材库</button></div>
              ) : visibleAssets.length === 0 && kind === "color" ? (
                <div className="empty-state"><Palette size={42} /><strong>还没有记录颜色</strong><span>保存品牌色、项目色或常用色号，之后点击即可复制。</span><button className="primary" onClick={() => openColorDialog()}>记录第一个颜色</button></div>
              ) : visibleAssets.length === 0 && hasLibraryFilters ? (
                <div className="empty-state"><Search size={42} /><strong>没有匹配的素材</strong><span>调整关键词、分类或格式筛选。</span><button onClick={clearLibraryFilters}>清除筛选</button></div>
              ) : visibleAssets.length === 0 ? (
                <div className="empty-state"><Upload size={42} /><strong>这里还没有素材</strong><span>拖入文件或点击“导入素材”。</span></div>
              ) : (
                <div
                  ref={masonryRef}
                  className={`masonry-wrap ${marquee ? "marquee-active" : ""}`}
                  onPointerDown={beginMarqueeSelection}
                  onPointerMove={updateMarqueeSelection}
                  onPointerUp={endMarqueeSelection}
                  onPointerCancel={endMarqueeSelection}
                >
                  <AssetMasonry
                    key={masonrySignature}
                    scrollRef={masonryRef}
                    items={masonryItems}
                    columnWidth={settings.thumbnailSize}
                  />
                  {marquee && <div className="selection-marquee" style={marquee} aria-hidden="true" />}
                </div>
              )}
            </section>

            {selectedAsset && <button className="compact-inspector-scrim" aria-label="关闭素材详情" onClick={() => { setSelected([]); setLastSelected("") }} />}
            <aside className="detail-panel" aria-label="素材详情">
              <button className="compact-detail-close" aria-label="关闭素材详情" title="关闭详情" onClick={() => { setSelected([]); setLastSelected("") }}><X size={16} /></button>
              <div className="detail-scroll-content">
                {selectedAsset ? (
                  <>
                    {selectedAsset.kind !== "ae-plugin" && <DetailAssetPreview asset={selectedAsset} />}
                    {!["audio", "video", "color", "ae-plugin"].includes(selectedAsset.kind) && selectedAsset.extension !== ".gif" && <AssetPalette asset={selectedAsset} />}
                    {selectedAsset.kind === "color" ? <div className="color-detail-heading"><div><h2 title={selectedAsset.name}>{selectedAsset.stem}</h2>{selectedAsset.color?.note && <p>{selectedAsset.color.note}</p>}</div><button onClick={() => openColorDialog(selectedAsset)}>编辑规范</button></div> : <h2 title={selectedAsset.name}>{selectedAsset.plugin?.title || selectedAsset.stem}</h2>}
                    {selectedAsset.kind === "color" && <ColorSpecificationDetails asset={selectedAsset} />}
                    {selectedAsset.kind === "ae-plugin" && <AePluginDetails key={selectedAsset.path} asset={selectedAsset} media={selectedAsset.pluginMedia ?? []} library={library} update={setLibrary} confirm={requestConfirm}/>}
                    <details className="asset-basic-info" open>
                      <summary><span>基本信息</span><ChevronDown size={14} aria-hidden="true" /></summary>
                      <dl>
                      {selectedAsset.kind !== "color" && (
                        <div className="asset-info-rating-row">
                          <dt>评分</dt>
                          <dd><span className="asset-info-stars" role="group" aria-label="设置星级评分">
                            {[1, 2, 3, 4, 5].map((rating) => (
                              <button
                                key={rating}
                                className={rating <= selectedAsset.rating ? "active" : ""}
                                aria-label={`${rating} 星`}
                                aria-pressed={selectedAsset.rating === rating}
                                title={selectedAsset.rating === rating ? "再次点击清除评分" : `设为 ${rating} 星`}
                                onClick={() => void updateSelectedAssetMetadata(selectedAsset.rating === rating ? 0 : rating, selectedAsset.tags)}
                              ><Star size={14} fill="currentColor" /></button>
                            ))}
                          </span></dd>
                        </div>
                      )}
                      {(selectedAsset.kind === "video" || selectedAsset.extension === ".gif") && !technicalMetadata && <div><dt>媒体信息</dt><dd>正在读取…</dd></div>}
                      {technicalMetadata?.width && technicalMetadata?.height && <div><dt>尺寸</dt><dd>{technicalMetadata.width} × {technicalMetadata.height}</dd></div>}
                      {!!technicalMetadata?.durationMs && <div><dt>时长</dt><dd>{formatTechnicalDuration(technicalMetadata.durationMs)}</dd></div>}
                      {selectedAsset.kind !== "color" && <><div><dt>文件大小</dt><dd>{formatBytes(selectedAsset.size)}</dd></div><div><dt>格式</dt><dd>{selectedAsset.extension.slice(1).toUpperCase()}</dd></div></>}
                      <div><dt>分类</dt><dd>{selectedAsset.category}</dd></div>
                      <div><dt>修改日期</dt><dd>{new Date(selectedAsset.modifiedAt).toLocaleString()}</dd></div>
                      {selectedAsset.source && <div><dt>来源</dt><dd title={selectedAsset.source.pageTitle || selectedAsset.source.pageUrl}>{selectedAsset.source.pageTitle || selectedAsset.source.pageUrl || "浏览器收藏"}</dd></div>}
                      {selectedAsset.source && <div><dt>收藏日期</dt><dd>{new Date(selectedAsset.source.collectedAt).toLocaleString()}</dd></div>}
                      </dl>
                    </details>
                    {(selectedAsset.kind === "video" || selectedAsset.extension === ".gif") && technicalMetadata && (
                      <details className="asset-basic-info asset-technical-info">
                        <summary><span>媒体参数</span><ChevronDown size={14} aria-hidden="true" /></summary>
                        <dl>
                          {technicalMetadata.aspectRatio && <div><dt>宽高比</dt><dd>{technicalMetadata.aspectRatio}</dd></div>}
                          {!!technicalMetadata.frameRate && <div><dt>帧率</dt><dd>{technicalMetadata.frameRate.toFixed(technicalMetadata.frameRate % 1 ? 2 : 0)} fps</dd></div>}
                          {!!technicalMetadata.frameCount && <div><dt>总帧数</dt><dd>{technicalMetadata.frameCount.toLocaleString()}</dd></div>}
                          {selectedAsset.kind === "video" && technicalMetadata.codec && <div><dt>编码</dt><dd>{technicalMetadata.codec}</dd></div>}
                          {selectedAsset.kind === "video" && !!technicalMetadata.bitrateKbps && <div><dt>总码率</dt><dd>{technicalMetadata.bitrateEstimated ? "估算 " : ""}{technicalMetadata.bitrateKbps.toLocaleString()} kbps</dd></div>}
                          {selectedAsset.extension === ".gif" && technicalMetadata.frameDelayMinMs !== undefined && <div><dt>帧延迟</dt><dd>{technicalMetadata.frameDelayMinMs === technicalMetadata.frameDelayMaxMs ? `${technicalMetadata.frameDelayMinMs} ms` : `${technicalMetadata.frameDelayMinMs}–${technicalMetadata.frameDelayMaxMs} ms`}</dd></div>}
                          {selectedAsset.extension === ".gif" && technicalMetadata.loopCount !== undefined && <div><dt>循环</dt><dd>{technicalMetadata.loopCount === 0 ? "无限循环" : `${technicalMetadata.loopCount} 次`}</dd></div>}
                          {selectedAsset.extension === ".gif" && technicalMetadata.colorMode && <div><dt>色彩模式</dt><dd>{technicalMetadata.colorMode}</dd></div>}
                          {selectedAsset.extension === ".gif" && technicalMetadata.transparent !== undefined && <div><dt>透明</dt><dd>{technicalMetadata.transparent ? "支持" : "无"}</dd></div>}
                          {technicalMetadata.decodeWarning && <div><dt>读取状态</dt><dd title={technicalMetadata.decodeWarning}>部分参数无法读取</dd></div>}
                        </dl>
                      </details>
                    )}
                    {selectedAsset.kind !== "color" && (
                      <section className="asset-organization" aria-label="素材标签">
                        <div className="asset-tag-editor">
                          <span>自定义标签</span>
                          <div className="asset-tag-input-row">
                            <input
                              value={assetTagDraft}
                              onChange={(event) => setAssetTagDraft(event.target.value)}
                              onKeyDown={(event) => {
                                if (event.key === "Enter") {
                                  event.preventDefault()
                                  addSelectedAssetTags()
                                }
                              }}
                              placeholder="输入标签（逗号分隔）"
                              aria-label="添加自定义标签"
                            />
                            <button disabled={!assetTagDraft.trim()} onClick={addSelectedAssetTags}>添加</button>
                          </div>
                          {selectedAsset.tags.length ? (
                            <div className="asset-tag-list">
                              {selectedAsset.tags.map((tag) => (
                                <span key={tag}><span>#{tag}</span><button onClick={() => removeSelectedAssetTag(tag)} aria-label={`移除标签 ${tag}`}><X size={11} /></button></span>
                              ))}
                            </div>
                          ) : <small>暂无标签，可输入多个并用逗号分隔。</small>}
                        </div>
                      </section>
                    )}
                  </>
                ) : <div className="detail-empty">选择一个素材查看信息</div>}
              </div>
            </aside>
          </section>
          <section className="status-strip">
            <span>{busy ? "正在处理..." : "就绪"}</span>
            <span className="status-library-path" title={library.root}>{library.root || "未选择素材库"}</span>
            <button className="status-library-switch" onClick={() => void chooseLibrary()}><Folder size={13} />{library.root ? "切换素材库" : "选择素材库"}</button>
            <span>总量 {library.assets.length} 个 / {formatBytes(libraryStats.totalSize)}</span>
            <span>置顶 {libraryStats.pinned} 个</span>
            {hasLibraryFilters && <button onClick={clearLibraryFilters}>重置视图</button>}
          </section>
          <section className="drop-tray">
            <div><Upload size={22} /><strong>拖入素材到这里导入</strong><span>{library.root || "先选择素材库目录"}</span></div>
            <button disabled={!library.root} onClick={() => void importFiles()}>导入文件</button>
            <span className="format-chip">PSD</span><span className="format-chip ai">AI</span><span className="format-chip raw">PDF</span><span className="format-chip png">PNG</span>
          </section>
        </>
      ) : (
        <VersionWorkbench app={languageApp} previewVersion={previewVersion} previewDocument={languageScan?.document} previewDocumentId={languageScan?.documentId} previewBusy={busy||tagBusy} previewStatus={languageStatus}
          tokens={currentPreset?.dimensions.flatMap(dimension => dimension.tokens).filter(token => /^[A-Z]{2}(?:-[A-Z]{2})?$/.test(token)) || []}
          onAppChange={changeLanguageApp} onRefreshPreview={scanLanguages} onInvalidatePreview={() => setLanguageScan(null)}
          onGenerated={handleVersionsGenerated} onOpenAISettings={() => {setSettingsSection("ai");setSettingsDialogOpen(true)}} onBusyChange={setVersionBusy} onModeChange={setCommerceMode} namingRevision={namingRevision} namingStatus={namingStatus} namingDocument={namingDocument}
          naming={<section className="naming-workspace">
          <aside className="naming-settings">
            <div className="section-title"><WandSparkles size={18} /><strong>目标与格式</strong></div>
            <label>作用范围</label>
            <div className="segmented">
              <button className={namingMode === "selected" ? "active" : ""} onClick={() => setNamingMode("selected")}>{namingApp === "AI" ? "对象所在画板" : "已选定画板"}</button>
              <button className={namingMode === "all" ? "active" : ""} onClick={() => setNamingMode("all")}>所有画板</button>
            </div>
            <label>文字格式
            <select value={textFormat} onChange={(event) => setTextFormat(event.target.value)}>
              <option>保持原样</option><option>首字母大写</option><option>全部大写</option><option>全部小写</option>
            </select></label>
            <div className="format-row">
              <label>连接符<input value={separator} onChange={(event) => setSeparator(event.target.value)} /></label>
              <label>编号位数<input type="number" min="1" max="8" value={numberPad} onChange={(event) => setNumberPad(Number(event.target.value))} /></label>
            </div>
            <label className="check-row"><input type="checkbox" checked={noSpace} onChange={(event) => setNoSpace(event.target.checked)} />强制清除所有空格</label>
          </aside>
          <section className="rules-panel">
            <div className="rules-header">
              <div><strong>命名规则</strong><span>{namingStatus}</span></div>
              <button onClick={() => void analyzeNames()}><RefreshCw size={15} />读取画板名称</button>
            </div>
            <div className="rules-list">
              {namingRules.map((rule, index) => (
                <div
                  className={`rule-row ${draggedRuleId === rule.id ? "dragging" : ""} ${ruleDropTarget?.id === rule.id ? `drop-${ruleDropTarget.edge}` : ""}`}
                  key={rule.id}
                  onDragOver={(event) => {
                    if (!draggedRuleId || draggedRuleId === rule.id) return
                    event.preventDefault()
                    event.dataTransfer.dropEffect = "move"
                    const bounds = event.currentTarget.getBoundingClientRect()
                    const edge: RuleDropEdge = event.clientY < bounds.top + bounds.height / 2 ? "before" : "after"
                    setRuleDropTarget((current) => current?.id === rule.id && current.edge === edge ? current : { id: rule.id, edge })
                  }}
                  onDrop={(event) => {
                    event.preventDefault()
                    const sourceId = event.dataTransfer.getData("application/x-nivo-naming-rule") || draggedRuleId
                    if (sourceId) setNamingRules((rules) => reorderByDrop(rules, sourceId, rule.id, ruleDropTarget?.id === rule.id ? ruleDropTarget.edge : "before"))
                    setDraggedRuleId("")
                    setRuleDropTarget(null)
                  }}
                >
                  <span
                    className="rule-drag-handle"
                    draggable={namingRules.length > 1}
                    role="button"
                    tabIndex={0}
                    aria-label={`拖动调整第 ${index + 1} 条命名规则`}
                    aria-disabled={namingRules.length <= 1}
                    title="拖动调整顺序；方向键可精确移动"
                    onDragStart={(event) => {
                      setDraggedRuleId(rule.id)
                      setRuleDropTarget(null)
                      event.dataTransfer.effectAllowed = "move"
                      event.dataTransfer.setData("application/x-nivo-naming-rule", rule.id)
                    }}
                    onDragEnd={() => {
                      setDraggedRuleId("")
                      setRuleDropTarget(null)
                    }}
                    onKeyDown={(event) => {
                      if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return
                      event.preventDefault()
                      setNamingRules((rules) => moveByStep(rules, rule.id, event.key === "ArrowUp" ? -1 : 1))
                    }}
                  >
                    <GripVertical size={15} aria-hidden="true" />
                  </span>
                  <select value={rule.type} onChange={(event) => setNamingRules((rules) => rules.map((item) => item.id === rule.id ? { ...item, type: event.target.value as RuleType } : item))}>
                    {(["自定义文本", "数字顺位", "原画板名", "尺寸 (WxH)", "宽度", "高度", "当日时间"] as RuleType[]).map((type) => <option key={type}>{type}</option>)}
                  </select>
                  {rule.type === "自定义文本"
                    ? <input value={rule.value} placeholder="输入自定义文本" onChange={(event) => setNamingRules((rules) => rules.map((item) => item.id === rule.id ? { ...item, value: event.target.value } : item))} />
                    : <div className="rule-description">{rule.type === "数字顺位" ? `自动生成 ${String(1).padStart(numberPad, "0")}、${String(2).padStart(numberPad, "0")}…` : `从画板读取${rule.type}`}</div>}
                  <button className="icon-button danger" onClick={() => setNamingRules((rules) => rules.filter((item) => item.id !== rule.id))}><X size={15} /></button>
                </div>
              ))}
              {!namingRules.length && <div className="rules-empty">添加规则以构建画板名称</div>}
            </div>
            {namingApp === "AI" && namingMode === "selected" && (
              <div className="scope-note rename-scope-note">对象所在画板模式：请先在 Illustrator 目标画板内选中任意对象，可跨多个画板。</div>
            )}
            <div className="rules-footer">
              <button onClick={() => setNamingRules((rules) => [...rules, { id: crypto.randomUUID(), type: "自定义文本", value: "" }])}><Plus size={15} />新增规则</button>
              <button onClick={() => setNamingRules(defaultRules())}>恢复默认</button>
              <button className="danger-text" onClick={() => setNamingRules([])}>清空</button>
              <button className="primary execute" onClick={() => void executeRename()}><WandSparkles size={16} />立即执行批量重命名</button>
            </div>
          </section>
        </section>} tagging={<AutoTagPanel onBusyChange={setTagBusy}/>}>
        <section className="language-workspace">
          <aside className="language-settings">
            <div className="section-title"><Languages size={18} /><strong>切换范围</strong></div>
            <label>作用范围<select aria-label="预览作用范围" disabled={busy} value={previewScopeKeys === null ? "all" : "selected"} onChange={event => setPreviewScopeKeys(event.target.value === "all" ? null : previewScopes.map(entry => entry.key))}><option value="all">全部匹配对象</option><option value="selected">勾选指定范围</option></select></label>
            <label>查找范围<input aria-label="查找预览范围" value={previewScopeQuery} onChange={event => setPreviewScopeQuery(event.target.value)} placeholder={languageApp === "AI" ? "父级图层名称" : "画板名称"}/></label>
            <div className="version-scope-list">{previewScopes.filter(entry => entry.artboard.toLocaleLowerCase().includes(previewScopeQuery.toLocaleLowerCase())).map(entry => <label key={entry.key}><input type="checkbox" disabled={busy || previewScopeKeys === null} checked={previewScopeKeys === null || previewScopeKeys.includes(entry.key)} onChange={event => setPreviewScopeKeys(current => event.target.checked ? [...(current || []), entry.key] : (current || []).filter(key => key !== entry.key))}/><span>{entry.artboard}</span></label>)}</div>
            <details className="version-advanced"><summary>识别预设与范围</summary><label>当前识别预设</label>
            {currentPreset && (
              <button type="button" className="language-preset-overview" onClick={openLanguagePresetManager}>
                <span className="language-preset-overview-head">
                  <span><strong>{currentPreset.name}</strong><small>{currentPreset.dimensions.length} 个分类 · {presetTokenCount(currentPreset)} 个词条</small></span>
                  <span className="language-preset-manage" title="打开预设"><ChevronDown size={14} /></span>
                </span>
                <span className="language-preset-token-preview">
                  {currentPreset.dimensions.map((dimension) => <span className="language-preset-dimension-row" key={dimension.id}>
                    <b title={dimension.name}>{dimension.name}</b>
                    <span title={dimension.tokens.join(" · ")}>{dimension.tokens.join(" · ")}</span>
                    <small>{dimension.tokens.length}</small>
                  </span>)}
                </span>
              </button>
            )}
            <label className="language-scope-label">识别范围</label>
            {languageApp === "AI" && <p className="ml-help">仅匹配图层名称；同一图层跨画板时一起切换，导出仍按画板处理。</p>}
            {currentPreset && languageApp === "PS" && <div className="language-scope-settings">
              <select
                className="language-scope-strategy"
                aria-label="识别范围设置方式"
                value={currentPreset.scopeMode ?? "unified"}
                onChange={(event) => void saveLanguageSettings(
                  settings.languagePresets.map((preset) => preset.id === currentPreset.id
                    ? { ...preset, scopeMode: event.target.value as LanguagePresetScopeMode }
                    : preset),
                  currentPreset.id
                )}
              >
                <option value="unified">全部分类统一设置</option>
                <option value="individual">每个分类单独设置</option>
              </select>
              {(currentPreset.scopeMode ?? "unified") === "unified" ? (
                <select
                  className="language-scope-select"
                  value={currentPreset.mode}
                  onChange={(event) => void saveLanguageSettings(
                    settings.languagePresets.map((preset) => preset.id === currentPreset.id ? { ...preset, mode: event.target.value as LanguagePresetMode } : preset),
                    currentPreset.id
                  )}
                >
                  <option value="groups">仅图层组</option>
                  <option value="layers">仅普通图层</option>
                  <option value="both">图层组与普通图层</option>
                </select>
              ) : (
                <div className="language-dimension-scopes">
                  {currentPreset.dimensions.map((dimension) => <label key={dimension.id}>
                    <span title={dimension.name}>{dimension.name}</span>
                    <select
                      aria-label={`${dimension.name}识别范围`}
                      value={dimension.mode ?? currentPreset.mode}
                      onChange={(event) => void saveLanguageSettings(
                        settings.languagePresets.map((preset) => preset.id === currentPreset.id ? {
                          ...preset,
                          dimensions: preset.dimensions.map((item) => item.id === dimension.id ? { ...item, mode: event.target.value as LanguagePresetMode } : item)
                        } : preset),
                        currentPreset.id
                      )}
                    >
                      <option value="groups">仅图层组</option>
                      <option value="layers">仅普通图层</option>
                      <option value="both">组与图层</option>
                    </select>
                  </label>)}
                </div>
              )}
            </div>}
            </details>
            <button className="primary language-scan" disabled={busy || !currentPreset} onClick={() => void scanLanguages()}>
              <RefreshCw size={16} className={busy ? "spin" : ""} />扫描当前文档
            </button>
            <div className="document-card">
              <span>当前文档</span>
              <strong>{languageScan?.document || "尚未扫描"}</strong>
              <small>{languageStatus}</small>
              {languageScan && currentPreset && (
                <div className="document-missing-tokens">
                  <div className="document-missing-heading">
                    <span>预设未命中词条</span>
                    <small>{currentPreset.dimensions.reduce((total, dimension) => total + dimension.tokens.filter((token) => !languageScan.dimensions[dimension.id]?.counts[token]).length, 0)} 个</small>
                  </div>
                  <div className="missing-dimension-groups">
                    {currentPreset.dimensions.map((dimension) => {
                      const missingTokens = dimension.tokens.filter((token) => !languageScan.dimensions[dimension.id]?.counts[token])
                      return missingTokens.length ? <div className="missing-dimension-group" key={dimension.id}>
                        <b>{dimension.name}</b>
                        <div className="token-cloud">{missingTokens.map((token) => <span key={token}>{token}</span>)}</div>
                      </div> : null
                    })}
                    {currentPreset.dimensions.every((dimension) => dimension.tokens.every((token) => languageScan.dimensions[dimension.id]?.counts[token])) && <em>所有词条均已匹配</em>}
                  </div>
                </div>
              )}
            </div>
            <div className="scope-note">一次扫描全部分类，并按完整图层名称匹配。切换“型号”时不会改变“语种”，各分类可独立快速切换。</div>
          </aside>

          <section className="language-content">
            <div className="rules-header">
              <div><strong>可用切换项</strong>{languageScan && <span>{languageScan.layerCount} 个图层</span>}</div>
              {previewScopeKeys !== null && <span>已选 {previewScopeKeys.length} 个范围</span>}
            </div>
            <div className="language-buttons quick-switch-dimensions">
              {!languageScan && <div className="language-empty"><Languages size={38} /><strong>等待扫描 {languageApp === "AI" ? "Illustrator" : "Photoshop"} 文档</strong><span>型号、语种等分类会在这里分别显示。</span></div>}
              {languageScan && currentPreset?.dimensions.map((dimension) => {
                const scanDimension = dimensionForScope(languageScan.dimensions[dimension.id], previewScopeKeys)
                const matchedTokens = dimension.tokens.filter((token) => scanDimension?.counts[token])
                return <section className="quick-switch-dimension" key={dimension.id}>
                  <header><div><strong>{dimension.name}</strong><span>{matchedTokens.length} / {dimension.tokens.length} 个词条已识别</span></div><small>独立切换</small></header>
                  <div className="quick-switch-button-grid">
                    {matchedTokens.map((token) => (
                      <button
                        key={token}
                        className={`language-button ${scanDimension?.current === token ? "active" : ""}`}
                        disabled={busy}
                        onClick={() => void switchLanguage(dimension.id, token)}
                      >
                        <span>{token}</span>
                        <small>{scanDimension?.counts[token]} 项</small>
                        {!!scanDimension?.duplicatesByToken[token]?.length && (
                          <span className="language-duplicate-count" title={`${token} 在同一画板中存在重复对象`}>
                            <AlertTriangle size={13} />{scanDimension.duplicatesByToken[token].length}
                          </span>
                        )}
                        {scanDimension?.current === token && <Check size={16} />}
                      </button>
                    ))}
                    {!matchedTokens.length && <div className="quick-switch-no-match"><Search size={18} /><span>没有命中“{dimension.name}”词条</span></div>}
                  </div>
                </section>
              })}
            </div>
            {languageScan && (
              <div className="language-results">
                <section>
                  <strong>识别对象所在画板</strong>
                  <div className="result-list">
                    {currentPreset?.dimensions.map((dimension) => {
                      const scanDimension = languageScan.dimensions[dimension.id]
                      const matchedTokens = dimension.tokens.filter((token) => scanDimension?.artboardEntriesByToken[token]?.length)
                      if (!matchedTokens.length) return null
                      return <div className="result-dimension-group" key={dimension.id}>
                        <header><strong>{dimension.name}</strong><span>{matchedTokens.length} 个词条</span></header>
                        <div className="result-dimension-rows">
                          {matchedTokens.map((token) => {
                            const entries = scanDimension.artboardEntriesByToken[token]
                            return <div key={token} className="language-board-row">
                              <b title={token}>{token}</b>
                              <div className="board-token-list">{entries.map((entry) => {
                                const duplicate = entry.count > 1
                                return <span key={entry.key} className={`board-token ${duplicate ? "duplicate" : ""}`} title={duplicate ? `${entry.artboard} 中存在 ${entry.count} 个名为 ${token} 的对象` : entry.artboard}>
                                  {duplicate && <AlertTriangle size={12} />}{entry.artboard}{duplicate ? ` · ${token} ×${entry.count}` : ""}
                                </span>
                              })}</div>
                            </div>
                          })}
                        </div>
                      </div>
                    })}
                  </div>
                </section>
              </div>
            )}
          </section>
        </section>
        </VersionWorkbench>
      )}
        </section>
      </div>
      {languageManagerOpen && languageManagerPreset && (
        <div className="dialog-backdrop language-preset-backdrop" onMouseDown={() => void closeLanguagePresetManager()}>
          <section className="app-dialog language-preset-dialog" onMouseDown={(event) => event.stopPropagation()}>
            <div className="dialog-title language-preset-dialog-title">
              <div className="extract-title-icon"><Languages size={18} /></div>
              <div className="extract-title-copy">
                <strong>快速切换预设</strong>
                <span>一个预设可同时识别型号、语种等多个独立分类</span>
              </div>
              <button className="icon-button ghost" disabled={languageManagerSaving} onClick={() => void closeLanguagePresetManager()}><X size={16} /></button>
            </div>
            <div className="language-preset-manager-body">
              <aside className="language-preset-list-pane">
                <div className="language-preset-pane-heading"><strong>全部预设</strong><span>{languageManagerDrafts.length} 套</span></div>
                <div className="language-preset-list">
                  {languageManagerDrafts.map((preset) => (
                    <button
                      type="button"
                      key={preset.id}
                      className={"language-preset-list-item " + (preset.id === languageManagerPreset.id ? "active" : "")}
                      onClick={() => { setLanguageManagerSelectedId(preset.id); setLanguageManagerError("") }}
                    >
                      <span>{preset.name || "未命名预设"}</span>
                      <small>{preset.id === settings.currentLanguagePresetId ? "当前 · " : ""}{preset.dimensions.length} 类</small>
                    </button>
                  ))}
                </div>
                <div className="language-preset-list-actions">
                  <button type="button" onClick={createManagedLanguagePreset}><Plus size={14} />新建</button>
                  <button type="button" onClick={copyManagedLanguagePreset}><Copy size={14} />复制</button>
                </div>
              </aside>
              <section className="language-preset-editor">
                <label>预设名称</label>
                <input
                  value={languageManagerPreset.name}
                  placeholder="输入预设名称"
                  onChange={(event) => updateManagedLanguagePreset({ name: event.target.value })}
                />
                <div className="language-token-heading">
                  <div><label>识别分类</label><span>每个分类独立切换；词条使用斜杠、逗号、分号或换行分隔</span></div>
                  <button type="button" onClick={addManagedDimension}><Plus size={14} />新增分类</button>
                </div>
                <div className="quick-switch-dimension-editors">
                  {languageManagerPreset.dimensions.map((dimension, index) => {
                    const textKey = dimensionTextKey(languageManagerPreset.id, dimension.id)
                    return <section className="quick-switch-dimension-editor" key={dimension.id}>
                      <div className="quick-switch-dimension-editor-head">
                        <span>{index + 1}</span>
                        <input
                          value={dimension.name}
                          aria-label={`分类 ${index + 1} 名称`}
                          placeholder="分类名称，例如：型号"
                          onChange={(event) => updateManagedDimension(dimension.id, { name: event.target.value })}
                        />
                        <button type="button" className="icon-button ghost danger-text" title="删除分类" disabled={languageManagerPreset.dimensions.length <= 1} onClick={() => removeManagedDimension(dimension.id)}><Trash2 size={14} /></button>
                      </div>
                      <textarea
                        className="language-token-textarea"
                        rows={3}
                        spellCheck={false}
                        value={languageManagerTokenTexts[textKey] ?? dimension.tokens.join(" / ")}
                        placeholder={dimension.name.includes("语") ? "EN / ES / IT / FR / DE" : "型号 A / 型号 B"}
                        onChange={(event) => {
                          setLanguageManagerTokenTexts((values) => ({ ...values, [textKey]: event.target.value }))
                          setLanguageManagerError("")
                        }}
                      />
                    </section>
                  })}
                </div>
                <div className="language-token-example"><span>示例</span><code>型号：IC-A / IC-B　　语种：EN / DE / FR / IT / ES</code></div>
                {languageManagerError && <div className="language-preset-error"><AlertTriangle size={14} />{languageManagerError}</div>}
                <div className="language-preset-editor-footer">
                  <button type="button" className="danger-text" disabled={languageManagerDrafts.length <= 1 || languageManagerSaving} onClick={() => void deleteManagedLanguagePreset()}><Trash2 size={14} />删除预设</button>
                  <span />
                  <button type="button" disabled={languageManagerSaving} onClick={() => void closeLanguagePresetManager()}>取消</button>
                  <button type="button" className="primary" disabled={languageManagerSaving} onClick={() => void saveManagedLanguagePresets()}>{languageManagerSaving ? "正在保存…" : "保存并使用"}</button>
                </div>
              </section>
            </div>
          </section>
        </div>
      )}
      {settingsDialogOpen && (
        <div className="dialog-backdrop" onMouseDown={() => setSettingsDialogOpen(false)}>
          <section className={`app-dialog settings-dialog settings-dialog-${settingsSection}`} role="dialog" aria-modal="true" aria-labelledby="settings-title" onMouseDown={(event) => event.stopPropagation()}>
            <header>
              <div>
                <span className="eyebrow">{SETTINGS_SECTIONS[settingsSection].eyebrow}</span>
                <h2 id="settings-title">{SETTINGS_SECTIONS[settingsSection].title}</h2>
              </div>
              <button className="icon-button" onClick={() => setSettingsDialogOpen(false)} aria-label="关闭"><X size={16} /></button>
            </header>
            <div className="settings-layout">
              <nav className="settings-tabs" aria-label="设置分类">
                {(Object.keys(SETTINGS_SECTIONS) as SettingsSection[]).map((section) => (
                  <button key={section} className={settingsSection === section ? "active" : ""} onClick={() => setSettingsSection(section)}>{SETTINGS_SECTIONS[section].label}</button>
                ))}
              </nav>
              <div className="settings-content">
                {settingsSection === "ai" ? <AIServiceSettings/> : settingsSection === "about" ? <div className="settings-pane about-settings-pane">
                  <div className="about-body">
                    <section className="about-overview-card">
                      <div className="about-logo"><img src="./NivoAssets_AppIcon.png" alt="Nivo Assets" /></div>
                      <div className="about-overview-copy">
                        <div className="about-brand">
                          <div><h3>Nivo Assets</h3><p>面向设计资产管理与 Adobe 工作流的 Nivo 家族工具</p></div>
                          <span className="about-version">版本 {appVersion || "未知"}</span>
                        </div>
                        <p className="about-description">用于素材库整理、快速置入、Illustrator 画板命名、Photoshop 多项分类快速切换，以及创作软件之间的轻量协作。</p>
                        <AboutWebsite onOpen={(url)=>{void run(()=>window.nivo.system.openExternal(url))}}/>
                        <div className="about-capabilities"><span>素材沉淀与复用</span><span>Adobe 工作流</span><span>分类与批量整理</span><span>跨设备迁移</span></div>
                      </div>
                    </section>
                    <section className="about-update-section">
                      <div className="settings-section-heading about-update-heading"><strong>软件更新</strong><span>检查新版、查看更新内容，并在 Nivo Assets 内下载安装包。</span></div>
                      <div className="about-update-card">
                        <div><strong>当前版本 {appVersion || "未知"}</strong><span>主动检查不会受到“稍后更新”提醒设置影响。</span></div>
                        <button className="primary-button" disabled={checkingUpdate} onClick={() => { setSettingsDialogOpen(false); void checkForUpdate() }}><RefreshCw size={15} className={checkingUpdate ? "spin" : ""} />{checkingUpdate ? "正在检查…" : "检查更新"}</button>
                      </div>
                    </section>
                    <p className="about-copyright">© 2026 Nivo Assets</p>
                  </div>
                </div> : settingsSection === "startup" ? <div className="settings-pane startup-pane">
                  <div className="startup-card">
                    <div>
                      <strong>开机后静默进入托盘</strong>
                      <span>开启后不会弹出主窗口，可从系统托盘打开 Nivo Assets。</span>
                    </div>
                    <button
                      className={`switch-button ${startupSettings.enabled ? "on" : ""}`}
                      onClick={() => void toggleStartup()}
                      disabled={!startupSettings.supported || startupSaving}
                      aria-pressed={startupSettings.enabled}
                      aria-label="开机启动"
                    >
                      <i />
                    </button>
                  </div>
                  {!startupSettings.supported && <div className="settings-inline-error">当前平台不支持开机启动设置。</div>}
                  {startupMessage && <div className="settings-inline-result">{startupMessage}</div>}
                  {startupError && <div className="settings-inline-error">{startupError}</div>}
                </div> : settingsSection === "migration" ? <div className="settings-pane migration-panel">
                  <div className="migration-heading">
                    <div className="extract-title-icon"><ArchiveRestore size={20} /></div>
                    <div><strong>素材库打包迁移</strong><span>在另一台电脑完整恢复素材、分类与持久元数据</span></div>
                  </div>
                  <div className="migration-facts">
                    <div><span>当前素材</span><strong>{library.assets.length} 个</strong></div>
                    <div><span>分类</span><strong>{library.categories.length} 个</strong></div>
                    <div><span>原文件体积</span><strong>{formatBytes(libraryStats.totalSize)}</strong></div>
                  </div>
                  <div className="migration-actions-grid">
                    <section>
                      <PackageOpen size={22} />
                      <div><strong>导出素材库</strong><span>打包素材、分类顺序、置顶和来源信息；可重建缓存不会进入迁移包。</span></div>
                      <button className="primary-button" disabled={!library.root || transferRunning} onClick={() => void exportLibraryArchive()}>导出 .nivo-library</button>
                    </section>
                    <section>
                      <ArchiveRestore size={22} />
                      <div><strong>导入迁移包</strong><span>在所选位置创建全新素材库，不覆盖当前库或任何已有目录。</span></div>
                      <button disabled={transferRunning} onClick={() => void chooseLibraryArchive()}>选择迁移包</button>
                    </section>
                  </div>
                  {!library.root && <div className="migration-note">当前未选择素材库，仍然可以导入迁移包并自动切换。</div>}
                </div> : <div className="settings-pane browser-capture-panel">
                  <div className="browser-capture-heading">
                    <div className="extract-title-icon"><Globe2 size={20} /></div>
                    <div><strong>Chrome / Edge 图片收藏</strong><span>功能维护与兼容性调整中</span></div>
                  </div>
                  <div className="browser-capture-state maintenance" role="status">
                    <AlertTriangle size={18} aria-hidden="true" />
                    <div><strong>浏览器收藏功能维护中</strong><span>网页图片的快捷收藏和右键收藏暂未开放，已有收藏与素材库不受影响。</span></div>
                  </div>
                </div>}
              </div>
            </div>
          </section>
        </div>
      )}
      {contextMenu && (
        <div
          className="nivo-context-menu"
          style={{ left: contextMenu.x, top: contextMenu.y }}
          onPointerDown={(event) => event.stopPropagation()}
          onContextMenu={(event) => event.preventDefault()}
        >
          {contextMenu.kind === "pool" ? (
            <>
              <button disabled={!library.root} onClick={() => { setContextMenu(null); openColorDialog() }}><Palette size={14} />记录颜色</button>
              <button disabled={!library.root || busy} onClick={() => { setContextMenu(null); void refresh() }}><RefreshCw size={14} className={busy ? "spin" : ""} />刷新素材</button>
            </>
          ) : contextMenu.kind === "category" ? (
            <>
              <button disabled={!library.root || busy} onClick={() => { setContextMenu(null); void refresh() }}><RefreshCw size={14} className={busy ? "spin" : ""} />刷新素材库</button>
              <button onClick={() => { setContextMenu(null); void createCategory() }}><Plus size={14} />新建分类</button>
              {contextMenu.category && contextMenu.category !== "全部" && contextMenu.category !== "未分类" && <>
                <div className="context-divider" />
                <button onClick={() => { const target = contextMenu.category!; setContextMenu(null); void createCategory(target) }}><Folder size={14} />新建子分类</button>
                <button onClick={() => { const target = contextMenu.category!; setContextMenu(null); void renameLibraryCategory(target) }}><MoreHorizontal size={14} />重命名分类</button>
                <button className="danger" onClick={() => { const target = contextMenu.category!; setContextMenu(null); void deleteLibraryCategory(target) }}><Trash2 size={14} />移到系统回收站</button>
              </>}
            </>
          ) : (() => {
            const paths = contextMenu.paths || []
            const asset = library.assets.find((item) => item.path === contextMenu.primaryPath)
            return <>
              <div className="context-label">已选 {paths.length} 个素材</div>
              <button disabled={paths.length !== 1 || !asset} onClick={() => { setContextMenu(null); if (asset?.kind === "color") openColorDialog(asset); else if (asset) void window.nivo.library.open(asset.path) }}><AppWindow size={14} />{asset?.kind === "color" ? "编辑颜色" : "打开素材"}</button>
              <button disabled={paths.length !== 1 || !asset} onClick={() => { setContextMenu(null); if (asset) void window.nivo.library.reveal(asset.path) }}><FolderOpen size={14} />定位文件</button>
              {asset?.source?.pageUrl && <button disabled={paths.length !== 1} onClick={() => { setContextMenu(null); void run(() => window.nivo.system.openExternal(asset.source!.pageUrl)) }}><ExternalLink size={14} />打开来源网页</button>}
              <button disabled={paths.length !== 1 || !asset || ["video", "audio", "pdf", "color", "ae-plugin"].includes(asset.kind)} onClick={() => { setContextMenu(null); if (asset) void run(() => window.nivo.backend.request({ method: "adobe.place", params: { path: asset.path, app: "AI" } })) }}><WandSparkles size={14} />置入 Illustrator</button>
              <button disabled={paths.length !== 1 || !asset || ["video", "audio", "pdf", "color", "ae-plugin"].includes(asset.kind)} onClick={() => { setContextMenu(null); if (asset) void run(() => window.nivo.backend.request({ method: "adobe.place", params: { path: asset.path, app: "PS" } })) }}><FileImage size={14} />置入 Photoshop</button>
              <div className="context-divider" />
              <div className="context-submenu">
                <button onClick={() => setMoveMenuOpen((value) => !value)}><FolderOpen size={14} />移动到分类<ChevronDown size={13} /></button>
                <div className={`context-submenu-panel ${moveMenuOpen ? "open" : ""}`}>
                  <button onClick={() => { setContextMenu(null); void moveSelected("未分类", paths) }}>未分类</button>
                  {library.categories.map((item) => <button key={item} style={{ paddingLeft: 10 + categoryParts(item).length * 12 }} onClick={() => { setContextMenu(null); void moveSelected(item, paths) }}>{categoryLabel(item)}</button>)}
                </div>
              </div>
              <button disabled={paths.length !== 1} onClick={() => { setContextMenu(null); void renameSelected(paths[0]) }}><MoreHorizontal size={14} />重命名素材</button>
              <button disabled={paths.length !== 1 || !asset} onClick={() => {
                setContextMenu(null)
                if (asset) void updateLibrary(() => window.nivo.library.setPinned(library.root, { path: asset.path, pinned: !asset.pinned }))
              }}><Pin size={14} />{asset?.pinned ? "取消置顶" : "置顶"}</button>
              <div className="context-divider" />
              <button className="danger" onClick={() => { setContextMenu(null); void deleteSelected(paths) }}><Trash2 size={14} />移到系统回收站</button>
            </>
          })()}
        </div>
      )}
      {colorDialog && (
        <div className="dialog-backdrop" onMouseDown={() => setColorDialog(null)}>
          <section className="app-dialog color-editor-dialog" onMouseDown={(event) => event.stopPropagation()}>
            <div className="dialog-title">
              <div className="extract-title-icon"><Palette size={18} /></div>
              <div className="extract-title-copy"><strong>{colorDialog.path ? "编辑颜色" : "记录颜色"}</strong><span>保存到当前素材库，点击即可随时复制</span></div>
              <button className="icon-button ghost" onClick={() => setColorDialog(null)}><X size={16} /></button>
            </div>
            <div className="color-editor-columns">
              <div className="color-editor-column color-editor-primary">
                <div className="color-editor-preview" style={{ backgroundColor: normalizedScreenHex(colorDialog.value) || "#D4A13A" }}><strong>{normalizedScreenHex(colorDialog.value) || "等待色号"}</strong><span>{rgbForColor(colorDialog.value) ? "RGB " + rgbForColor(colorDialog.value)!.join(", ") : "输入有效 HEX 后预览"}</span></div>
                <section className="color-editor-section">
              <header><div><strong>基本信息与屏幕色</strong><span>缩略图使用 HEX 作为代表色，RGB 自动精确换算</span></div></header>
              <div className="color-editor-grid">
                <label><span>颜色名称</span><input autoFocus value={colorDialog.name} placeholder="例如：品牌金" onChange={(event) => setColorDialog({ ...colorDialog, name: event.target.value })} /></label>
                <label><span>HEX</span><div className="color-input-row"><input type="color" value={normalizedScreenHex(colorDialog.value) || "#D4A13A"} onChange={(event) => setColorDialog({ ...colorDialog, value: event.target.value.toUpperCase() })} /><input value={colorDialog.value} placeholder="#D4A13A" onChange={(event) => setColorDialog({ ...colorDialog, value: event.target.value })} /></div></label>
                <label><span>RGB</span><input readOnly value={rgbForColor(colorDialog.value)?.join(", ") || "等待有效 HEX"} /></label>
                <label><span>保存分类</span><NivoSelect disabled={Boolean(colorDialog.path)} value={colorDialog.category} options={["未分类", ...library.categories]} ariaLabel="保存分类" onChange={(category) => setColorDialog({ ...colorDialog, category })} /></label>
                <label className="color-note-field"><span>使用说明</span><input value={colorDialog.note} placeholder="例如：品牌主色、标题与主按钮" onChange={(event) => setColorDialog({ ...colorDialog, note: event.target.value })} /></label>
              </div>
                </section>
              </div>
              <div className="color-editor-column color-editor-production">
                <section className="color-editor-section">
              <header><div><strong>四色印刷</strong><span>请按实际印刷配置填写，留空则不保存 CMYK</span></div></header>
              <div className="cmyk-editor-row">
                {(["c", "m", "y", "k"] as const).map((channel) => <label key={channel}><span>{channel.toUpperCase()}</span><input type="number" min="0" max="100" step="0.1" value={colorDialog.cmyk[channel]} placeholder="0" onChange={(event) => setColorDialog({ ...colorDialog, cmyk: { ...colorDialog.cmyk, [channel]: event.target.value } })} /></label>)}
                <label className="cmyk-profile"><span>ICC / 印刷配置</span><input value={colorDialog.cmyk.profile} placeholder="例如：FOGRA39、GRACoL 2013" onChange={(event) => setColorDialog({ ...colorDialog, cmyk: { ...colorDialog.cmyk, profile: event.target.value } })} /></label>
              </div>
            </section>
            <section className="color-editor-section color-standards-editor">
              <header><div><strong>标准色与专色</strong><span>可保存多个 Pantone、RAL 或其他实体色彩标准</span></div><div className="standard-add-actions"><button onClick={() => setColorDialog({ ...colorDialog, standards: [...colorDialog.standards, { id: crypto.randomUUID(), system: "Pantone", code: "", variant: "", note: "" }] })}><Plus size={12} />Pantone</button><button onClick={() => setColorDialog({ ...colorDialog, standards: [...colorDialog.standards, { id: crypto.randomUUID(), system: "RAL", code: "", variant: "", note: "" }] })}><Plus size={12} />RAL</button></div></header>
              {colorDialog.standards.length === 0 ? <div className="standards-empty">尚未记录标准色。这里保存的是实体色卡编号，不会根据 HEX 自动生成。</div> : <div className="standard-color-list">{colorDialog.standards.map((standard) => <div className="standard-color-row" key={standard.id}>
                <NivoSelect className="standard-system" value={standard.system} options={["Pantone", "RAL", "其他"] as const} ariaLabel="标准色类型" onChange={(system) => setColorDialog({ ...colorDialog, standards: colorDialog.standards.map((item) => item.id === standard.id ? { ...item, system } : item) })} />
                <input className="standard-code" value={standard.code} placeholder={standard.system === "Pantone" ? "例如：PANTONE 7555 C" : standard.system === "RAL" ? "例如：RAL 1036" : "标准编号"} onChange={(event) => setColorDialog({ ...colorDialog, standards: colorDialog.standards.map((item) => item.id === standard.id ? { ...item, code: event.target.value } : item) })} />
                <input className="standard-variant" value={standard.variant} placeholder="系列 / 纸张 / 表面" onChange={(event) => setColorDialog({ ...colorDialog, standards: colorDialog.standards.map((item) => item.id === standard.id ? { ...item, variant: event.target.value } : item) })} />
                <input className="standard-note" value={standard.note} placeholder="使用备注（可选）" onChange={(event) => setColorDialog({ ...colorDialog, standards: colorDialog.standards.map((item) => item.id === standard.id ? { ...item, note: event.target.value } : item) })} />
                <button className="icon-button danger" title="删除此标准色" onClick={() => setColorDialog({ ...colorDialog, standards: colorDialog.standards.filter((item) => item.id !== standard.id) })}><Trash2 size={13} /></button>
              </div>)}</div>}
                </section>
              </div>
            </div>
            {colorDialog.path && <p className="color-editor-note">如需调整分类，请在素材右键菜单中使用“移动到分类”。Pantone、RAL 与 CMYK 不会由 HEX 自动推定。</p>}
            <div className="dialog-actions"><button onClick={() => setColorDialog(null)}>取消</button><button className="primary" disabled={!colorDialog.value.trim()} onClick={() => void saveColor()}>保存颜色</button></div>
          </section>
        </div>
      )}
      {transferPackage && !transferProgress && (
        <div className="dialog-backdrop" onMouseDown={() => setTransferPackage(null)}>
          <section className="app-dialog transfer-preview-dialog" onMouseDown={(event) => event.stopPropagation()}>
            <div className="dialog-title">
              <div className="extract-title-icon"><ArchiveRestore size={18} /></div>
              <div className="extract-title-copy"><strong>准备导入素材库</strong><span>{transferPackage.libraryName}</span></div>
              <button className="icon-button ghost" onClick={() => setTransferPackage(null)}><X size={16} /></button>
            </div>
            <div className="transfer-preview-facts">
              <div><span>素材</span><strong>{transferPackage.assetCount} 个</strong></div>
              <div><span>分类</span><strong>{transferPackage.categoryCount} 个</strong></div>
              <div><span>原文件</span><strong>{formatBytes(transferPackage.totalBytes)}</strong></div>
              <div><span>导出版本</span><strong>{transferPackage.appVersion}</strong></div>
            </div>
            <p>下一步选择保存位置。Nivo Assets 会自动创建“{transferPackage.libraryName}”文件夹；同名时自动编号，现有文件不会被覆盖。</p>
            <div className="dialog-actions">
              <button onClick={() => setTransferPackage(null)}>取消</button>
              <button className="primary" onClick={() => void importLibraryArchive()}>选择保存位置并导入</button>
            </div>
          </section>
        </div>
      )}
      {transferProgress && (
        <div className="dialog-backdrop transfer-backdrop">
          <section className="update-download-dialog transfer-dialog" onMouseDown={(event) => event.stopPropagation()}>
            <header className="update-download-header">
              <div className="update-download-title">
                <small>{transferProgress.operation === "export" ? "EXPORT" : "IMPORT"}</small>
                <strong>{transferProgress.operation === "export" ? "导出素材库" : "导入素材库"}</strong>
              </div>
              {!transferRunning && <button className="icon-button ghost" onClick={() => { setTransferProgress(null); setTransferMessage("") }}><X size={17} /></button>}
            </header>
            <div className="update-download-body">
              <div className="update-version-card">
                <strong>{transferProgress.status === "completed" ? "迁移操作已完成" : transferProgress.status === "failed" ? "迁移操作失败" : transferProgress.status === "cancelled" ? "迁移操作已取消" : "正在处理素材库…"}</strong>
                <small>{transferProgress.currentFile || ({ preparing: "正在扫描素材库", validating: "正在验证迁移包", transferring: "正在传输文件", finalizing: "正在完成校验", completed: "数据已安全写入", failed: "未修改现有素材库", cancelled: "临时文件已清理" } as const)[transferProgress.status]}</small>
              </div>
              {!["failed", "cancelled"].includes(transferProgress.status) && <div className="update-download-progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={transferProgress.percent}>
                <div className="update-progress-bar"><span style={{ width: transferProgress.percent + "%" }} /></div>
                <div className="update-progress-meta">
                  <span>{["preparing", "validating"].includes(transferProgress.status) ? "准备中" : Math.round(transferProgress.percent) + "%"}</span>
                  <span>{formatBytes(transferProgress.processed)} / {transferProgress.total > 0 ? formatBytes(transferProgress.total) : "正在统计"}</span>
                  <span>{formatDownloadSpeed(transferProgress.speed)}</span>
                </div>
              </div>}
              {transferProgress.status === "failed" && <div className="update-download-error"><AlertTriangle size={15} /><span>{transferProgress.error || "迁移失败，请检查文件和保存位置。"}</span></div>}
              {transferMessage && <div className="transfer-result"><Check size={15} /><span>{transferMessage}</span></div>}
            </div>
            <footer className="update-download-footer">
              {transferRunning
                ? <button disabled={transferCancelling} onClick={() => void cancelLibraryTransferTask()}>{transferCancelling ? "正在取消…" : "取消操作"}</button>
                : <button className="primary" onClick={() => { setTransferProgress(null); setTransferMessage("") }}>完成</button>}
            </footer>
          </section>
        </div>
      )}
      {availableUpdate && (
        <div className="dialog-backdrop update-download-backdrop" onMouseDown={() => { if (!updateDownloading) void cancelUpdateDownload() }}>
          <section className="update-download-dialog" onMouseDown={(event) => event.stopPropagation()}>
            <header className="update-download-header">
              <div className="update-download-title">
                <small>UPDATE</small>
                <strong>检查更新</strong>
              </div>
              <button className="icon-button ghost" aria-label="关闭更新窗口" disabled={updateCancelling} onClick={() => void cancelUpdateDownload()}><X size={17} /></button>
            </header>
            <div className="update-download-body">
              <div className="update-version-card">
                <strong>Nivo Assets {availableUpdate.latestVersion} 可用</strong>
                <small>当前版本：{availableUpdate.currentVersion}{availableUpdate.publishedAt ? ` · 发布日期：${availableUpdate.publishedAt}` : ""}</small>
              </div>
              <div className="update-notes-card">
                <strong>本次更新内容</strong>
                <p>{availableUpdate.log}</p>
              </div>
              {automaticUpdateReminder && !updateProgress && (
                <div className="update-reminder-note">
                  <Info size={14} />
                  <span>选择“稍后更新”后，本次开机期间不再自动提醒；仍可在设置中主动检查更新。</span>
                </div>
              )}
              {updateProgress && !["failed", "cancelled"].includes(updateProgress.status) && <div className="update-download-progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={updateProgress.percent}>
                <div className="update-progress-bar"><span style={{ width: `${updateProgress.percent}%` }} /></div>
                <div className="update-progress-meta">
                  <span>{updateProgress.status === "starting" ? "准备中" : `${Math.round(updateProgress.percent)}%`}</span>
                  <span>{formatBytes(updateProgress.downloaded)} / {updateProgress.total > 0 ? formatBytes(updateProgress.total) : "正在获取大小"}</span>
                  <span>{formatDownloadSpeed(updateProgress.speed)}</span>
                </div>
              </div>}
              {updateProgress?.status === "failed" && <div className="update-download-error"><AlertTriangle size={15} /><span>{updateProgress.error || "下载失败，请稍后重试。"}</span></div>}
            </div>
            <footer className="update-download-footer">
              {updateDownloading
                ? <button disabled={updateCancelling} onClick={() => void cancelUpdateDownload()}>{updateCancelling ? "正在取消…" : "取消下载"}</button>
                : <>
                    <button onClick={() => void cancelUpdateDownload()}>稍后更新</button>
                    <button className="primary" onClick={() => void startUpdateDownload()}>{updateProgress?.status === "failed" ? "重新下载" : "下载更新"}</button>
                  </>}
            </footer>
          </section>
        </div>
      )}
      {importConflictDialog && (
        <div className="dialog-backdrop" onMouseDown={() => setImportConflictDialog(null)}>
          <section className="app-dialog import-conflict-dialog" role="dialog" aria-modal="true" aria-labelledby="import-conflict-title" onMouseDown={(event) => event.stopPropagation()}>
            <div className="dialog-title">
              <div className="extract-title-icon"><Copy size={18} /></div>
              <strong id="import-conflict-title">发现重复或同名素材</strong>
              <button className="icon-button ghost" onClick={() => setImportConflictDialog(null)}><X size={16} /></button>
            </div>
            <div className="import-conflict-summary">
              <span>共 {importConflictDialog.plan.items.filter((item) => item.conflict).length} 个项目需要确认</span>
              <div>
                {(["overwrite", "coexist", "skip"] as ImportDecisionAction[]).map((action) => <button key={action} onClick={() => setImportConflictDialog((current) => current ? {
                  ...current,
                  decisions: Object.fromEntries(current.plan.items.filter((item) => item.conflict).map((item) => [item.sourcePath, action]))
                } : current)}>{action === "overwrite" ? "全部覆盖" : action === "coexist" ? "全部共存" : "全部跳过"}</button>)}
              </div>
            </div>
            <div className="import-conflict-list">
              {importConflictDialog.plan.items.filter((item) => item.conflict).map((item) => (
                <article key={item.sourcePath} className="import-conflict-row">
                  <div className="import-conflict-copy">
                    <strong title={item.sourcePath}>{item.sourceName}</strong>
                    <span>{item.conflict?.kinds.includes("duplicate") ? "内容完全相同" : "目标位置名称相同"} · {formatBytes(item.size)}</span>
                    <small title={[...(item.conflict?.existingPaths || []), ...(item.conflict?.incomingPaths || [])].join("\n")}>
                      {(item.conflict?.existingPaths.length || 0) + (item.conflict?.incomingPaths?.length || 0)} 个重复位置：{[
                        ...(item.conflict?.existingPaths || []).map((path) => path.replace(importConflictDialog.plan.root, "素材库")),
                        ...(item.conflict?.incomingPaths || []).map((path) => `本批次：${path}`)
                      ].join("；")}
                    </small>
                  </div>
                  <div className="import-conflict-actions" role="group" aria-label={`${item.sourceName} 的导入方式`}>
                    {(["overwrite", "coexist", "skip"] as ImportDecisionAction[]).map((action) => <button
                      key={action}
                      className={importConflictDialog.decisions[item.sourcePath] === action ? "active" : ""}
                      onClick={() => setImportConflictDialog((current) => current ? { ...current, decisions: { ...current.decisions, [item.sourcePath]: action } } : current)}
                    >{action === "overwrite" ? "覆盖" : action === "coexist" ? "共存" : "跳过"}</button>)}
                  </div>
                </article>
              ))}
            </div>
            <div className="dialog-actions">
              <button onClick={() => setImportConflictDialog(null)}>取消</button>
              <button className="primary" onClick={() => {
                const state = importConflictDialog
                const decisions = Object.entries(state.decisions).map(([sourcePath, action]) => ({ sourcePath, action }))
                void commitPreparedImport(state.plan, decisions)
              }}>确认导入</button>
            </div>
          </section>
        </div>
      )}
      {appDialog && (
        <div className="dialog-backdrop" onMouseDown={() => { if (!updateProgress || updateProgress.status === "failed") closeDialog(appDialog.kind === "confirm" ? false : null) }}>
          <section className={"app-dialog " + (appDialog.kind === "alert" ? "update-dialog " : "") + (appDialog.tone === "success" ? "success-dialog" : "")} role="dialog" aria-modal="true" aria-labelledby="app-dialog-title" aria-describedby={appDialog.message ? "app-dialog-message" : undefined} onMouseDown={(event) => event.stopPropagation()} onKeyDown={(event) => {
            if (appDialog.tone !== "success" || (updateProgress && updateProgress.status !== "failed")) return
            if (event.key === "Escape") { event.stopPropagation(); closeDialog(null) }
            if (event.key === "Tab") {
              const buttons = event.currentTarget.querySelectorAll<HTMLButtonElement>("button:not(:disabled)")
              const first = buttons[0], last = buttons[buttons.length - 1]
              if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus() }
              if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus() }
            }
          }}>
            <div className="dialog-title">
              {appDialog.kind === "alert" && <div className="extract-title-icon">{checkingUpdate ? <RefreshCw size={18} className="spin" /> : appDialog.tone === "success" ? <Check size={18} /> : <AlertTriangle size={18} />}</div>}
              <strong id="app-dialog-title">{appDialog.title}</strong>
              {(!updateProgress || updateProgress.status === "failed") && <button className="icon-button ghost" aria-label="关闭弹窗" onClick={() => closeDialog(appDialog.kind === "confirm" ? false : null)}><X size={16} /></button>}
            </div>
            {appDialog.message && <p id="app-dialog-message" className={appDialog.tone === "error" ? "error-notice" : undefined} role={appDialog.tone === "error" ? "alert" : undefined}>{appDialog.message}</p>}
            {updateProgress && updateProgress.status !== "failed" && <div className="update-progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={updateProgress.percent}>
              <div className="update-progress-bar"><span style={{ width: `${updateProgress.percent}%` }} /></div>
              <div className="update-progress-meta">
                <span>{updateProgress.status === "starting" ? "准备中" : `${updateProgress.percent.toFixed(1)}%`}</span>
                <span>{formatBytes(updateProgress.downloaded)} / {updateProgress.total > 0 ? formatBytes(updateProgress.total) : "正在获取大小"}</span>
                <span>{formatDownloadSpeed(updateProgress.speed)}</span>
              </div>
            </div>}
            {appDialog.kind === "input" && (appDialog.multiline
              ? <textarea autoFocus value={dialogValue} onChange={(event) => setDialogValue(event.target.value)} />
              : <input autoFocus value={dialogValue} onChange={(event) => setDialogValue(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") closeDialog(dialogValue) }} />)}
            {(!updateProgress || updateProgress.status === "failed") && <div className="dialog-actions">
              {appDialog.kind === "confirm" && <button onClick={() => closeDialog(false)}>取消</button>}
              <button className="primary" autoFocus={appDialog.tone === "success"} onClick={() => closeDialog(appDialog.kind === "confirm" ? true : appDialog.kind === "input" ? dialogValue : null)}>
                {appDialog.kind === "alert" ? "知道了" : "确认"}
              </button>
            </div>}
          </section>
        </div>
      )}
      {extractDialog && (
        <div className="dialog-backdrop" onMouseDown={() => { if (!extracting) setExtractDialog(null) }}>
          <section className="app-dialog extract-dialog" onMouseDown={(event) => event.stopPropagation()}>
            <div className="dialog-title">
              <div className="extract-title-icon">{extractDialog.app === "AI" ? <WandSparkles size={18} /> : <FileImage size={18} />}</div>
              <div className="extract-title-copy">
                <strong>{extractDialog.app === "AI" ? "Illustrator 素材提取" : "Photoshop 素材提取"}</strong>
                <span>导出到当前 Nivo Assets 素材库</span>
              </div>
              <button className="icon-button ghost" disabled={extracting} onClick={() => setExtractDialog(null)}><X size={16} /></button>
            </div>
            <label>素材名称</label>
            <input
              autoFocus
              value={extractDialog.name}
              disabled={extracting}
              placeholder="输入素材名称"
              onChange={(event) => setExtractDialog({ ...extractDialog, name: event.target.value })}
              onKeyDown={(event) => { if (event.key === "Enter" && extractDialog.name.trim()) void executeExtract() }}
            />
            <label>存入分类</label>
            <select
              value={extractDialog.category}
              disabled={extracting}
              onChange={(event) => setExtractDialog({ ...extractDialog, category: event.target.value })}
            >
              <option>未分类</option>
              {library.categories.map((item) => <option key={item}>{item}</option>)}
            </select>
            <div className={`extract-status ${extracting ? "working" : ""}`}>
              {extracting && <RefreshCw size={15} className="spin" />}
              <span>{extractDialog.status}</span>
            </div>
            <div className="dialog-actions">
              <button disabled={extracting} onClick={() => setExtractDialog(null)}>取消</button>
              <button className="primary" disabled={extracting || !extractDialog.name.trim()} onClick={() => void executeExtract()}>
                {extracting ? "正在提取" : "确认提取"}
              </button>
            </div>
          </section>
        </div>
      )}
    </main>
  )
}
