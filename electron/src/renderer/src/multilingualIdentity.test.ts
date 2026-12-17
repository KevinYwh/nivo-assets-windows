import { describe, expect, it } from "vitest"
import { restoreTargetIdentities } from "./multilingualModel"
import type { MultilingualChoice, MultilingualGroup, MultilingualScan, MultilingualText } from "../../shared/multilingual"

const text: MultilingualText={id:1,name:"Title",text:"Pure water",indexPath:[0],rect:[20,20,200,50],position:[20,45],size:24,font:"ArialMT",alignment:"LEFT",mixed:false,missingFont:false,locked:false}
const source: MultilingualGroup={id:10,parentId:100,boardId:100,name:"EN",language:"EN",signature:"unchanged",visible:true,texts:[text],graphics:[],issues:[]}
const target={...source,id:11,name:"DE",language:"DE",texts:[{...text,id:2,text:"Old translation",position:[50,80]}]}
const scan: MultilingualScan={documentId:1,document:"sample",path:"sample.psd",boards:[{id:100,name:"Feature",rect:[0,0,1000,800],groups:[source,target]}]}
const binding={start:0,end:1,rowKey:"new-row",region:{x:20,y:20,width:500,height:100},overrides:{DE:"New translation"},targetIds:{},targetRegions:{}}
const current:MultilingualChoice={groupId:10,signature:"unchanged",rowKey:"new-row",confirmed:false,selected:true,targets:["DE"],bindings:{"1":binding}}
const previous:MultilingualChoice={...current,rowKey:"old-row",bindings:{"1":{...binding,targetIds:{DE:2}}}}
describe("stable multilingual target identities",()=>{
  it("reuses verified target IDs after translated text and row identity change",()=>{
    const result=restoreTargetIdentities(current,previous,source,scan)
    expect(result.bindings[1].targetIds.DE).toBe(2)
    expect(result.bindings[1].overrides.DE).toBe("New translation")
    expect(result.rowKey).toBe("new-row")
    expect(current.bindings[1].targetIds).toEqual({})
  })
  it("does not reuse deleted IDs, changed masters or layers in a different parent",()=>{
    expect(restoreTargetIdentities(current,{...previous,signature:"stale"},source,scan)).toBe(current)
    const other={...scan,boards:[{...scan.boards[0],groups:[source,{...target,parentId:999}]}]}
    expect(restoreTargetIdentities(current,previous,source,other).bindings[1].targetIds).toEqual({})
  })
})
