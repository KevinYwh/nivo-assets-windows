export type RuleDropEdge = "before" | "after"

export function reorderByDrop<T extends { id: string }>(
  items: T[],
  sourceId: string,
  targetId: string,
  edge: RuleDropEdge
): T[] {
  if (!sourceId || !targetId || sourceId === targetId) return items
  const sourceIndex = items.findIndex((item) => item.id === sourceId)
  if (sourceIndex < 0) return items
  const next = [...items]
  const [source] = next.splice(sourceIndex, 1)
  const targetIndex = next.findIndex((item) => item.id === targetId)
  if (targetIndex < 0) return items
  next.splice(targetIndex + (edge === "after" ? 1 : 0), 0, source)
  return next
}

export function moveByStep<T extends { id: string }>(items: T[], id: string, direction: -1 | 1): T[] {
  const sourceIndex = items.findIndex((item) => item.id === id)
  const targetIndex = sourceIndex + direction
  if (sourceIndex < 0 || targetIndex < 0 || targetIndex >= items.length) return items
  const next = [...items]
  next.splice(targetIndex, 0, next.splice(sourceIndex, 1)[0])
  return next
}
