import { execFile } from "node:child_process"
import { existsSync } from "node:fs"
import { promisify } from "node:util"
import Store from "electron-store"
import type { AppSettings, LanguagePreset, LanguagePresetMode, LanguagePresetScopeMode, NamingRuleType, NamingSettings, QuickSwitchDimension, ThemeMode } from "../shared/types"

const defaultNamingSettings: NamingSettings = {
  app: "AI",
  mode: "selected",
  separator: "-",
  numberPad: 2,
  textFormat: "保持原样",
  noSpace: false,
  rules: [
    { type: "自定义文本", value: "春促" },
    { type: "自定义文本", value: "广告素材" },
    { type: "尺寸 (WxH)", value: "" },
    { type: "数字顺位", value: "" }
  ]
}

const execFileAsync = promisify(execFile)
const defaults: AppSettings = {
  libraryPath: "",
  themeMode: "system",
  thumbnailSize: 144,
  transparentBgMode: "interface",
  languagePresets: [{
    id: "europe-five",
    name: "欧洲五语",
    mode: "groups",
    scopeMode: "unified",
    dimensions: [{ id: "language", name: "语种", tokens: ["EN", "ES", "IT", "FR", "DE"], mode: "groups" }]
  }],
  currentLanguagePresetId: "europe-five",
  namingSettings: defaultNamingSettings,
  migrationComplete: false
}

export const settingsStore = new Store<AppSettings>({ name: "nivo-assets-settings", defaults })

function cleanTokens(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value.map((token) => String(token).trim()).filter(Boolean)
}

function normalizeDimensions(value: unknown, legacyTokens: unknown, fallbackMode: LanguagePresetMode): QuickSwitchDimension[] {
  const source = Array.isArray(value) ? value : []
  const dimensions = source.flatMap((entry, index) => {
    if (!entry || typeof entry !== "object") return []
    const candidate = entry as Partial<QuickSwitchDimension>
    const tokens = cleanTokens(candidate.tokens)
    if (!tokens.length) return []
    return [{
      id: String(candidate.id || `dimension-${index + 1}`),
      name: String(candidate.name || `分类 ${index + 1}`).trim() || `分类 ${index + 1}`,
      tokens,
      mode: ["groups", "layers", "both"].includes(String(candidate.mode)) ? candidate.mode as LanguagePresetMode : fallbackMode
    }]
  })
  const tokens = cleanTokens(legacyTokens)
  return dimensions.length ? dimensions : [{ id: "language", name: "语种", tokens: tokens.length ? tokens : ["EN"], mode: fallbackMode }]
}

function normalizeLanguagePresets(value: unknown): LanguagePreset[] {
  if (!Array.isArray(value)) return defaults.languagePresets
  const presets = value.flatMap((entry, index) => {
    if (!entry || typeof entry !== "object") return []
    const candidate = entry as Partial<LanguagePreset>
    const mode: LanguagePresetMode = ["groups", "layers", "both"].includes(String(candidate.mode))
      ? candidate.mode as LanguagePresetMode
      : "groups"
    const scopeMode: LanguagePresetScopeMode = candidate.scopeMode === "individual" ? "individual" : "unified"
    return [{
      id: String(candidate.id || `preset-${index + 1}`),
      name: String(candidate.name || `快速切换 ${index + 1}`).trim() || `快速切换 ${index + 1}`,
      mode,
      scopeMode,
      dimensions: normalizeDimensions(candidate.dimensions, candidate.tokens, mode)
    }]
  })
  return presets.length ? presets : defaults.languagePresets
}

function normalizeNamingSettings(value: unknown): NamingSettings {
  if (!value || typeof value !== "object") return defaultNamingSettings
  const candidate = value as Partial<NamingSettings>
  const allowedRuleTypes: NamingRuleType[] = ["自定义文本", "数字顺位", "原画板名", "尺寸 (WxH)", "宽度", "高度", "当日时间"]
  const rules = Array.isArray(candidate.rules) ? candidate.rules.flatMap((entry) => {
    if (!entry || typeof entry !== "object") return []
    const rule = entry as { type?: unknown; value?: unknown }
    if (!allowedRuleTypes.includes(rule.type as NamingRuleType)) return []
    return [{ type: rule.type as NamingRuleType, value: String(rule.value ?? "") }]
  }) : defaultNamingSettings.rules
  return {
    app: candidate.app === "PS" ? "PS" : "AI",
    mode: candidate.mode === "all" ? "all" : "selected",
    separator: String(candidate.separator ?? "-").slice(0, 8),
    numberPad: Math.max(1, Math.min(8, Math.round(Number(candidate.numberPad) || 2))),
    textFormat: String(candidate.textFormat || "保持原样"),
    noSpace: Boolean(candidate.noSpace),
    rules
  }
}

