import {installTagFixtures} from "./tag-fixture"
import React, {useState} from "react"
import {createRoot} from "react-dom/client"
import {VersionWorkbench} from "../src/renderer/src/VersionWorkbench"
import {AutoTagPanel} from "../src/renderer/src/AutoTagPanel"
import type {MultilingualScan} from "../src/shared/multilingual"
import type {TranslationInput} from "../src/shared/translation"
import type {ExportOptions} from "../src/shared/batchExport"
import "../src/renderer/src/styles.css"
import "../src/renderer/src/nivo-v6.css"
import "../src/renderer/src/nivo-suite-foundation.css"

const counters={context:0,preview:0,generationScan:0,exportScan:0,translations:0,generated:0,exported:0}
const publish=()=>{document.documentElement.dataset.calls=JSON.stringify(counters)}
let documentId=9, generated=false, exportOptions:ExportOptions, translationPreferences={targetLanguages:["DE","FR"],protectedTerms:[] as string[]}
let exportPreferences={scope:"languages" as ExportOptions["scope"],format:"jpg" as "jpg"|"png",directory:"C:\\导出测试"}
const context=()=>({documentId,path:`C:/测试/${documentId}.psd`,document:`项目 ${documentId}.psd`})
Object.assign(window,{changeWorkbenchDocument:()=>{documentId++;generated=false},seedCommerceLanguages:()=>{generated=true}})
function scan(app:"PS"|"AI"):MultilingualScan {return {...context(),app,boards:[{id:1,name:"主卖点",rect:[0,0,1200,800],groups:[{
  id:10,name:"EN",language:"EN",parentId:1,boardId:1,signature:"source",visible:true,texts:[{id:100,name:"Pure water",text:"Pure water",indexPath:[0],rect:[100,100,400,150],font:"ArialMT",size:24,alignment:"CENTER",position:[250,150],mixed:false,missingFont:false,locked:false}],graphics:[],issues:[]
},...(generated?[{id:11,name:"DE",language:"DE",parentId:1,boardId:1,signature:"new",visible:false,texts:[],graphics:[],issues:[]}]:[])]}]}}
window.nivo={
  backend:{request:async({method,params}:{method:string;params:Record<string,unknown>})=>{
    if(method==="multilingual.context"){counters.context++;publish();if(location.search.includes('offline'))throw Error('Adobe 没有运行');return context()}
    if(method==="image.autoTag"){document.documentElement.dataset.tagSuffix=String(params.filenameSuffix);await new Promise(resolve=>setTimeout(resolve,120));return {results:(params.paths as string[]).map(source=>({source,output:source.replace(/\.(jpg|png)$/,'-tag.$1'),converted:false,ok:true,error:''}))}}
    if(method==="multilingual.scan"){counters.generationScan++;publish();await new Promise(resolve=>setTimeout(resolve,60));return scan(params.app as "PS"|"AI")}
    if(method==="multilingual.prepareTranslation")return {id:"plan",issues:[],tasks:[{id:"task",board:"主卖点",language:"DE",mode:"create"}]}
    if(method==="multilingual.execute"){await new Promise(resolve=>setTimeout(resolve,180));generated=true;return {language:"DE",board:"主卖点",groupId:11,mode:"create",issues:[],layers:[]}}
    return {ok:true}
  }},
  ai:{status:async()=>({configured:true,enabled:true,consent:true,persistent:true,model:"test"})},
  translation:{
    loadPreferences:async()=>translationPreferences,savePreferences:async(value:typeof translationPreferences)=>{translationPreferences=value},
    onProgress:()=>()=>{},cancel:async()=>{},
    translate:async(input:TranslationInput)=>{counters.translations++;publish();await new Promise(resolve=>setTimeout(resolve,150));return {jobId:input.jobId,groups:[{groupId:10,signature:"source",sourceLanguage:"EN",texts:[{layerId:100,source:"Pure water",translations:Object.fromEntries(input.targetLanguages.map(code=>[code,code==="DE"?"Reines Wasser":"Eau pure"]))}]}],issues:[],requests:1,tokens:30,elapsedMs:150,cacheHits:0,inputBytes:200,usageUnknown:false}}
  },
  batchExport:{
    scan:async(app:"PS"|"AI")=>{counters.exportScan++;publish();await new Promise(resolve=>setTimeout(resolve,80));return {scanId:`scan${counters.exportScan}`,app,document:context().document,boards:[{id:1,name:"主卖点",width:1200,height:800,languages:generated?["EN","DE"]:["EN"],issues:[]},{id:2,name:"通用尺寸图",width:800,height:600,languages:[],issues:[]},{id:3,name:"仅法语画板",width:1200,height:800,languages:["FR"],issues:[]}] }},
    loadPreferences:async()=>exportPreferences,savePreferences:async(value:typeof exportPreferences)=>{exportPreferences=value},chooseDirectory:async()=>"C:\\导出测试",onProgress:()=>()=>{},cancel:async()=>{},
    prepare:async(_id:string,options:ExportOptions)=>{exportOptions=options;document.documentElement.dataset.exportOptions=JSON.stringify(options);return {planId:"export",items:[{index:0,board:"主卖点",language:"DE",path:"C:/导出测试/DE/主卖点.png"}],conflicts:[],skipped:[],taggedCount:options.tagging?.boardIds.length||0}},
    execute:async()=>{counters.exported++;publish();await new Promise(resolve=>setTimeout(resolve,180));return {completed:[exportOptions.directory+"/DE/主卖点.png"],failed:[],remaining:0,cancelled:false}}
  },automaticTag:{chooseImages:async()=>['C:/图片/场景.jpg','C:/图片/透明.png'],chooseOutputDirectory:async()=>"C:/输出"},library:{open:async()=>{},reveal:async()=>{},pathsFromFiles:()=>[]}
} as unknown as typeof window.nivo

