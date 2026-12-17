import {afterEach,describe,expect,it,vi} from "vitest"
import type {MultilingualGroup,MultilingualScan} from "../shared/multilingual"
import type {TranslationInput,TranslationProgress} from "../shared/translation"
import {DeepSeekTranslationClient,TRANSLATION_LIMITS,translationCacheKey} from "./deepseekTranslation"

function group(id=1,texts=["Pure water","Drink with confidence"],language="EN",parentId=0):MultilingualGroup {
  return {id,name:`PRIVATE_GROUP_${id}`,language,parentId,boardId:100,signature:`sig-${id}`,visible:true,graphics:[],issues:[],texts:texts.map((text,index)=>({id:id*100+index,name:`PRIVATE_LAYER_${index}`,text,indexPath:[index],rect:[1,2,3,4],font:"PrivateFont",size:30,alignment:"center",position:[10,10],mixed:false,missingFont:false,locked:false}))}
}
function input(groups=[group()],languages=["DE","FR"]):TranslationInput {
  const scan:MultilingualScan={documentId:91,document:"PRIVATE_DOCUMENT.psd",path:"C:/PRIVATE_PATH/file.psd",boards:[{id:100,name:"PRIVATE_BOARD",rect:[0,0,100,100],groups}]}
  return {jobId:"job",scan,groupIds:groups.filter(value=>value.language==="EN").map(value=>value.id),targetLanguages:languages,protectedTerms:[]}
}
function requested(init?:RequestInit):Array<{id:string;text:string;context:string;languages:string[]}>{return JSON.parse(JSON.parse(init?.body as string).messages[1].content).items}
function envelope(entries:unknown[],usage:unknown={total_tokens:50},finishReason:unknown="stop"):Response{return new Response(JSON.stringify({usage,choices:[{finish_reason:finishReason,message:{content:JSON.stringify({translations:entries})}}]}),{status:200})}
function entries(init?:RequestInit){return requested(init).flatMap(item=>item.languages.map(language=>({id:item.id,language,text:`${language}: ${item.text}`})))}
const goodFetch=()=>vi.fn<typeof fetch>(async(_url,init)=>envelope(entries(init)))
afterEach(()=>vi.useRealTimers())

