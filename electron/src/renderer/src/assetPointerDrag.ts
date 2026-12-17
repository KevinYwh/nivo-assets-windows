// Cancel HTML dragstart before entering this interaction. Only the OS owns an
// external drag; starting it from an active HTML drag nests two native sessions.
export function beginAssetPointerDrag(options: {
  x: number
  y: number
  count: number
  onTarget(category: string): void
  onDrop(category: string): void
  onExternal(): void
  onEnd(): void
}): () => void {
  let ended = false
  const preview = document.createElement("div")
  preview.textContent = `${options.count} 个素材`
  Object.assign(preview.style, {
    position: "fixed", pointerEvents: "none", zIndex: "2147483647",
    padding: "7px 12px", borderRadius: "6px", background: "#263744",
    color: "#fff", fontSize: "12px", boxShadow: "0 2px 8px #0004"
  })
  document.body.appendChild(preview)
  const targetAt = (x: number, y: number): string => {
    const category = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-category-drop]")?.dataset.categoryDrop
    return category && category !== "全部" ? category : ""
  }
  const position = (x: number, y: number) => {
    preview.style.left = `${x + 14}px`
    preview.style.top = `${y + 14}px`
    options.onTarget(targetAt(x, y))
  }
  const finish = () => {
    if (ended) return
    ended = true
    preview.remove()
    document.removeEventListener("mousemove", move, true)
    document.removeEventListener("mouseup", up, true)
    document.removeEventListener("keydown", key, true)
    document.documentElement.removeEventListener("mouseleave", leave)
    window.removeEventListener("blur", finish)
    options.onEnd()
  }
  const external = () => {
    if (ended) return
    finish()
    options.onExternal()
  }
  const move = (event: MouseEvent) => {
    if (!(event.buttons & 1)) return finish()
    event.preventDefault()
    if (event.clientX <= 0 || event.clientY <= 0 || event.clientX >= window.innerWidth - 1 || event.clientY >= window.innerHeight - 1) return external()
    position(event.clientX, event.clientY)
  }
  const up = (event: MouseEvent) => {
    if (event.button !== 0 || ended) return
    event.preventDefault()
    event.stopPropagation()
    const target = targetAt(event.clientX, event.clientY)
    finish()
    // A canceled HTML drag can produce a click after mouseup. Do not let it
    // change category/selection after the move has already been submitted.
    const suppressClick = (click: Event) => { click.preventDefault(); click.stopImmediatePropagation() }
    document.addEventListener("click", suppressClick, { capture: true, once: true })
    setTimeout(() => document.removeEventListener("click", suppressClick, true), 0)
    if (target) options.onDrop(target)
  }
  const key = (event: KeyboardEvent) => {
    if (event.key === "Escape") { event.preventDefault(); finish() }
  }
  const leave = (event: MouseEvent) => {
    if (event.buttons & 1) external()
    else finish()
  }
  document.addEventListener("mousemove", move, true)
  document.addEventListener("mouseup", up, true)
  document.addEventListener("keydown", key, true)
  document.documentElement.addEventListener("mouseleave", leave)
  window.addEventListener("blur", finish)
  position(options.x, options.y)
  return finish
}
