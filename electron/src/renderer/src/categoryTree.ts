export type CategoryDropEdge = "before" | "inside" | "after"

function parentOf(category: string): string {
  return category.split("/").filter(Boolean).slice(0, -1).join("/")
}

function labelOf(category: string): string {
  return category.split("/").filter(Boolean).at(-1) || category
}

function includesCategory(parent: string, child: string): boolean {
  return child === parent || child.startsWith(parent + "/")
}

export function categoryDropEdgeForPointer(target: string, clientY: number, top: number, height: number): CategoryDropEdge {
  if (target === "未分类") return "inside"
  const ratio = (clientY - top) / Math.max(height, 1)
  return ratio < .27 ? "before" : ratio > .73 ? "after" : "inside"
}

export function categoryMovePlacement(categories: string[], source: string, target: string, edge: CategoryDropEdge): {
  targetParent: string
  targetCategory: string
  before?: string
} {
  const targetParent = target === "未分类" ? "" : edge === "inside" ? target : parentOf(target)
  if (targetParent === source || targetParent.startsWith(source + "/")) throw new Error("分类不能移动到自身或自身的子分类中。")
  const siblings = categories.filter((item) => parentOf(item) === targetParent && !includesCategory(source, item))
  let before: string | undefined
  if (target !== "未分类" && edge === "before") before = target
  if (target !== "未分类" && edge === "after") {
    const index = siblings.indexOf(target)
    before = index >= 0 ? siblings[index + 1] : undefined
  }
  return {
    targetParent,
    targetCategory: targetParent ? `${targetParent}/${labelOf(source)}` : labelOf(source),
    before
  }
}
