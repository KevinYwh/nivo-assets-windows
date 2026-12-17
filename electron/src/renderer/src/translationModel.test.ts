import {describe,expect,it} from "vitest"
import type {MultilingualGroup,MultilingualScan} from "../../shared/multilingual"
import type {TranslationResult} from "../../shared/translation"
import {acceptsTranslationScan,cleanTranslationPreferences,currentTranslationGroups,editTranslation,editTranslationSegment,parseProtectedTerms,previewIsCurrent,stopAfterTranslationFailure,translationSnapshotKey,translationSources,translationWork} from "./translationModel"

const source:MultilingualGroup={id:10,name:"EN",path:"Main / EN",language:"EN",parentId:100,boardId:100,signature:"s1",visible:true,texts:[{id:20,name:"Title",text:"Pure Water",indexPath:[0],rect:[0,0,100,50],font:"ArialMT",size:24,alignment:"LEFT",position:[0,30],mixed:false,missingFont:false,locked:false}],graphics:[],issues:[]}
const scan:MultilingualScan={documentId:1,document:"test.psd",path:"test.psd",boards:[{id:100,name:"Main",rect:[0,0,1000,800],groups:[source,{...source,id:11,name:"DE",language:"DE",signature:"de"}]}]}
const result:TranslationResult={jobId:"one",groups:[{groupId:10,signature:"s1",sourceLanguage:"EN",texts:[{layerId:20,source:"Pure Water",translations:{FR:"Eau pure"}}]}],issues:[],requests:1,tokens:20,elapsedMs:500,cacheHits:0,inputBytes:100,usageUnknown:false}

describe("translation-first preview state",()=>{
  it("invalidates a preview when switching Adobe apps even if document IDs collide",()=>{
    expect(translationSnapshotKey({...scan,app:"AI"},[10],["FR"],[])).not.toBe(translationSnapshotKey({...scan,app:"PS"},[10],["FR"],[]))
    expect(cleanTranslationPreferences({targetLanguages:["DE"],protectedTerms:[],app:"AI"}).app).toBe("AI")
  })
  it("does not confuse rolled-back style drift with an externally changed document",()=>{
    expect(stopAfterTranslationFailure('BACKEND_ERROR: 对应单词的字号、字体或样式变化，已回滚')).toBe(false)
    expect(stopAfterTranslationFailure('当前文档已切换，请重新扫描')).toBe(true)
    expect(stopAfterTranslationFailure('图层文案或排版已变化，请重新扫描')).toBe(true)
    expect(stopAfterTranslationFailure('通信超时，回滚失败')).toBe(true)
    expect(stopAfterTranslationFailure('未知的 Adobe 错误')).toBe(true)
  })
  it("allows verified mixed-word styles and keeps edits bound to their original style IDs",()=>{
    const document=structuredClone(scan),text=document.boards[0].groups[0].texts[0]
    text.mixed=true;text.styleRuns=[{id:"s0",start:0,end:5,text:"Pure "},{id:"s1",start:5,end:10,text:"Water"}]
    document.boards[0].groups[0].issues=["Title：包含混合文字样式，需要手动处理"]
    expect(translationSources(document)[0].eligible).toBe(true)
    const groups=structuredClone(result.groups);groups[0].texts[0].styleSegments={FR:[{styleId:"s1",text:"Eau "},{styleId:"s0",text:"pure"}]}
    const edited=editTranslationSegment(groups,10,20,"FR",1,"pure !")
    expect(edited[0].texts[0].translations.FR).toBe("Eau pure !")
    expect(edited[0].texts[0].styleSegments?.FR[1].styleId).toBe("s0")
    expect(groups[0].texts[0].translations.FR).toBe("Eau pure")
  })
  it("rejects stale initialization and scan completions after replay, rescan or unmount",()=>{
    expect(acceptsTranslationScan({owner:1,scan:1},{owner:1,scan:1},true)).toBe(true)
    expect(acceptsTranslationScan({owner:1,scan:1},{owner:3,scan:3},true)).toBe(false)
    expect(acceptsTranslationScan({owner:3,scan:3},{owner:3,scan:4},true)).toBe(false)
    expect(acceptsTranslationScan({owner:3,scan:4},{owner:3,scan:4},false)).toBe(false)
  })
  it("selects EN sources and never charges already existing target languages",()=>{
    expect(translationSources(scan)).toHaveLength(1)
    const work=translationWork(scan,[10],["DE","FR"])
    expect(work.taskCount).toBe(1);expect(work.pending[0].missing).toEqual(["FR"])
    expect(translationWork(scan,[10],["DE"]).taskCount).toBe(0)
    expect(translationWork(scan,[],["FR"]).taskCount).toBe(0)
  })
  it("excludes unsupported or mixed source text rather than translating a partial group",()=>{
    const document={...scan,boards:[{...scan.boards[0],groups:[{...source,texts:[{...source.texts[0],mixed:true}]}]}]}
    expect(translationSources(document)[0].eligible).toBe(false)
    expect(translationWork(document,[10],["FR"]).groupCount).toBe(0)
  })
  it("invalidates a preview on selection, language, terms, source identity or document changes",()=>{
    const key=translationSnapshotKey(scan,[10],["FR"],[]),preview={key,result}
    expect(previewIsCurrent(preview,key,false)).toBe(true)
    expect(previewIsCurrent(preview,key,true)).toBe(false)
    for(const other of [translationSnapshotKey(scan,[],["FR"],[]),translationSnapshotKey(scan,[10],["IT"],[]),translationSnapshotKey(scan,[10],["FR"],["Brand"]),translationSnapshotKey({...scan,documentId:2},[10],["FR"],[])])expect(previewIsCurrent(preview,other,false)).toBe(false)
  })
  it("edits an in-memory preview without mutating its source or creating a new paid job",()=>{
    const edited=editTranslation(result.groups,10,20,"FR","Eau pure !")
    expect(edited[0].texts[0].translations.FR).toBe("Eau pure !")
    expect(result.groups[0].texts[0].translations.FR).toBe("Eau pure")
    expect(previewIsCurrent({key:"same",result:{...result,groups:edited}},"same",false)).toBe(true)
  })
  it("rejects stale, foreign, incomplete and duplicate response identities before applying",()=>{
    expect(currentTranslationGroups(result,scan,[10])).toHaveLength(1)
    expect(currentTranslationGroups(result,scan,[])).toHaveLength(0)
    expect(currentTranslationGroups({...result,groups:[{...result.groups[0],signature:"stale"}]},scan,[10])).toHaveLength(0)
    expect(currentTranslationGroups({...result,groups:[{...result.groups[0],texts:[{...result.groups[0].texts[0],source:"Different"}]}]},scan,[10])).toHaveLength(0)
    expect(currentTranslationGroups({...result,groups:[{...result.groups[0],texts:[...result.groups[0].texts,...result.groups[0].texts]}]},scan,[10])).toHaveLength(0)
    expect(currentTranslationGroups({...result,groups:[...result.groups,...result.groups]},scan,[10])).toHaveLength(0)
  })
  it("preserves multi-word protected terms and removes duplicates",()=>{
    expect(parseProtectedTerms("Nivo Assets, CBBEH392B\nNivo Assets；Brand" )).toEqual(["Nivo Assets","CBBEH392B","Brand"])
    expect(cleanTranslationPreferences({targetLanguages:["EN","DE","DE","bad"],protectedTerms:["Brand","Brand"]})).toEqual({targetLanguages:["DE"],protectedTerms:["Brand"]})
  })
})
