import {describe,it,expect} from "vitest"
import {DEFAULT_TAG_PREFERENCES,migrateDefaultTagSuffix,validateTagPreferences} from "./imageTags"
describe("shared tag presets",()=>{
 it("defaults to no suffix and migrates only the legacy default",()=>{
  expect(DEFAULT_TAG_PREFERENCES.filenameSuffix).toBe("")
  expect(migrateDefaultTagSuffix({...DEFAULT_TAG_PREFERENCES,filenameSuffix:"-ai标签"}).filenameSuffix).toBe("")
  expect(migrateDefaultTagSuffix({...DEFAULT_TAG_PREFERENCES,filenameSuffix:"-custom"}).filenameSuffix).toBe("-custom")
  expect(validateTagPreferences(DEFAULT_TAG_PREFERENCES).filenameSuffix).toBe("")
 })
 it("shares one validated preset set and deduplicates keywords",()=>{
  const value=structuredClone(DEFAULT_TAG_PREFERENCES);value.presets[0].keywords=[" AI ","AI"]
  expect(validateTagPreferences(value).presets[0].keywords).toEqual(["AI"])
 })
 it("rejects deleted selection and malformed metadata values",()=>{
  expect(()=>validateTagPreferences({...DEFAULT_TAG_PREFERENCES,selectedPresetId:"deleted"})).toThrow()
  expect(()=>validateTagPreferences({...DEFAULT_TAG_PREFERENCES,filenameSuffix:"../bad"})).toThrow()
  expect(()=>validateTagPreferences({...DEFAULT_TAG_PREFERENCES,presets:[{id:"ok",name:"test",keywords:["\u0000"]}]})).toThrow()
 })
})
