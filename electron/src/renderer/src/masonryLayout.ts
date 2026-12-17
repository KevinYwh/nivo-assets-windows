export const MASONRY_GUTTER = 12

export interface FixedMasonryLayout {
  columnCount: number
  columnWidth: number
}

/**
 * Keeps the requested thumbnail width stable when the number of columns
 * changes. Masonic normally treats columnWidth as a minimum and expands the
 * remaining columns to fill the viewport, which makes cards jump larger at a
 * column-count boundary.
 */
export function fixedMasonryLayout(viewportWidth: number, requestedWidth: number, gutter = MASONRY_GUTTER): FixedMasonryLayout {
  const width = Math.max(1, Math.floor(Number.isFinite(viewportWidth) ? viewportWidth : 1))
  const preferredWidth = Math.max(1, Math.floor(Number.isFinite(requestedWidth) ? requestedWidth : 1))
  const safeGutter = Math.max(0, Math.floor(Number.isFinite(gutter) ? gutter : 0))
  const columnCount = Math.max(1, Math.floor((width + safeGutter) / (preferredWidth + safeGutter)))
  const availableColumnWidth = Math.max(1, Math.floor((width - safeGutter * (columnCount - 1)) / columnCount))
  const columnWidth = Math.min(preferredWidth, availableColumnWidth)
  return { columnCount, columnWidth }
}

export function normalizeThumbnailSize(value: number): number {
  return Math.max(96, Math.min(220, Math.round(Number.isFinite(value) ? value : 144)))
}
