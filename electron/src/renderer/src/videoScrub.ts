export function pointerScrubRatio(clientX: number, left: number, width: number): number {
  if (!Number.isFinite(clientX) || !Number.isFinite(left) || !Number.isFinite(width) || width <= 0) return 0
  return Math.max(0, Math.min(1, (clientX - left) / width))
}

export function scrubTimeForRatio(ratio: number, duration: number): number {
  if (!Number.isFinite(ratio) || !Number.isFinite(duration) || duration <= 0) return 0
  const clampedRatio = Math.max(0, Math.min(1, ratio))
  return Math.min(clampedRatio * duration, Math.max(0, duration - Math.min(.04, duration)))
}
