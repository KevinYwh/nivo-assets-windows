import {describe,expect,it} from "vitest"
import {isParameterOnlyText,translationInvariants,validateTranslation} from "./translationEvidence"

describe("direct translation evidence",()=>{
  it.each([
    ["Up to 2,000 L","Bis zu 2.000 L"],
    ["2,000.5 ml","2.000,5 ml"],
    ["2,000 L","2\u202f000 L"],
    ["Hot water in 3 seconds","Heißwasser in 3 Sek."],
    ["45-95°C / 2000W","45–95 °C / 2000 W"],
    ["CBBEH3952-2B / H2O","CBBEH3952-2B / H2O"],
    ["2 months","2 Monate"]
  ])("allows localized invariant-preserving text %s",(source,target)=>expect(validateTranslation(source,target)).toEqual([]))
  it.each([
    ["500 ml + 2 L","500 L + 2 ml"],
    ["-5°C","5°C"],
    ["45°C and 95°F","95°C and 45°F"],
    ["CBBEH3952-2B","CBBEH3952-3B"],
    ["Heat in 3 seconds","Heat in 3 minutes"],
    ["500 ml","0.5 L"]
    ,["0.001 L","1 L"]
  ])("rejects number/unit/model mutation %s",(source,target)=>expect(validateTranslation(source,target).length).toBeGreaterThan(0))
  it("protects exact whole terms without matching inside words",()=>{
    expect(validateTranslation("SUSGREENABLE RO water","SUSGREENABLE RO Wasser",["SUSGREENABLE","RO"])).toEqual([])
    expect(validateTranslation("ROHS water","ROHS Wasser",["RO"])).toEqual([])
    expect(validateTranslation("RO water","ROHS Wasser",["RO"])).not.toEqual([])
    expect(validateTranslation("Brand Brand","Brand",["Brand"])).not.toEqual([])
    expect(validateTranslation("Brand water","brand Wasser",["Brand"])).not.toEqual([])
    expect(validateTranslation("[Brand+] water","[Brand+] Wasser",["[Brand+]"])).toEqual([])
  })
  it("protects a phrase across layout whitespace without relaxing its literal characters",()=>{
    expect(validateTranslation("Brand\rWater","Brand Water",["Brand Water"])).toEqual([])
    expect(validateTranslation("Brand Water","Brand\rWater",[" Brand\tWater "])).toEqual([])
    expect(validateTranslation("Brand\n\nWater","Brand\u00a0Water",["Brand Water"])).toEqual([])
    expect(validateTranslation("Brand\rWater","BrandWater",["Brand Water"])).not.toEqual([])
    expect(validateTranslation("Brand\rWater","Brand water",["Brand Water"])).not.toEqual([])
  })
  it.each(["2000 W","45–95°C","CBBEH3952-2B","720 × 1280","500 ml / 2 L"])("copies pure parameter %s",text=>expect(isParameterOnlyText(text)).toBe(true))
  it.each(["Heat in 3 seconds","3 in 1","2 years warranty","Boost","EN"])("does not misclassify prose %s",text=>expect(isParameterOnlyText(text)).toBe(false))
  it("rejects empty, non-text, control characters and excessive output",()=>{
    for(const target of ["",null,12,"safe\u0000text","a".repeat(2100)])expect(validateTranslation("safe",target).length).toBeGreaterThan(0)
    expect(translationInvariants("-5°C")).not.toEqual(translationInvariants("5°C"))
  })
})
