import {describe,it,expect,vi} from "vitest"
import {DeepSeekClient} from "./deepseek"
import type {AIRecognitionInput} from "../shared/multilingual"

function fixture():AIRecognitionInput {
  const group={id:10,name:"EN",language:"EN",parentId:1,boardId:1,signature:"source",visible:true,graphics:[],issues:[],texts:[{id:20,name:"private-layer-name",text:"Pure water",indexPath:[0],rect:[0,0,100,20],font:"ArialMT",size:24,alignment:"CENTER",position:[50,20],mixed:false,missingFont:false,locked:false}]}
  return {jobId:"job",workbook:{path:"C:/private/client.xlsx",fingerprint:"file",sheet:"需求",sheets:[],headerRow:2,labelColumn:"H",columns:{EN:"L",DE:"M"},headings:[{column:"D",label:"SECRET NOTE"}],rows:[{key:"row",row:7,label:"water",texts:{EN:"Pure water",DE:"Reines Wasser",D:"SECRET NOTE"}}]},scan:{documentId:1,document:"PRIVATE.psd",path:"C:/private/PRIVATE.psd",boards:[{id:1,name:"private-board",rect:[0,0,900,900],groups:[group]}]},choices:[{groupId:10,signature:"source",rowKey:"",confirmed:false,selected:true,targets:["DE"],bindings:{}}]}
}
const valid={bindings:[{layer:"t0",row:"r0",source:"Pure water",targets:{DE:"Reines Wasser"}}]}
const response=(value:unknown=valid,reason="stop")=>new Response(JSON.stringify({choices:[{finish_reason:reason,message:{content:JSON.stringify(value)}}],usage:{total_tokens:30}}),{status:200})
describe("DeepSeek original-copy alignment",()=>{
  it("sends only anonymized required text and returns source references",async()=>{
    const fetcher=vi.fn().mockResolvedValue(response())
    const result=await new DeepSeekClient(()=>"test-key",fetcher).recognize(fixture())
    const [url,request]=fetcher.mock.calls[0],body=JSON.parse(request.body)
    expect(url).toBe("https://api.deepseek.com/chat/completions")
    expect(body.model).toBe("deepseek-flash");expect(body.thinking).toEqual({type:"disabled"})
    expect(request.body).not.toMatch(/private|SECRET NOTE|PRIVATE.psd|test-key/)
    expect(result.groups[0].bindings[20].targets.DE).toEqual({start:0,end:13,text:"Reines Wasser"})
    expect(result.tokens).toBe(30)
  })
  it("deduplicates concurrent same-content boards and invalidates changed copy",async()=>{
    const input=fixture(),fetcher=vi.fn().mockImplementation(async()=>response()),client=new DeepSeekClient(()=>"key",fetcher)
    input.scan.boards[0].groups.push({...input.scan.boards[0].groups[0],id:11,texts:[{...input.scan.boards[0].groups[0].texts[0],id:21,text:"Pure\rwater"}]})
    input.choices.push({...input.choices[0],groupId:11})
    const first=await client.recognize(input)
    expect(first.groups).toHaveLength(2);expect(fetcher).toHaveBeenCalledTimes(1)
    expect(first.groups[1].bindings[21]).toBeDefined()
    await client.recognize({...input,jobId:"again"});expect(fetcher).toHaveBeenCalledTimes(1)
    input.workbook.rows[0].label="changed feature"
    await client.recognize({...input,jobId:"changed"});expect(fetcher).toHaveBeenCalledTimes(2)
  })
  it.each([401,403,402,400])("does not retry HTTP %i",async(status)=>{
    const fetcher=vi.fn().mockResolvedValue(new Response("private provider message",{status}))
    const operation=new DeepSeekClient(()=>"sensitive-key",fetcher).recognize(fixture())
    if(status===400)expect((await operation).issues.join()).toContain("HTTP 400")
    else await expect(operation).rejects.toThrow(/密钥|余额/)
    expect(fetcher).toHaveBeenCalledTimes(1)
  })
  it("retries rate limiting with bounded backoff",async()=>{
    vi.useFakeTimers()
    try {const fetcher=vi.fn().mockResolvedValueOnce(new Response("",{status:429})).mockResolvedValueOnce(response())
      const operation=new DeepSeekClient(()=>"key",fetcher).recognize(fixture());await vi.advanceTimersByTimeAsync(1001)
      expect((await operation).groups).toHaveLength(1);expect(fetcher).toHaveBeenCalledTimes(2)
    }finally{vi.useRealTimers()}
  })
  it("rejects invented copy and permits only one thinking verification",async()=>{
    const fetcher=vi.fn().mockImplementation(async()=>response({bindings:[{...valid.bindings[0],targets:{DE:"Invented translation"}}]}))
    const result=await new DeepSeekClient(()=>"key",fetcher).recognize(fixture())
    expect(result.groups).toHaveLength(0);expect(result.issues.join()).toContain("不在原表")
    expect(fetcher).toHaveBeenCalledTimes(2)
    expect(JSON.parse(fetcher.mock.calls[1][1].body).thinking).toEqual({type:"enabled"})
  })
  it("rejects swapped numbers and units even when the substring exists",async()=>{
    const input=fixture();input.scan.boards[0].groups[0].texts[0].text="500 ml + 2 L"
    input.workbook.rows[0].texts={EN:"500 ml + 2 L",DE:"500 L + 2 ml"}
    const fetcher=vi.fn().mockImplementation(async()=>response({bindings:[{layer:"t0",row:"r0",source:"500 ml + 2 L",targets:{DE:"500 L + 2 ml"}}]}))
    const result=await new DeepSeekClient(()=>"key",fetcher).recognize(input)
    expect(result.groups).toHaveLength(0);expect(result.issues.join()).toContain("单位")
  })
  it.each(["length","content_filter"])("rejects incomplete result %s",async(reason)=>{
    const fetcher=vi.fn().mockResolvedValue(response(valid,reason))
    const result=await new DeepSeekClient(()=>"key",fetcher).recognize(fixture())
    expect(result.groups).toHaveLength(0);expect(result.issues.join()).toContain("不完整")
  })
  it.each(["", "{", "null"])("rejects empty or invalid structured output %j",async(content)=>{
    const fetcher=vi.fn().mockImplementation(async()=>new Response(JSON.stringify({choices:[{finish_reason:"stop",message:{content}}],usage:{total_tokens:5}}),{status:200}))
    const result=await new DeepSeekClient(()=>"key",fetcher).recognize(fixture())
    expect(result.groups).toHaveLength(0);expect(result.issues.length).toBeGreaterThan(0)
  })
  it("cancels in-flight requests without accepting a result",async()=>{
    const fetcher=vi.fn((_url,options)=>new Promise<Response>((_resolve,reject)=>options.signal.addEventListener("abort",()=>reject(new Error("aborted")))))
    const client=new DeepSeekClient(()=>"key",fetcher as typeof fetch),operation=client.recognize(fixture())
    await expect(client.recognize({...fixture(),jobId:"overlap"})).rejects.toThrow(/正在运行/)
    await expect(client.test()).rejects.toThrow(/正在运行/)
    client.cancel("job");await expect(operation).rejects.toThrow();expect(fetcher).toHaveBeenCalledTimes(1)
  })
  it("retries a timed-out request only once, keeping cancellation separate",async()=>{
    vi.useFakeTimers()
    try {
      const fetcher=vi.fn((_url,options)=>new Promise<Response>((_resolve,reject)=>options.signal.addEventListener("abort",()=>reject(new Error("timeout")))))
      const operation=new DeepSeekClient(()=>"key",fetcher as typeof fetch).recognize(fixture())
      await vi.advanceTimersByTimeAsync(90_001)
      expect((await operation).groups).toHaveLength(0);expect(fetcher).toHaveBeenCalledTimes(2)
    }finally{vi.useRealTimers()}
  })
  it("rejects repeated source rows and overlapping fragment ownership",async()=>{
    const input=fixture();input.workbook.rows.push({...input.workbook.rows[0],key:"duplicate"})
    const fetcher=vi.fn().mockImplementation(async()=>response())
    const result=await new DeepSeekClient(()=>"key",fetcher).recognize(input)
    expect(result.groups).toHaveLength(0);expect(result.issues.join()).toContain("重复")
  })
  it("batches large groups, merges their references and never exceeds two requests",async()=>{
    const input=fixture(),source=input.scan.boards[0].groups[0]
    source.texts=Array.from({length:19},(_,index)=>({...source.texts[0],id:20+index,text:`Pure water ${index}.`,indexPath:[index]}))
    input.workbook.rows[0].texts={EN:source.texts.map(t=>t.text).join("\n"),DE:source.texts.map(t=>t.text.replace("Pure water","Reines Wasser")).join("\n")}
    let active=0,peak=0
    const fetcher=vi.fn(async(_url,options)=>{
      active++;peak=Math.max(peak,active)
      const data=JSON.parse(JSON.parse(options.body).messages[1].content)
      expect(data.layers.length).toBeLessThanOrEqual(8)
      await new Promise(resolve=>setTimeout(resolve,5));active--
      return response({bindings:data.layers.map((layer:any)=>({layer:layer.id,row:"r0",source:layer.text,targets:{DE:layer.text.replace("Pure water","Reines Wasser")}}))})
    })
    const result=await new DeepSeekClient(()=>"key",fetcher as typeof fetch).recognize(input)
    expect(result.groups).toHaveLength(1);expect(Object.keys(result.groups[0].bindings)).toHaveLength(19)
    expect(fetcher).toHaveBeenCalledTimes(3);expect(peak).toBe(2)
  })
  it("reports returned token usage even when the completion was truncated",async()=>{
    const result=await new DeepSeekClient(()=>"key",vi.fn().mockResolvedValue(response(valid,"length"))).recognize(fixture())
    expect(result.tokens).toBe(30);expect(result.groups).toHaveLength(0)
  })
  it("keeps valid layers and languages when a neighboring quote is invalid",async()=>{
    const input=fixture(),group=input.scan.boards[0].groups[0]
    input.workbook.columns.FR="N";input.workbook.rows[0].texts.FR="Eau pure";input.choices[0].targets.push("FR")
    group.texts.push({...group.texts[0],id:21,text:"Unrelated copy",indexPath:[1]})
    const fetcher=vi.fn().mockImplementation(async()=>response({bindings:[{...valid.bindings[0],targets:{DE:"Reines Wasser",FR:"invented"}},{layer:"t1",row:"r0",source:"invented",targets:{DE:"invented"}}]}))
    const result=await new DeepSeekClient(()=>"key",fetcher).recognize(input)
    expect(result.groups[0].bindings[20].targets.DE.text).toBe("Reines Wasser")
    expect(result.groups[0].bindings[20].targets.FR).toBeUndefined();expect(result.groups[0].bindings[21]).toBeUndefined()
    expect(result.requests).toBe(2);expect(result.issues.length).toBeGreaterThan(0)
  })
  it("includes the correct source row beyond the old six-candidate cutoff",async()=>{
    const input=fixture()
    input.workbook.rows.unshift(...Array.from({length:9},(_,index)=>({key:`other${index}`,row:index,label:"other",texts:{EN:`Other feature ${index}`,DE:`Andere Funktion ${index}`}})))
    const fetcher=vi.fn().mockImplementation(async(_url,options)=>{
      const data=JSON.parse(JSON.parse(options.body).messages[1].content)
      expect(data.rows).toHaveLength(10)
      const row=data.rows.find((r:any)=>r.source==="Pure water")
      return response({bindings:[{...valid.bindings[0],row:row.id}]})
    })
    expect((await new DeepSeekClient(()=>"key",fetcher).recognize(input)).groups[0].bindings[20].rowKey).toBe("row")
  })
  it("still recognizes text in a group with non-writable layout issues",async()=>{
    const input=fixture();input.scan.boards[0].groups[0].issues.push("Contains mixed styles")
    const result=await new DeepSeekClient(()=>"key",vi.fn().mockResolvedValue(response())).recognize(input)
    expect(result.groups[0].bindings[20]).toBeDefined()
  })
  it("pages a large copy region without omitting source rows",async()=>{
    const input=fixture(),seen=new Set<string>();let pages=0
    input.workbook.rows.push(...Array.from({length:8},(_,index)=>({key:`large${index}`,row:index+8,label:"large",texts:{EN:`Different feature ${index}`,DE:"X".repeat(18000)}})))
    const fetcher=vi.fn().mockImplementation(async(_url,options)=>{
      const data=JSON.parse(JSON.parse(options.body).messages[1].content);pages++
      for(const row of data.rows)seen.add(row.source)
      expect(options.body.length).toBeLessThan(100_000)
      const row=data.rows.find((r:any)=>r.source==="Pure water")
      return response({bindings:row?[{...valid.bindings[0],row:row.id}]:[]})
    })
    const result=await new DeepSeekClient(()=>"key",fetcher).recognize(input)
    expect(seen.size).toBe(9);expect(pages).toBeGreaterThan(1);expect(result.groups[0].bindings[20]).toBeDefined()
    expect(result.issues.join()).not.toContain("仍有")
  })
  it("does not fall back to a disputed first row after thinking verification",async()=>{
    const input=fixture();input.scan.boards[0].groups[0].texts[0].text="Clear water"
    input.workbook.rows.push({key:"other",row:8,label:"other",texts:{EN:"Clean water",DE:"Sauberes Wasser"}})
    const fetcher=vi.fn().mockImplementationOnce(async()=>response(valid)).mockImplementationOnce(async()=>response({bindings:[{layer:"t0",row:"r1",source:"Clean water",targets:{DE:"Sauberes Wasser"}}]}))
    const result=await new DeepSeekClient(()=>"key",fetcher).recognize(input)
    expect(fetcher).toHaveBeenCalledTimes(2);expect(result.groups).toHaveLength(0)
  })
})
