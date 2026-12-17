import type { ExportPlan, ExportProgress, ExportResult } from "../shared/batchExport"

/** One-image boundaries let cancellation run without interrupting native restoration. */
export class BatchExportController {
  busy = false
  private cancelled = false
  async exclusive<T>(work: () => Promise<T>): Promise<T> {
    if (this.busy) throw new Error("批量导出正在处理，请等待当前任务完成。")
    this.busy = true
    try { return await work() } finally { this.busy = false }
  }
  cancel(): void { this.cancelled = true }
  async execute(plan: ExportPlan, item: (index: number) => Promise<{path: string}>, progress: (value: ExportProgress) => void): Promise<ExportResult> {
    return this.exclusive(async () => {
      this.cancelled = false
      const start = Date.now(), result: ExportResult = {completed: [], failed: [], cancelled: false, remaining: plan.items.length}
      for (const row of plan.items) {
        if (this.cancelled) { result.cancelled = true; break }
        progress({stage: "正在导出", completed: result.completed.length + result.failed.length, total: plan.items.length, current: `${row.language || "通用"} / ${row.board}`, elapsedMs: Date.now() - start})
        try { result.completed.push((await item(row.index)).path) }
        catch (error) {
          const message = error instanceof Error ? error.message : String(error)
          result.failed.push({path: row.path, message})
          // A stale document or failed restoration invalidates the remaining native work.
          if (/重新扫描|RESTORE_FAILED|超时|后端已退出|通信失败/.test(message)) break
        }
      }
      result.remaining = plan.items.length - result.completed.length - result.failed.length
      progress({stage: result.cancelled || result.remaining ? "已停止" : "导出结束", completed: result.completed.length + result.failed.length, total: plan.items.length, current: "", elapsedMs: Date.now() - start})
      return result
    })
  }
}
