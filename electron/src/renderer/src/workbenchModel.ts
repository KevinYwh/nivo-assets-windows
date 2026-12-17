export type WorkbenchMode = "naming" | "preview" | "generate" | "export" | "tags"
export interface WorkbenchPanelProps {
  embedded?: boolean
  active?: boolean
  refreshVersion?: number
  onBusyChange?(busy: boolean): void
  onDocument?(name: string): void
}
export function contextKey(app: "PS" | "AI", value: {documentId: number; path: string}): string {
  return JSON.stringify([app, value.documentId, value.path])
}
export function nextMode(current: WorkbenchMode, direction: number, modes: WorkbenchMode[] = ["preview", "generate", "export"]): WorkbenchMode {
  return modes[(modes.indexOf(current) + direction + modes.length) % modes.length]
}
interface ScopeTarget { id: number; visible: boolean; scopeKey?: string }
interface ScopeDimension { targetsByToken: Record<string, ScopeTarget[]>; counts: Record<string, number>; visibleCounts: Record<string, number>; current: string }
export function dimensionForScope<T extends ScopeDimension>(dimension: T, keys: string[] | null): T {
  if (!dimension || keys === null) return dimension
  const targetsByToken = Object.fromEntries(Object.entries(dimension.targetsByToken).map(([token, entries]) => [token, entries.filter(entry => keys.includes(entry.scopeKey || ""))]))
  const counts = Object.fromEntries(Object.entries(targetsByToken).map(([token, entries]) => [token, entries.length]))
  const visibleCounts = Object.fromEntries(Object.entries(targetsByToken).map(([token, entries]) => [token, entries.filter(entry => entry.visible).length]))
  const visible = Object.keys(visibleCounts).filter(token => visibleCounts[token])
  return {...dimension, targetsByToken, counts, visibleCounts, current: visible.length === 1 ? visible[0] : ""}
}
export function applySwitch<T extends ScopeDimension>(dimension: T, target: string, affectedIds?: number[]): T {
  const targetsByToken = Object.fromEntries(Object.entries(dimension.targetsByToken).map(([token, entries]) => [token, entries.map(entry => affectedIds && !affectedIds.includes(entry.id) ? entry : {...entry, visible: token === target})]))
  const visibleCounts = Object.fromEntries(Object.entries(targetsByToken).map(([token, entries]) => [token, entries.filter(entry => entry.visible).length]))
  const visible = Object.keys(visibleCounts).filter(token => visibleCounts[token])
  return {...dimension, targetsByToken, visibleCounts, current: visible.length === 1 ? visible[0] : ""}
}
