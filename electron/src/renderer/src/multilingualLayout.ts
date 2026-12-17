import type { MultilingualGroup, MultilingualText, TextRegion } from "../../shared/multilingual"

type Bounds = [number, number, number, number]
const usable = (value: number[]): value is Bounds => value.length === 4 && value.every(Number.isFinite) && value[2] > value[0] && value[3] > value[1]
const intersects = (a: Bounds, b: Bounds) => Math.min(a[2], b[2]) - Math.max(a[0], b[0]) > 1 && Math.min(a[3], b[3]) - Math.max(a[1], b[1]) > 1
const intervalOverlap = (a0: number, a1: number, b0: number, b1: number) => Math.min(a1, b1) - Math.max(a0, b0) > 1
const clearance = (distance: number) => Math.min(8, Math.max(0, distance / 2))

/** A safety constraint, never a request to move/resize the Photoshop layer.
 * Native paragraph frames remain authoritative. Point-text lanes are bounded
 * by the existing anchor, board and previously non-overlapping neighbours.
 */
export function suggestPreservedRegion(text: MultilingualText, group: MultilingualGroup, board: number[]): TextRegion {
  if (text.frame) return {...text.frame}
  const fallbackX = Number.isFinite(text.position[0]) ? text.position[0] : 0
  const fallbackY = Number.isFinite(text.position[1]) ? text.position[1] : 0
  const original = usable(text.rect) ? text.rect : [fallbackX, fallbackY, fallbackX + 1, fallbackY + 1] as Bounds
  const canvas = usable(board) ? board : original
  const anchorX = Number.isFinite(text.position[0]) ? text.position[0] : (original[0] + original[2]) / 2
  const obstacles = [
    ...group.texts.filter((other) => other.id !== text.id).map((other) => other.rect),
    ...group.graphics.map((graphic) => graphic.rect),
    ...(group.scene || []).map((graphic) => graphic.rect),
  ].filter(usable).filter((bounds) => !intersects(original, bounds))
  // A background or an already-overlapping icon isn't a new obstruction. It
  // must not collapse the available lane or relocate an existing composition.
  let left = canvas[0], right = canvas[2]
  for (const obstacle of obstacles) {
    if (!intervalOverlap(original[1], original[3], obstacle[1], obstacle[3])) continue
    if (obstacle[2] <= original[0]) left = Math.max(left, obstacle[2] + clearance(original[0] - obstacle[2]))
    if (obstacle[0] >= original[2]) right = Math.min(right, obstacle[0] - clearance(obstacle[0] - original[2]))
  }
  let x: number, end: number
  if (text.alignment.includes("CENTER")) {
    const half = Math.max(0, Math.min(anchorX - left, right - anchorX))
    x = anchorX - half; end = anchorX + half
  } else if (text.alignment.includes("RIGHT")) {
    x = left; end = Math.min(right, Math.max(anchorX, original[2]))
  } else {
    x = Math.max(left, Math.min(anchorX, original[0])); end = right
  }
  // Do not manufacture a narrow lane if the source is already outside its
  // board. Retain its extents and let the renderer report the existing issue.
  if (!Number.isFinite(x) || !Number.isFinite(end) || end - x < 1) {x = original[0]; end = original[2]}
  const top = original[1]
  let bottom = canvas[3]
  for (const obstacle of obstacles) {
    if (obstacle[1] < original[3] || !intervalOverlap(x, end, obstacle[0], obstacle[2])) continue
    bottom = Math.min(bottom, obstacle[1] - clearance(obstacle[1] - original[3]))
  }
  // Preserve the source's existing ink. A safety limit may not cut through the
  // source itself; new translations exceeding the limit are reported by PS.
  bottom = Math.max(original[3], bottom)
  return {x, y: top, width: Math.max(1, end - x), height: Math.max(1, bottom - top)}
}
