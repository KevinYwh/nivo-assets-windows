import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { deferUpdateReminder, getUpdateReminderState, isUpdateReminderSuppressed } from "./updateReminder"

const temporaryDirectories: string[] = []

afterEach(() => {
  temporaryDirectories.splice(0).forEach((directory) => rmSync(directory, { recursive: true, force: true }))
})

describe("update reminder", () => {
  it("suppresses reminders only during the same Windows boot", () => {
    expect(isUpdateReminderSuppressed({ deferredAt: 1_000_000, now: 1_120_000, uptimeSeconds: 240 })).toBe(true)
    expect(isUpdateReminderSuppressed({ deferredAt: 1_000_000, now: 1_120_000, uptimeSeconds: 60 })).toBe(false)
  })

  it("persists the deferred version and restores the reminder state", () => {
    const directory = mkdtempSync(join(tmpdir(), "nivo-update-reminder-"))
    temporaryDirectories.push(directory)

    const deferred = deferUpdateReminder(directory, "2.1.0", 2_000_000, 400)
    expect(deferred).toMatchObject({ ok: true, suppressedUntilRestart: true, deferredVersion: "2.1.0" })
    expect(getUpdateReminderState(directory, 2_030_000, 430)).toMatchObject({ suppressedUntilRestart: true, deferredVersion: "2.1.0" })
    expect(getUpdateReminderState(directory, 2_030_000, 10).suppressedUntilRestart).toBe(false)
  })
})