function Fixture(){
  const commerce=location.search.includes('commerce')
  const [app,setApp]=useState<"PS"|"AI">("PS"),[preview,setPreview]=useState<ReturnType<typeof context>|null>(null),[busy,setBusy]=useState(false),[version,setVersion]=useState(0)
  const [tagBusy,setTagBusy]=useState(false)
  return <div className="version-test-host"><aside className="version-test-nav"><span>Nivo Assets</span><button disabled={busy}>素材库</button><button aria-current="page" disabled={busy}>{commerce?'电商':'版本'}</button></aside><VersionWorkbench app={app} naming={commerce?<section className="naming-workspace"><aside className="naming-settings"><div className="section-title"><strong>目标与格式</strong></div><label>作用范围<select><option>所有画板</option></select></label><label>连接符<input defaultValue="-"/></label><label className="check-row"><input type="checkbox"/>清除所有空格</label></aside><section className="rules-panel"><div className="rules-header"><strong>命名规则组合器</strong></div><div className="rules-list"><div className="rule-row"><select><option>自定义文本</option></select><input defaultValue="春促"/></div></div><div className="rules-footer"><button>新增规则</button><button className="primary">执行批量命名</button></div></section></section>:undefined} tagging={commerce?<AutoTagPanel onBusyChange={setTagBusy}/>:undefined} previewDocument={preview?.document} previewDocumentId={preview?.documentId} previewVersion={version} previewBusy={tagBusy} previewStatus="文档已连接 · 不调用 AI" tokens={["EN","DE","FR"]} onAppChange={async value=>{setApp(value);setPreview(null)}} onRefreshPreview={async()=>{counters.preview++;publish();setPreview(context())}} onInvalidatePreview={()=>setPreview(null)} onBusyChange={setBusy} onOpenAISettings={()=>{document.documentElement.dataset.settings="1"}} onGenerated={async()=>{counters.generated++;publish();setPreview(context())}}>
    <section className="language-workspace"><aside className="language-settings"><div className="section-title"><div><strong>切换范围</strong><span>{app==="AI"?"按父级图层范围":"按画板范围"}</span></div></div><label>作用范围<select><option>全部匹配对象</option></select></label><div className="version-scope-list"><label><input type="checkbox" checked readOnly/>主卖点</label></div><details className="version-advanced"><summary>识别预设与范围</summary><p>保留自定义分类设置</p></details></aside><section className="language-content"><div className="rules-header"><strong>语种</strong></div><div className="quick-switch-button-grid"><button onClick={()=>setVersion(value=>value+1)}>EN</button><button onClick={()=>setVersion(value=>value+1)}>DE</button></div><div className="rules-header"><strong>型号</strong></div><div className="quick-switch-button-grid"><button>型号 A</button><button>型号 B</button></div></section></section>
  </VersionWorkbench></div>
}
installTagFixtures()
createRoot(document.getElementById("root")!).render(<React.StrictMode><Fixture/></React.StrictMode>)
