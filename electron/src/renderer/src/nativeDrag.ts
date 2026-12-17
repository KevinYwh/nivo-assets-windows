export interface RendererDragPosition {
  clientX: number
  clientY: number
  viewportWidth: number
  viewportHeight: number
  relatedTargetInside: boolean
  hitTargetInside: boolean
}

const VIEWPORT_EXIT_TOLERANCE = 1

export function hasDragLeftRenderer(position: RendererDragPosition): boolean {
  if (position.relatedTargetInside) return false

  const reachedViewportEdge = position.clientX <= VIEWPORT_EXIT_TOLERANCE
    || position.clientY <= VIEWPORT_EXIT_TOLERANCE
    || position.clientX >= position.viewportWidth - VIEWPORT_EXIT_TOLERANCE
    || position.clientY >= position.viewportHeight - VIEWPORT_EXIT_TOLERANCE

  // Chromium can clamp dragleave coordinates to the last in-window pixel.
  // Treat the viewport edge as an exit even when elementFromPoint still returns
  // the element under that clamped coordinate.
  return reachedViewportEdge || !position.hitTargetInside
}
