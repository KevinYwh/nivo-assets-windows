export interface TagPreset { id: string; name: string; keywords: string[] }
export interface TagPreferences { presets: TagPreset[]; selectedPresetId: string; filenameSuffix: string; clearExistingSubjects: boolean; keepFormat: boolean }
export const DEFAULT_TAG_PREFERENCES: TagPreferences = {presets: [{id: "synthetic-performer", name: "AI 合成人物", keywords: ["contains-synthetic-performer"]}], selectedPresetId: "synthetic-performer", filenameSuffix: "", clearExistingSubjects: false, keepFormat: true}
export function migrateDefaultTagSuffix(value: TagPreferences): TagPreferences {
  return value.filenameSuffix === "-ai标签" ? {...value, filenameSuffix: ""} : value
}
export interface ImageTagsApi {
  getPreferences(): Promise<TagPreferences>
  savePreferences(value: TagPreferences): Promise<TagPreferences>
  onChanged(callback: (value: TagPreferences) => void): () => void
}
export function validateTagPreferences(value: TagPreferences): TagPreferences {
  if (!value || !Array.isArray(value.presets) || !value.presets.length || value.presets.length > 50) throw new Error("请保留 1—50 个标签预设。")
  const ids = new Set<string>()
  const presets = value.presets.map(preset => {
    if (!preset || typeof preset.id !== "string" || !/^[a-zA-Z0-9-]{1,80}$/.test(preset.id) || ids.has(preset.id) || typeof preset.name !== "string" || !preset.name.trim() || preset.name.length > 80 || !Array.isArray(preset.keywords) || !preset.keywords.length || preset.keywords.length > 20 || preset.keywords.some(word => typeof word !== "string" || !word.trim() || word.length > 200 || /[\x00-\x1f]/.test(word))) throw new Error("标签预设名称、标识或关键词无效。")
    ids.add(preset.id)
    return {id: preset.id, name: preset.name.trim(), keywords: [...new Set(preset.keywords.map(word => word.trim()))]}
  })
  if (!ids.has(value.selectedPresetId) || typeof value.filenameSuffix !== "string" || value.filenameSuffix.length > 80 || /[<>:"/\\|?*\x00-\x1f]/.test(value.filenameSuffix) || value.filenameSuffix.endsWith(".") || typeof value.clearExistingSubjects !== "boolean" || typeof value.keepFormat !== "boolean") throw new Error("标签输出设置无效。")
  return {presets,selectedPresetId:value.selectedPresetId,filenameSuffix:value.filenameSuffix,clearExistingSubjects:value.clearExistingSubjects,keepFormat:value.keepFormat}
}
