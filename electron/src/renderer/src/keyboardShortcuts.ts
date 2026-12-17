export interface ShortcutKeyState {
  key: string
  ctrlKey: boolean
  metaKey: boolean
  altKey: boolean
}

export function isSelectAllShortcut(event: ShortcutKeyState): boolean {
  return (event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === "a"
}
