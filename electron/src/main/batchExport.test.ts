import { describe, expect, it } from "vitest"
import { BatchExportController } from "./batchExport"
import type { ExportPlan } from "../shared/batchExport"
const plan: ExportPlan = {planId: "p", conflicts: [], skipped: [], items: [0,1,2].map(index => ({index, board: "图", language: "DE", path: `${index}.jpg`}))}
describe("batch export task boundaries", () => {
  it("cancels between images and retains completed output", async () => {
    const controller = new BatchExportController(), progress: number[] = []
    const result = await controller.execute(plan, async index => {controller.cancel(); return {path: `${index}.jpg`}}, p => progress.push(p.completed))
    expect(result.completed).toEqual(["0.jpg"])
    expect(result.cancelled).toBe(true)
    expect(controller.busy).toBe(false)
    expect(progress).toEqual([0,1])
  })
  it("continues ordinary image failures, stops stale documents", async () => {
    const controller = new BatchExportController()
    const result = await controller.execute(plan, async index => {if (index === 0) throw Error("无法写入图片"); return {path: `${index}.jpg`}}, () => {})
    expect(result.failed).toHaveLength(1); expect(result.completed).toHaveLength(2)
    const stale = await controller.execute(plan, async () => {throw Error("文档变化，请重新扫描")}, () => {})
    expect(stale.failed).toHaveLength(1); expect(stale.completed).toHaveLength(0)
  })
  it("rejects overlapping work and releases lock on failure", async () => {
    const controller = new BatchExportController()
    await expect(controller.exclusive(async () => controller.exclusive(async () => 1))).rejects.toThrow("批量导出正在处理")
    expect(controller.busy).toBe(false)
  })
})