async function readLegacyRegistry(): Promise<Record<string, string>> {
  const command = [
    "[Console]::OutputEncoding=[System.Text.UTF8Encoding]::new()",
    "$v=Get-ItemProperty -LiteralPath 'HKCU:\\Software\\Nivo\\Nivo Assets' -ErrorAction Stop",
    "[ordered]@{library_path=$v.library_path;theme_mode=$v.theme_mode;thumbnail_size=$v.thumbnail_size;transparent_bg_mode=$v.transparent_bg_mode;ps_presets_json=$v.'language_switcher/ps_presets_json';current_ps_preset_id=$v.'language_switcher/current_ps_preset_id'}|ConvertTo-Json -Compress"
  ].join(";")
  const { stdout } = await execFileAsync(
    "powershell.exe",
    ["-NoProfile", "-NonInteractive", "-Command", command],
    { windowsHide: true, encoding: "utf8" }
  )
  return JSON.parse(stdout.trim()) as Record<string, string>
}

export async function migrateLegacySettings(): Promise<void> {
  const savedPath = settingsStore.get("libraryPath")
  const needsRepair = Boolean(savedPath && (savedPath.includes("\uFFFD") || !existsSync(savedPath)))
  if (settingsStore.get("migrationComplete") && !needsRepair) return
  try {
    const values = await readLegacyRegistry()
    if (values.library_path && !values.library_path.includes("\uFFFD")) settingsStore.set("libraryPath", values.library_path)
    if (["system", "light", "dark"].includes(values.theme_mode)) settingsStore.set("themeMode", values.theme_mode as ThemeMode)
    const thumbnailSize = Number(values.thumbnail_size)
    if (Number.isFinite(thumbnailSize)) settingsStore.set("thumbnailSize", Math.max(96, Math.min(220, thumbnailSize)))
    if (["interface", "checker", "black", "white", "gray"].includes(values.transparent_bg_mode)) {
      settingsStore.set("transparentBgMode", values.transparent_bg_mode as AppSettings["transparentBgMode"])
    }
    if (values.ps_presets_json) {
      const presets = normalizeLanguagePresets(JSON.parse(values.ps_presets_json))
      if (presets.length) settingsStore.set("languagePresets", presets)
    }
    if (values.current_ps_preset_id) settingsStore.set("currentLanguagePresetId", values.current_ps_preset_id)
  } catch {
    // A clean install has no QSettings registry branch.
  }
  settingsStore.set("migrationComplete", true)
}

export function getSettings(): AppSettings {
  const libraryPath = settingsStore.get("libraryPath")
  return {
    libraryPath: libraryPath.includes("\uFFFD") ? "" : libraryPath,
    themeMode: settingsStore.get("themeMode"),
    thumbnailSize: settingsStore.get("thumbnailSize"),
    transparentBgMode: settingsStore.get("transparentBgMode"),
    languagePresets: normalizeLanguagePresets(settingsStore.get("languagePresets")),
    currentLanguagePresetId: settingsStore.get("currentLanguagePresetId"),
    namingSettings: normalizeNamingSettings(settingsStore.get("namingSettings")),
    migrationComplete: settingsStore.get("migrationComplete")
  }
}

export function updateSettings(patch: Partial<AppSettings>): AppSettings {
  if (patch.libraryPath !== undefined) settingsStore.set("libraryPath", patch.libraryPath)
  if (patch.themeMode && ["system", "light", "dark"].includes(patch.themeMode)) settingsStore.set("themeMode", patch.themeMode)
  if (patch.thumbnailSize !== undefined) settingsStore.set("thumbnailSize", Math.max(96, Math.min(220, patch.thumbnailSize)))
  if (patch.transparentBgMode) settingsStore.set("transparentBgMode", patch.transparentBgMode)
  if (patch.languagePresets?.length) settingsStore.set("languagePresets", normalizeLanguagePresets(patch.languagePresets))
  if (patch.currentLanguagePresetId !== undefined) settingsStore.set("currentLanguagePresetId", patch.currentLanguagePresetId)
  if (patch.namingSettings !== undefined) settingsStore.set("namingSettings", normalizeNamingSettings(patch.namingSettings))
  return getSettings()
}
