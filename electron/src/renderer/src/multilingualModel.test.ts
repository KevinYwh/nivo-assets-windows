import { describe, expect, it } from "vitest"
import { autoBindChoice, bindChoice, candidateRows, contentMatch, choiceProblems, fragmentMatch, suggestRegion, targetCopy,recognitionSummary } from "./multilingualModel"
import type { MultilingualGroup, MultilingualScan, MultilingualText, MultilingualWorkbook } from "../../shared/multilingual"

const text = {id: 1, name: "Touch Control", text: "Touch\rControl", indexPath: [0], rect: [1893,623,2157,762], font: "FilsonPro-Regular", size: 54.7276, alignment: "Justification.CENTER", position: [2026,681], mixed: false, missingFont: false, locked: false} satisfies MultilingualText
const group: MultilingualGroup = {id: 10, name: "EN", language: "EN", parentId: 100, boardId: 100, signature: "a", visible: true, texts: [text, {...text,id:2,name:"Boost",text:"Boost"}], graphics: [{id:20,rect:[1919,1086,2130,1297]}], issues: []}
const scan: MultilingualScan = {documentId: 1, document: "sample", path: "a.psd", boards: [{id:100,name:"卖点",rect:[0,0,2500,2500],groups:[group]}]}
const book: MultilingualWorkbook = {path:"copy.xlsx",sheet:"Sheet1",sheets:["Sheet1"],headerRow:2,labelColumn:"H",columns:{EN:"L",DE:"M"},headings:[],fingerprint:"a",rows:[{row:7,label:"触控",key:"row7",texts:{EN:"Boost\nTouch Control",DE:"Boost\nTouch-Bedienung"}}]}