describe("DeepSeek direct translation",()=>{
  it("sends only anonymous English text/context, explicit translation instructions and nonthinking model",async()=>{
    const fetcher=goodFetch(),key=vi.fn(()=>"secret-test"),progress:TranslationProgress[]=[]
    const result=await new DeepSeekTranslationClient(key,fetcher).translate(input(),value=>progress.push(value))
    expect(result.groups[0].texts[0]).toMatchObject({layerId:100,source:"Pure water",translations:{DE:"DE: Pure water",FR:"FR: Pure water"}})
    expect(result.issues).toEqual([]);expect(result.requests).toBe(1);expect(result.tokens).toBe(50);expect(result.usageUnknown).toBe(false)
    expect(key).toHaveBeenCalledOnce()
    const [url,init]=fetcher.mock.calls[0],body=JSON.parse(init!.body as string)
    expect(url).toBe("https://api.deepseek.com/chat/completions")
    expect(body).toMatchObject({model:"deepseek-flash",thinking:{type:"disabled"},response_format:{type:"json_object"}})
    expect(body.messages[0].content).toContain("Translate")
    expect(init!.redirect).toBe("error")
    expect(init!.body).not.toMatch(/PRIVATE_|PrivateFont|sig-1|layerId|groupId|documentId|rect|alignment|secret-test/)
    expect(result.inputBytes).toBe(Buffer.byteLength(init!.body as string,"utf8"))
    expect(progress.at(-1)).toMatchObject({completed:4,total:4,requests:1,tokens:50})
  })
  it("sends shared group context once per request, not once per text item",async()=>{
    const fetcher=goodFetch()
    await new DeepSeekTranslationClient(()=>"key",fetcher).translate(input([group(1,["Pure water","Drink with confidence","Better filtration"])],["DE"]))
    const data=JSON.parse(JSON.parse(fetcher.mock.calls[0][1]!.body as string).messages[1].content)
    expect(data.contexts).toEqual([{id:"c0",texts:["Better filtration","Drink with confidence","Pure water"]}])
    expect(data.items).toHaveLength(3)
    expect(data.items.every((item:{context:unknown})=>item.context==="c0")).toBe(true)
  })
  it("deduplicates 113 layers and 50 distinct phrases across board sizes instead of sending a table",async()=>{
    const phrases=Array.from({length:50},(_,index)=>`Benefit ${index}`)
    const a=group(1,phrases),b=group(2,phrases,"EN",2),c=group(3,phrases.slice(0,13))
    // The first two groups share sibling context; the third does not, intentionally.
    const data=input([a,b], ["DE"])
    data.scan.boards.push({id:200,name:"PRIVATE_OTHER_BOARD",rect:[],groups:[{...c,boardId:200}]})
    data.groupIds.push(3)
    const fetcher=goodFetch(),result=await new DeepSeekTranslationClient(()=>"key",fetcher).translate(data)
    const sent=fetcher.mock.calls.flatMap(([,init])=>requested(init))
    expect(result.groups.reduce((sum,value)=>sum+value.texts.length,0)).toBe(113)
    expect(new Set(sent.map(value=>value.id)).size).toBe(63)
    expect(sent.length).toBe(63)
    expect(result.requests).toBeLessThanOrEqual(8);expect(result.inputBytes).toBeLessThanOrEqual(64_000)
  })
  it("reuses exact text/context across different artboard dimensions and harmless line wrapping",async()=>{
    const data=input([group(1,["Pure\rwater","Drink well"]),group(2,["Drink well","Pure water"],"EN",2)],["DE"])
    const fetcher=goodFetch(),result=await new DeepSeekTranslationClient(()=>"key",fetcher).translate(data)
    expect(fetcher.mock.calls.flatMap(([,init])=>requested(init))).toHaveLength(2)
    expect(result.groups[0].texts[0].source).toBe("Pure\rwater")
    expect(result.groups[1].texts[1].translations.DE).toBe("DE: Pure water")
  })
  it("skips pre-existing sibling target groups before accessing a key or network",async()=>{
    const fetcher=goodFetch(),key=vi.fn(()=>"key"),result=await new DeepSeekTranslationClient(key,fetcher).translate(input([group(),group(2,["Wasser"],"DE"),group(3,["Eau"],"FR")]))
    expect(result.requests).toBe(0);expect(fetcher).not.toHaveBeenCalled();expect(key).not.toHaveBeenCalled()
    expect(result.issues).toHaveLength(2);expect(result.groups[0].texts[0].translations).toEqual({})
  })
  it("does not treat another parent's existing target as a matching sibling",async()=>{
    const fetcher=goodFetch(),result=await new DeepSeekTranslationClient(()=>"key",fetcher).translate(input([group(),group(2,["Wasser"],"DE",88)],["DE"]))
    expect(result.requests).toBe(1);expect(result.groups[0].texts[0].translations.DE).toBeDefined()
  })
  it("excludes all selected conflicting EN siblings before billing but continues independent groups",async()=>{
    const data=input([group(1,["CONFLICT_ONE"]),group(2,["CONFLICT_TWO"]),group(3,["Safe water"],"EN",3)],["DE"])
    const fetcher=goodFetch(),client=new DeepSeekTranslationClient(()=>"key",fetcher)
    const result=await client.translate(data)
    expect(result.groups.map(value=>value.groupId)).toEqual([3])
    expect(result.issues.filter(value=>/多个 EN/.test(value.message)).map(value=>value.groupId)).toEqual([1,2])
    expect(fetcher.mock.calls[0][1]!.body).not.toMatch(/CONFLICT_ONE|CONFLICT_TWO/)
    data.groupIds=[1,3]
    const one=await client.translate(data)
    expect(one.groups.map(value=>value.groupId)).toEqual([1,3])
    expect(one.issues.some(value=>/多个 EN/.test(value.message))).toBe(false)
  })
  it("never bills for locked, missing-font, mixed-style text or group eligibility issues",async()=>{
    const source=group(1,["LOCKED_PRIVATE_TEXT","MISSING_FONT_PRIVATE_TEXT","MIXED_PRIVATE_TEXT","Pure water"])
    source.texts[0].locked=true;source.texts[1].missingFont=true;source.texts[2].mixed=true
    const invalid=group(2,["INVALID_GROUP_PRIVATE_TEXT"],"EN",2);invalid.issues=["unsupported"]
    const fetcher=goodFetch(),result=await new DeepSeekTranslationClient(()=>"key",fetcher).translate(input([source,invalid],["DE"]))
    expect(result.groups[0].texts).toHaveLength(1)
    expect(result.issues).toHaveLength(4)
    expect(fetcher.mock.calls[0][1]!.body).not.toMatch(/LOCKED_PRIVATE|MISSING_FONT_PRIVATE|MIXED_PRIVATE|INVALID_GROUP_PRIVATE/)
  })
  it("copies pure parameters without exposing a key and keeps exact originals",async()=>{
    const fetcher=goodFetch(),key=vi.fn(()=>"key"),result=await new DeepSeekTranslationClient(key,fetcher).translate(input([group(1,["2000\r W","CBBEH3952-2B"])],["DE"]))
    expect(result.requests).toBe(0);expect(key).not.toHaveBeenCalled();expect(fetcher).not.toHaveBeenCalled()
    expect(result.groups[0].texts[0].translations.DE).toBe("2000\r W")
  })
  it("keeps valid items when other IDs are duplicate, missing, unknown, malformed or unsafe",async()=>{
    const fetcher=vi.fn<typeof fetch>(async(_url,init)=>{
      const all=entries(init)
      return envelope([all[0],all[1],all[1],{id:"unknown",language:"DE",text:"bad"},{id:"t1",language:"ZH",text:"bad"},{id:"t1",language:"DE",text:"wrong 500 ml"},null])
    })
    const result=await new DeepSeekTranslationClient(()=>"key",fetcher).translate(input())
    expect(result.groups[0].texts[0].translations).toEqual({DE:"DE: Pure water"})
    expect(result.groups[0].texts[1].translations).toEqual({})
    expect(result.issues.map(value=>value.message).join(" ")).toMatch(/重复|缺少|未知|单位|格式/)
    expect(fetcher).toHaveBeenCalledOnce()
  })
  it("preserves partial per-item and language cache, and never caches owner identities",async()=>{
    const cache=new Map<string,unknown>(),fetcher=goodFetch(),client=new DeepSeekTranslationClient(()=>"key",fetcher,cache)
    await client.translate(input([group(1,["Pure water"])],["DE"]))
    const data=input([group(71,["Pure water"])],["DE","FR"])
    const result=await client.translate(data)
    expect(result.cacheHits).toBe(1)
    expect(requested(fetcher.mock.calls[1][1])[0].languages).toEqual(["FR"])
    expect([...cache.values()].every(value=>typeof value==="string")).toBe(true)
    const cached=await client.translate(data)
    expect(cached.requests).toBe(0);expect(cached.cacheHits).toBe(2)
  })
  it("keeps protected phrase counts stable across source line wraps for fresh and cached results",async()=>{
    const fetcher=goodFetch(),client=new DeepSeekTranslationClient(()=>"key",fetcher)
    const original=input([group(1,["Brand\rWater"])],["DE"]);original.protectedTerms=["Brand Water"]
    const fresh=await client.translate(original)
    expect(fresh.issues).toEqual([])
    expect(fresh.groups[0].texts[0].translations.DE).toBe("DE: Brand Water")
    const alias=input([group(2,["Brand Water"])],["DE"]);alias.protectedTerms=["Brand Water"]
    const cached=await client.translate(alias)
    expect(cached.requests).toBe(0);expect(cached.cacheHits).toBe(1);expect(cached.issues).toEqual([])
  })
  it("revalidates each exact owner source before assigning fresh or cached normalized aliases",async()=>{
    const fetcher=vi.fn<typeof fetch>(async(_url,init)=>envelope(requested(init).map(item=>({id:item.id,language:"DE",text:"Kapazität 1.000 L"}))))
    const client=new DeepSeekTranslationClient(()=>"key",fetcher)
    const data=input([group(1,["Capacity 1 000 L"]),group(2,["Capacity 1\n000 L"],"EN",2)],["DE"])
    for(let run=0;run<2;run++){
      const result=await client.translate(data)
      expect(result.requests).toBe(run===0?1:0)
      expect(result.groups[0].texts[0].translations.DE).toBe("Kapazität 1.000 L")
      expect(result.groups[1].texts[0].translations).toEqual({})
      expect(result.issues.some(value=>value.groupId===2&&/原始母版/.test(value.message))).toBe(true)
    }
    expect(fetcher).toHaveBeenCalledOnce()
  })
  it("invalidates by content/context/terms/language but not layer IDs, paths or board names",()=>{
    const key=translationCacheKey("Pure water",["Drink well"],"DE",["Brand"])
    expect(translationCacheKey("Pure\nwater",["Drink well"],"DE",["Brand"])).toBe(key)
    for(const changed of [translationCacheKey("Pure waters",["Drink well"],"DE",["Brand"]),translationCacheKey("Pure water",["New context"],"DE",["Brand"]),translationCacheKey("Pure water",["Drink well"],"FR",["Brand"]),translationCacheKey("Pure water",["Drink well"],"DE",[])])expect(changed).not.toBe(key)
  })
  it("revalidates malicious cache values before use",async()=>{
    const fetcher=goodFetch(),cache={get:()=>"Now 9000 W",set:vi.fn()}
    const result=await new DeepSeekTranslationClient(()=>"key",fetcher,cache).translate(input([group(1,["Pure water"])],["DE"]))
    expect(result.cacheHits).toBe(0);expect(fetcher).toHaveBeenCalledOnce()
  })
  it.each([401,403,429,500])("does not retry HTTP %i or expose the response body",async status=>{
    const fetcher=vi.fn<typeof fetch>(async()=>new Response("secret provider details",{status}))
    const result=await new DeepSeekTranslationClient(()=>"key",fetcher).translate(input())
    expect(result.requests).toBe(1);expect(result.usageUnknown).toBe(true);expect(fetcher).toHaveBeenCalledOnce()
    expect(JSON.stringify(result)).not.toContain("secret provider details")
  })
  it.each(["bad json",JSON.stringify({choices:[{message:{content:"{truncated"}}],usage:{total_tokens:19}})])("never retries malformed JSON",async response=>{
    const fetcher=vi.fn<typeof fetch>(async()=>new Response(response))
    const result=await new DeepSeekTranslationClient(()=>"key",fetcher).translate(input())
    expect(result.requests).toBe(1);expect(fetcher).toHaveBeenCalledOnce();expect(result.issues.length).toBeGreaterThan(0)
    if(response!=="bad json")expect(result.tokens).toBe(19)
  })
  it.each(["length","content_filter",null,undefined])("rejects incomplete model output (%s) even when the JSON parses",async reason=>{
    const fetcher=vi.fn<typeof fetch>(async(_url,init)=>envelope(entries(init),{total_tokens:50},reason===undefined?"missing":reason))
    const result=await new DeepSeekTranslationClient(()=>"key",fetcher).translate(input())
    expect(result.groups[0].texts.every(text=>!Object.keys(text.translations).length)).toBe(true)
    expect(result.tokens).toBe(50);expect(fetcher).toHaveBeenCalledOnce()
    expect(result.issues[0].message).toContain("截断")
  })
  it("bounds response size and rejects invalid source structure without billing",async()=>{
    const fetcher=vi.fn<typeof fetch>(async()=>new Response("a".repeat(262_145)))
    const client=new DeepSeekTranslationClient(()=>"key",fetcher)
    const result=await client.translate(input())
    expect(result.requests).toBe(1);expect(result.issues[0].message).toContain("上限")
    const bad=input();bad.scan.boards[0].groups[0].texts[0].text="a".repeat(20_001)
    const invalid=await client.translate(bad)
    expect(invalid.requests).toBe(0);expect(fetcher).toHaveBeenCalledOnce()
  })
  it("marks usage unknown instead of claiming zero cost for missing provider usage",async()=>{
    const fetcher=vi.fn<typeof fetch>(async(_url,init)=>envelope(entries(init),null))
    expect((await new DeepSeekTranslationClient(()=>"key",fetcher).translate(input())).usageUnknown).toBe(true)
  })
  it("retains consumed request/body budgets on network failures and never retries",async()=>{
    const fetcher=vi.fn<typeof fetch>(async()=>{throw new Error("secret network details")})
    const result=await new DeepSeekTranslationClient(()=>"key",fetcher).translate(input())
    expect(result.requests).toBe(1);expect(result.inputBytes).toBeGreaterThan(0);expect(result.usageUnknown).toBe(true)
    expect(JSON.stringify(result)).not.toContain("secret network details")
  })
  it("limits actual requests, cumulative UTF8 bytes and allocated max_tokens",async()=>{
    const data=input(Array.from({length:45},(_,index)=>group(index+1,[`Useful benefit ${index} ${"a".repeat(300)}`],"EN",index)),["DE","FR","ES","IT","NL","PT"])
    const fetcher=goodFetch(),result=await new DeepSeekTranslationClient(()=>"key",fetcher).translate(data)
    expect(result.requests).toBeLessThanOrEqual(TRANSLATION_LIMITS.maxRequests)
    expect(result.inputBytes).toBeLessThanOrEqual(TRANSLATION_LIMITS.maxBodyBytes)
    expect(fetcher.mock.calls.reduce((sum,[,init])=>sum+JSON.parse(init!.body as string).max_tokens,0)).toBeLessThanOrEqual(TRANSLATION_LIMITS.maxOutputTokens)
    expect(result.issues.some(value=>/预算|停止/.test(value.message))).toBe(true)
    expect(result.groups[0].texts[0].translations.DE).toBeDefined()
  })
  it("rejects a single oversized item without billing",async()=>{
    const fetcher=goodFetch(),result=await new DeepSeekTranslationClient(()=>"key",fetcher).translate(input([group(1,["Word ".repeat(3000)])],["DE"]))
    expect(fetcher).not.toHaveBeenCalled();expect(result.requests).toBe(0);expect(result.issues[0].message).toContain("上限")
  })
  it("enforces cancellation even when a fetch mock ignores abort",async()=>{
    const fetcher=vi.fn<typeof fetch>(()=>new Promise(()=>{})),client=new DeepSeekTranslationClient(()=>"key",fetcher)
    const promise=client.translate(input());client.cancel("job")
    const result=await promise
    expect(result.requests).toBe(1);expect(result.usageUnknown).toBe(true);expect(result.issues[0].message).toContain("取消")
    expect(fetcher.mock.calls[0][1]?.signal?.aborted).toBe(true)
  })
  it("rejects overlapping runs and releases its guard after cancellation",async()=>{
    let stall=true
    const fetcher=vi.fn<typeof fetch>(async(_url,init)=>stall?new Promise<Response>(()=>{}):envelope(entries(init)))
    const client=new DeepSeekTranslationClient(()=>"key",fetcher),first=client.translate(input())
    const second=input();second.jobId="second"
    await expect(client.translate(second)).rejects.toThrow("已有翻译任务")
    client.cancel("job");await first;stall=false
    expect((await client.translate(second)).requests).toBe(1)
  })
  it("enforces the whole-task deadline without retrying stalled requests",async()=>{
    vi.useFakeTimers()
    const fetcher=vi.fn<typeof fetch>(()=>new Promise(()=>{})),client=new DeepSeekTranslationClient(()=>"key",fetcher)
    const promise=client.translate(input())
    await vi.advanceTimersByTimeAsync(120_001)
    const result=await promise
    expect(result.elapsedMs).toBeGreaterThanOrEqual(120_000);expect(result.requests).toBe(1)
    expect(result.issues[0].message).toContain("时间上限")
  })
  it("does not call key access for unsupported language, missing group or non-EN source",async()=>{
    const data=input([group(1,["Eau"],"FR")],["ZH"]);data.groupIds=[1,99]
    const key=vi.fn(()=>"key"),fetcher=goodFetch(),result=await new DeepSeekTranslationClient(key,fetcher).translate(data)
    expect(key).not.toHaveBeenCalled();expect(fetcher).not.toHaveBeenCalled();expect(result.issues).toHaveLength(3)
  })
})
