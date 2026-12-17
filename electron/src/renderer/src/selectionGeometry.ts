export interface SelectionRect {
  left: number
  top: number
  right: number
  bottom: number
}

export function rectsIntersect(a: SelectionRect, b: SelectionRect): boolean {
  return a.left <= b.right && a.right >= b.left && a.top <= b.bottom && a.bottom >= b.top
}