describe("multilingual mapping and regions", () => {
  it("reports recognized copy independently from non-writable Photoshop styles",()=>{
    const source={...group,issues:["Mixed styles need manual production"]}
    const document={...scan,boards:[{...scan.boards[0],groups:[source]}]}
    const choice=autoBindChoice(source,book,document)
    const summary=recognitionSummary([choice],document,book)
    expect(summary.sources).toBe(2);expect(summary.translations).toBe(2);expect(summary.pending.size).toBe(0)
    expect(choiceProblems(choice,source,book.rows[0],document,book)).toContain("Mixed styles need manual production")
  })
  it("does not equate matching line counts with translated semantic order", () => {
    const row = {...book.rows[0], texts: {EN: "Pure water\nPet care", DE: "Tierpflege\nReines Wasser"}}
    expect(targetCopy({start:0,end:1}, row, "EN", "DE")).toBeUndefined()
    expect(targetCopy({start:1,end:2}, row, "EN", "DE")).toBeUndefined()
    // Whole-cell selection is still explicit and does not invent a split.
    expect(targetCopy({start:0,end:2}, row, "EN", "DE")).toBe("Tierpflege Reines Wasser")
  })
  it("aligns reordered translations using verbatim and numeric anchors rather than index", () => {
    const row = {...book.rows[0], texts: {EN: "Boost\n9 Power Levels\nTouch Control", DE: "Touch-Bedienung\n9 Leistungsstufen\nBoost"}}
    expect(targetCopy({start:0,end:1}, row, "EN", "DE")).toBe("Boost")
    expect(targetCopy({start:1,end:2}, row, "EN", "DE")).toBe("9 Leistungsstufen")
    expect(targetCopy({start:2,end:3}, row, "EN", "DE")).toBe("Touch-Bedienung")
  })
  it("can use explicit role labels even when translated fragment order changes", () => {
    const row = {...book.rows[0], texts: {EN: "大标题：Pure water\n小标题：Pet care", DE: "小标题：Tierpflege\n大标题：Reines Wasser"}}
    expect(targetCopy({start:0,end:1}, row, "EN", "DE")).toBe("大标题：Reines Wasser")
    expect(targetCopy({start:1,end:2}, row, "EN", "DE")).toBe("小标题：Tierpflege")
    const conflict = {...row, texts:{EN:"大标题：8 Power Levels\n小标题：9 Modes",DE:"大标题：9 Leistungsstufen\n小标题：8 Modi"}}
    expect(targetCopy({start:0,end:1}, conflict, "EN", "DE")).toBeUndefined()
  })
  it("refuses numeric, unit and model changes even for whole-cell or role-based correspondence", () => {
    for (const [source, target] of [["8 Power Levels", "9 Leistungsstufen"], ["500 ml", "500 L"], ["CBBEH392B", "CBBEH392BF"], ["12 Months", "12 Jahre"], ["500 ml and 2 L", "500 L und 2 ml"], ["-5°C", "5°C"]]) {
      const row = {...book.rows[0], texts: {EN:source,DE:target}}
      expect(targetCopy({start:0,end:1}, row, "EN", "DE")).toBeUndefined()
    }
  })
  it("never resolves ambiguous repeated phrases by group majority alone", () => {
    const workbook = {...book, rows: [
      {...book.rows[0], key:"one", texts:{EN:"Shared phrase\nUnique first feature\nUnique second feature",DE:"Gemeinsam\nErstes Merkmal\nZweites Merkmal"}},
      {...book.rows[0], key:"two", texts:{EN:"Shared phrase\nOther unique detail",DE:"Gemeinsam\nAnderes Detail"}},
    ]}
    const source = {...group, texts:["Shared phrase","Unique first feature","Unique second feature","Other unique detail"].map((value,i)=>({...text,id:i+1,text:value}))}
    const document = {...scan, boards:[{...scan.boards[0],groups:[source]}]}
    const choice = autoBindChoice(source, workbook, document)
    expect(choice.bindings[1].start).toBe(-1)
    expect(choice.bindings[2].rowKey).toBe("one")
    expect(choice.bindings[4].rowKey).toBe("two")
  })
  it("uses a completely covered row and a unique companion to distinguish a repeated benefit", () => {
    const workbook = {...book, rows: [
      {...book.rows[0], key:"benefits", texts:{EN:"✓ Cleaner tasting water\n✓ Helps reduce limescale",DE:"Reineres Wasser\nReduziert Kalk"}},
      {...book.rows[0], key:"comparison", texts:{EN:"Filter Pitcher\nHelps reduce limescale\nOther performance",DE:"Filterkanne\nReduziert Kalk\nAndere Leistung"}},
    ]}
    const source = {...group,texts:[{...text,id:1,text:"Cleaner tasting water"},{...text,id:2,text:"Helps reduce limescale"}]}
    const choice=autoBindChoice(source,workbook,{...scan,boards:[{...scan.boards[0],groups:[source]}]})
    expect(choice.bindings[2].rowKey).toBe("benefits")
  })
  it("reuses copy lookups without returning mutable cached ranges or stale workbook content", () => {
    const first=fragmentMatch("Touch Control","Boost\nTouch Control")
    first[0].start=99
    for(let i=0;i<100;i++)expect(fragmentMatch("Touch Control","Boost\nTouch Control")).toEqual([{start:1,end:2}])
    expect(fragmentMatch("Touch Control","Boost\nNew Touch Control")).toEqual([])
  })
  it("matches separate rows inside one group and ignores explicit design labels and bullets", () => {
    const workbook = {...book, rows: [
      {...book.rows[0], key: "headline", texts: {EN: "大标题：Touch Control", DE: "Touch-Bedienung"}},
      {...book.rows[0], key: "benefit", texts: {EN: "✓ Cleaner tasting water", DE: "Reineres Wasser"}},
    ]}
    const source = {...group, texts: [text, {...text, id: 2, text: "Cleaner\rtasting water"}]}
    const document = {...scan, boards: [{...scan.boards[0], groups: [source]}]}
    const choice = autoBindChoice(source, workbook, document)
    expect(choice.bindings[1].rowKey).toBe("headline")
    expect(choice.bindings[2].rowKey).toBe("benefit")
    expect(choiceProblems(choice, source, workbook.rows[0], document, workbook)).toEqual([])
  })
  it("handles a whole-cell translation and independently anchored sections without guessing unequal segments", () => {
    const row = {...book.rows[0], texts: {EN: "黑色款滤芯\nPure Water\n12 Months\n白色款滤芯\nDual Filter\nLong lasting", DE: "黑色款滤芯\nReines Wasser\n12 Monate\n白色款滤芯\nDoppelfilter langlebig"}}
    expect(targetCopy({start:2,end:3}, row, "EN", "DE")).toBe("12 Monate")
    expect(targetCopy({start:4,end:5}, row, "EN", "DE")).toBeUndefined()
    expect(targetCopy({start:0,end:6}, row, "EN", "DE")).toBe(row.texts.DE.replace(/\n/g, " "))
  })
  it("automatically associates a unique complete headline even with one text layer", () => {
    const headline = {...group, texts: [{...text, text: "Touch Control System"}]}
    const workbook = {...book, rows: [{...book.rows[0], texts: {EN: "Touch Control System", DE: "Touch-Bediensystem"}}]}
    expect(contentMatch(headline, workbook).automatic?.key).toBe("row7")
  })
  it("never automatically associates repeated copy, short generic terms or partial matches", () => {
    expect(contentMatch(group, {...book, rows: [...book.rows, {...book.rows[0], key: "duplicate"}]}).automatic).toBeUndefined()
    expect(contentMatch({...group, texts: [{...text, text: "Boost"}]}, book).automatic).toBeUndefined()
    const partial = {...group, texts: [{...text, text: "Touch Control"}, {...text, id: 2, text: "8 Power Levels"}]}
    const workbook = {...book, rows: [{...book.rows[0], texts: {EN: "Touch Control\n9 Power Levels"}}]}
    const result = contentMatch(partial, workbook)
    expect(result.automatic).toBeUndefined()
    expect(result.ranked[0].matched).toBe(1)
    expect(result.reason).toContain("需核对")
  })
  it("ranks matching content above an unrelated row regardless of table order", () => {
    const unrelated = {...book.rows[0], key: "wrong", row: 3, texts: {EN: "Automatic cleaning cycle"}}
    const result = contentMatch(group, {...book, rows: [unrelated, book.rows[0]]})
    expect(result.automatic?.key).toBe("row7")
    expect(result.ranked[0].row.key).toBe("row7")
  })
  it("matches source content across layout line breaks and independent of layer order", () => {
    expect(fragmentMatch(text.text, book.rows[0].texts.EN)).toEqual([{start:1,end:2}])
    expect(candidateRows(group,book)).toHaveLength(1)
    const choice=bindChoice(group,book.rows[0],scan,["EN","DE"])
    expect(choice.bindings[1].start).toBe(1)
    expect(choice.confirmed).toBe(false)
    expect(choiceProblems(choice,group,book.rows[0],scan)).toEqual([])
  })
  it("suggests design space wider than the English glyphs without changing typography", () => {
    const region=suggestRegion(text,group,scan.boards[0].rect)
    expect(region.width).toBeGreaterThan(text.rect[2]-text.rect[0])
    expect(region.x+region.width).toBeLessThanOrEqual(2500)
    expect(region.y+region.height).toBeLessThanOrEqual(1086)
    expect(text.size).toBe(54.7276)
  })
  it("requires explicit target layer binding when an existing translation has been edited", () => {
    const edited={...group,id:11,language:"DE",name:"DE",texts:[{...text,id:3,text:"manually edited"}]}
    const document={...scan,boards:[{...scan.boards[0],groups:[group,edited]}]}
    const choice=bindChoice(group,book.rows[0],document,["EN","DE"])
    expect(choiceProblems(choice,group,book.rows[0],document).join()).toContain("请指定目标图层")
  })
  it("does not guess when a source term repeats", () => {
    expect(fragmentMatch("Boost","Boost\nBoost")).toHaveLength(2)
    expect(candidateRows(group,{...book,rows:[{...book.rows[0],texts:{EN:"Boost\nBoost\nTouch Control"}}]})).toEqual([])
  })
  it("preserves an existing paragraph frame instead of deriving it from clipped glyph bounds", () => {
    const frame={x:100,y:250,width:300,height:100}
    expect(suggestRegion({...text,frame},group,scan.boards[0].rect)).toEqual(frame)
  })
})
