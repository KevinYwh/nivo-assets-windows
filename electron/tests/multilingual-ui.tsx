import React,{useState} from "react"
import {createRoot} from "react-dom/client"
import {MultilingualDialog} from "../src/renderer/src/MultilingualDialog"
import {AIServiceSettings} from "../src/renderer/src/AIServiceSettings"
import type {MultilingualScan, MultilingualWorkbook} from "../src/shared/multilingual"
import "../src/renderer/src/styles.css"
import "../src/renderer/src/nivo-v6.css"
import "../src/renderer/src/nivo-suite-foundation.css"

const workbook: MultilingualWorkbook = {
  path:"test.xlsx", fingerprint:"fixture", sheets:["需求"], sheet:"需求", headerRow:2, labelColumn:"H",
  columns:{EN:"L",DE:"M",FR:"N"}, headings:[],
  rows:[{row:7,label:"9档+触控+Boost",key:"feature7",texts:{EN:"Boost\n9 Power Levels\nTouch Control",DE:"Boost\n9 Leistungsstufen\nTouch-Bedienung",FR:"Boost\n9 niveaux de puissance\nCommande tactile"}}]
}
const scan: MultilingualScan = {
  documentId:1, document:"多画板项目测试副本.psd", path:"fixture.psd",
  boards:Array.from({length:40},(_,index)=>({id:index+1,name:`型号A／卖点图 ${index+1} · 9档+触控+Boost`,rect:[0,0,2500,2500],groups:[{
    id:index*10+1000,parentId:index+1,boardId:index+1,name:"EN",language:"EN",signature:`g${index}`,visible:true,issues:[],graphics:[{id:90,rect:[1919,353,2130,564]}],
    texts:["Boost","9 Power\rLevels","Touch\rControl"].map((text,i)=>({id:index*100+i+10000,name:text,text,indexPath:[i],rect:[1893,623+i*600,2157,762+i*600],font:"FilsonPro-Regular",size:54.7276,alignment:"Justification.CENTER",position:[2026,681+i*600],mixed:false,missingFont:false,locked:false}))
  }]}))
}
if(location.search.includes("ai=1")){
  workbook.rows=[{row:7,key:"semantic",label:"Water",texts:{EN:"Pure water\nEasy care",DE:"Einfache Pflege\nReines Wasser",FR:"Soins faciles\nEau pure"}}]
  for(const board of scan.boards)board.groups[0].texts=board.groups[0].texts.slice(0,2).map((text,index)=>({...text,name:index?"Easy care":"Pure water",text:index?"Easy care":"Pure water"}))
}
let ai={configured:false,enabled:false,persistent:true,consent:false,model:"deepseek-flash"}
window.nivo = {
  system:{openExternal:async()=>{}},
  multilingual:{chooseWorkbook:async()=>"test.xlsx",loadProject:async()=>null,saveProject:async()=>{},aiStatus:async()=>ai,onAIProgress:()=>()=>{},aiConfigure:async(patch:any)=>{
    ai=patch.clear?{...ai,configured:false,enabled:false,consent:false}:{...ai,...(patch.key?{configured:true}:{}),...(patch.consent?{consent:true}:{}),...(patch.enabled!==undefined?{enabled:patch.enabled}:{})};return {...ai}
  },aiTest:async()=>({ok:true,tokens:5}),aiCancel:async()=>{},aiRecognize:async(input:any)=>{
    document.documentElement.dataset.aiCalls=String(Number(document.documentElement.dataset.aiCalls||0)+1)
    return {tokens:30,cacheHits:39,elapsedMs:10,issues:[],groups:input.choices.map((choice:any)=>{
      const group=scan.boards.flatMap(board=>board.groups).find(group=>group.id===choice.groupId)!
      return {groupId:group.id,bindings:Object.fromEntries(group.texts.map(text=>{
        const row=workbook.rows[0],quotes=text.text==="Pure water"?{DE:"Reines Wasser",FR:"Eau pure"}:{DE:"Einfache Pflege",FR:"Soins faciles"}
        const reference=(cell:string,quote:string)=>({start:cell.indexOf(quote),end:cell.indexOf(quote)+quote.length,text:quote})
        return [text.id,{version:1,rowKey:row.key,source:reference(row.texts.EN,text.text),targets:Object.fromEntries(Object.entries(quotes).map(([code,quote])=>[code,reference(row.texts[code],quote)]))}]
      }))}
    })}
  }},
  backend:{request:async({method,params}: {method:string;params?:Record<string,unknown>})=>{
    if(method==="multilingual.scan")return scan
    if(method==="multilingual.context")return {documentId:scan.documentId,path:scan.path}
    if(method==="multilingual.readWorkbook")return workbook
    if(method==="multilingual.prepare") {
      document.documentElement.dataset.prepared=JSON.stringify(params?.choices)
      return {id:"preview",tasks:[{id:"t1",board:scan.boards[0].name,language:"DE",mode:"create",count:3}],issues:[]}
    }
    if(method==="multilingual.execute")return {language:"DE",board:scan.boards[0].name,groupId:999,mode:"create",issues:[],layers:[]}
    return {ok:true}
  }}
} as unknown as typeof window.nivo
window.nivo.ai={status:window.nivo.multilingual.aiStatus,configure:window.nivo.multilingual.aiConfigure,test:window.nivo.multilingual.aiTest}
function Fixture(){
  const [settings,setSettings]=useState(false)
  return settings?<div className="dialog-backdrop"><section className="app-dialog settings-dialog settings-dialog-ai" role="dialog" aria-modal="true" aria-label="AI 服务设置"><header><h2>AI 服务</h2><button onClick={()=>setSettings(false)}>返回多语种生成</button></header><div className="settings-layout"><nav className="settings-tabs"><button className="active">AI 服务</button></nav><div className="settings-content"><AIServiceSettings/></div></div></section></div>:<MultilingualDialog onClose={()=>{}} onOpenAISettings={()=>setSettings(true)} onComplete={async()=>{}}/>
}
createRoot(document.getElementById("root")!).render(<Fixture/> )
