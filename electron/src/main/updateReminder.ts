import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { uptime } from "node:os"
import { dirname, join } from "node:path"

export interface UpdateReminderState {
  suppressedUntilRestart: boolean
  deferredVersion: string
  ok?: boolean
  error?: string
}

interface SavedUpdateReminder {
  schemaVersion?: number
  deferredAt?: number
  deferredVersion?: string
}

export function isUpdateReminderSuppressed({
  deferredAt,
  now = Date.now(),
  uptimeSeconds = 0,
  toleranceMs = 5000
}: {
  deferredAt?: number
  now?: number
  uptimeSeconds?: number
  toleranceMs?: number
} = {}): boolean {
  const deferred = Number(deferredAt)
  const current = Number(now)
  const uptimeMs = Math.max(0, Number(uptimeSeconds) || 0) * 1000
  if (!Number.isFinite(deferred) || deferred <= 0 || !Number.isFinite(current)) return false

  const elapsedSinceDeferred = current - deferred
  if (elapsedSinceDeferred < -Math.max(0, toleranceMs)) return false
  return elapsedSinceDeferred <= uptimeMs + Math.max(0, toleranceMs)
}

function reminderPath(userDataPath: string): string {
  return join(userDataPath, "update-reminder.json")
}

function readReminder(userDataPath: string): SavedUpdateReminder {
  try {
    return JSON.parse(readFileSync(reminderPath(userDataPath), "utf8")) as SavedUpdateReminder
  } catch {
    return {}
  }
}

export function getUpdateReminderState(
  userDataPath: string,
  now = Date.now(),
  uptimeSeconds = uptime()
): UpdateReminderState {
  const saved = readReminder(userDataPath)
  return {
    suppressedUntilRestart: isUpdateReminderSuppressed({
      deferredAt: saved.deferredAt,
      now,
      uptimeSeconds
    }),
    deferredVersion: String(saved.deferredVersion || "")
  }
}

export function deferUpdateReminder(
  userDataPath: string,
  version: string,
  now = Date.now(),
  uptimeSeconds = uptime()
): UpdateReminderState {
  const filePath = reminderPath(userDataPath)
  try {
    mkdirSync(dirname(filePath), { recursive: true })
    writeFileSync(filePath, JSON.stringify({
      schemaVersion: 1,
      deferredAt: now,
      deferredVersion: String(version || "")
    }, null, 2) + "\n", "utf8")
    return { ok: true, ...getUpdateReminderState(userDataPath, now, uptimeSeconds) }
  } catch (reason) {
    return {
      ok: false,
      suppressedUntilRestart: false,
      deferredVersion: String(version || ""),
      error: reason instanceof Error ? reason.message : "无法保存更新提醒设置。"
    }
  }
}
