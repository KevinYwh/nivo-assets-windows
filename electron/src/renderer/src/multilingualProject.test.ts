import { existsSync, readFileSync, writeFileSync } from "node:fs"
import { describe, expect, it } from "vitest"
import { autoBindChoice, choiceProblems, suggestRegion } from "./multilingualModel"
import type { MultilingualScan, MultilingualWorkbook, MultilingualChoice } from "../../shared/multilingual"

describe.skipIf(process.env.NIVO_REAL_PROJECT !== "1" || !existsSync("test-results/oneclick-fixture.json"))("user-provided real project (read-only snapshot)", () => {
  it("prepares complete layer-based associations without individual confirmation", () => {
    const fixed = process.env.NIVO_FIXED_LAYOUT === "1"
    const data = JSON.parse(readFileSync(fixed ? "test-results/fixed-layout-choices.json" : "test-results/oneclick-fixture.json", "utf8")) as {scan: MultilingualScan; workbook: MultilingualWorkbook; choices?: MultilingualChoice[]}
    const {scan, workbook} = data
    const choices = scan.boards.flatMap((board) => board.groups.filter((group) => group.language === "EN").map((group) => {
      const choice = {...(fixed ? data.choices!.find((choice) => choice.groupId === group.id)! : autoBindChoice(group, workbook, scan)), confirmed: true}
      for (const text of group.texts) choice.bindings[text.id].region = suggestRegion(text, group, board.rect)
      const problems = choiceProblems(choice, group, workbook.rows.find((row) => row.key === choice.rowKey), scan, workbook)
      console.log(board.name, group.id, problems.length ? problems.join("；") : "AUTO READY", [...new Set(Object.values(choice.bindings).map((binding) => workbook.rows.find((r) => r.key === binding.rowKey)?.row))])
      return choice
    }))
    const ready = choices.filter((choice) => {
      const group = scan.boards.flatMap((board) => board.groups).find((g) => g.id === choice.groupId)!
      return !choiceProblems(choice, group, workbook.rows.find((row) => row.key === choice.rowKey), scan, workbook).length
    })
    expect(choices.length).toBe(16)
    expect(ready.length).toBeGreaterThanOrEqual(fixed ? 8 : 2)
    writeFileSync(fixed ? "test-results/fixed-layout-choices.json" : "test-results/oneclick-choices.json", JSON.stringify({scan, workbook, choices}))
    console.log("AUTO READY", ready.length, "/", choices.length)
  })
})
