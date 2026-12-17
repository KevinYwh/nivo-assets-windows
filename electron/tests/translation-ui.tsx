import React from "react"
import {createRoot} from "react-dom/client"
import {TranslationDialog} from "../src/renderer/src/TranslationDialog"
import type {MultilingualScan} from "../src/shared/multilingual"
import type {TranslationInput,TranslationProgress,TranslationResult} from "../src/shared/translation"
import "../src/renderer/src/styles.css"
import "../src/renderer/src/nivo-v6.css"
import "../src/renderer/src/nivo-suite-foundation.css"

const scan:MultilingualScan={documentId:1,document:"EN 项目测试副本.psd",path:"fixture.psd",boards:Array.from({length:3},(_,i)=>({
  id:i+1,name:`同名卖点图 ${i+1}`,rect:[0,0,900,900],groups:[{
    id:100+i,name:"EN",language:"EN",parentId:i+1,boardId:i+1,signature:`group${i}`,path:`型号 A / 同名卖点 / EN`,visible:i!==1,
    graphics:[],issues:i===2?["混合文字样式，暂不支持自动写入"]:[],
    texts:["Pure water","500 ml"].map((text,j)=>({id:1000+i*10+j,name:text,text,indexPath:[j],rect:[100,100+j*80,300,140+j*80],font:"ArialMT",size:24,alignment:"CENTER",position:[200,140+j*80],mixed:i===2,missingFont:false,locked:false}))
  },...(i===1?[{id:200,name:"DE",language:"DE",parentId:2,boardId:2,signature:"designer",visible:true,graphics:[],issues:[],texts:[]}]:[])]
}))}
const counters={translations:0,prepares:0,executes:0,cancels:0,refreshes:0,scans:0}
if(location.search.includes("styled")){
  const group=scan.boards[0].groups[0],text=group.texts[0]
  text.mixed=true;text.styleRuns=[{id:"s0",start:0,end:5,text:"Pure "},{id:"s1",start:5,end:10,text:"water"}]
  group.issues=[`${text.name}：包含混合文字样式，需要手动处理`]
}
const publish=()=>document.documentElement.dataset.calls=JSON.stringify(counters)
let listener:((p:TranslationProgress)=>void)|undefined,finish:((result:TranslationResult)=>void)|undefined
const translated=(input:TranslationInput):TranslationResult=>({jobId:input.jobId,groups:scan.boards.flatMap(board=>board.groups.filter(g=>input.groupIds.includes(g.id)&&g.language==="EN").map(group=>({
  groupId:group.id,signature:group.signature,sourceLanguage:"EN" as const,texts:group.texts.map(t=>({layerId:t.id,source:t.text,translations:Object.fromEntries(input.targetLanguages.map(code=>[code,t.text==="500 ml"?t.text:code==="DE"?"Reines Wasser":"Eau pure"])),...(t.styleRuns?{styleSegments:Object.fromEntries(input.targetLanguages.map(code=>[code,code==="DE"?[{styleId:"s0",text:"Reines "},{styleId:"s1",text:"Wasser"}]:[{styleId:"s1",text:"Eau "},{styleId:"s0",text:"pure"}]]))}:{})}))
}))),issues:[],requests:1,tokens:60,elapsedMs:12,cacheHits:2,inputBytes:1250,usageUnknown:false})
publish()
window.nivo={
  ai:{status:async()=>({configured:true,enabled:!location.search.includes("disabled"),persistent:true,consent:true,model:"deepseek-flash"})},
  translation:{
    loadPreferences:async()=>({targetLanguages:["DE","FR"],protectedTerms:[]}),savePreferences:async()=>{},
    onProgress:(callback)=>{listener=callback;return()=>{listener=undefined}},
    translate:async(input)=>{
      counters.translations++;publish();listener?.({jobId:input.jobId,completed:0,total:4,elapsedMs:0,tokens:0,requests:1})
      const result=translated(input)
      if(location.search.includes("slow=1"))return new Promise<TranslationResult>(resolve=>{finish=resolve})
      listener?.({jobId:input.jobId,completed:4,total:4,elapsedMs:12,tokens:60,requests:1});return result
    },
    cancel:async(jobId)=>{counters.cancels++;publish();finish?.({jobId,groups:[],issues:[{message:"已取消"}],requests:1,tokens:0,elapsedMs:1,cacheHits:0,inputBytes:1000,usageUnknown:true})}
  },
  backend:{request:async({method,params}:any)=>{
    if(method==="multilingual.scan"){
      counters.scans++;publish()
      if(location.search.includes("slowscan"))await new Promise(resolve=>setTimeout(resolve,800))
      if(location.search.includes("scanfail")&&counters.scans>1)throw new Error("测试重新扫描失败")
      return params.app==="AI"?{...scan,app:"AI",document:"EN 图层测试.ai",path:"fixture.ai"}:scan
    }
    if(method==="multilingual.prepareTranslation"){
      counters.prepares++;publish();document.documentElement.dataset.prepared=JSON.stringify(params)
      return {id:"p",tasks:params.groups.flatMap((g:any)=>params.targetLanguages.filter((code:string)=>!scan.boards.flatMap(b=>b.groups).some(other=>other.id!==g.groupId&&other.parentId===scan.boards.flatMap(b=>b.groups).find(s=>s.id===g.groupId)!.parentId&&other.language===code)).map((language:string)=>({id:`${g.groupId}-${language}`,board:`同名卖点图 ${g.groupId-99}`,language,mode:"create",count:2}))),issues:[]}
    }
    if(method==="multilingual.execute"){
      counters.executes++;publish()
      if(location.search.includes("failgroup")&&counters.executes===1)throw new Error("BACKEND_ERROR: 对应单词的字号、字体或样式变化，已回滚")
      if(location.search.includes("faildocument")&&counters.executes===1)throw new Error("当前文档已切换，请重新扫描")
      if(location.search.includes("slowexecute"))await new Promise(resolve=>setTimeout(resolve,200))
      return {language:"DE",board:"测试画板",groupId:999,mode:"create",issues:[],layers:[]}
    }
    return {ok:true}
  }}
} as unknown as typeof window.nivo
createRoot(document.getElementById("root")!).render(<React.StrictMode><TranslationDialog onClose={()=>{document.documentElement.dataset.closed="1"}} onOpenAISettings={()=>{document.documentElement.dataset.settings="1"}} onComplete={async()=>{counters.refreshes++;publish()}}/></React.StrictMode>)
