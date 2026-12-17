import {describe,it,expect,vi} from "vitest"
import {DeepSeekTranslationClient} from "./deepseekTranslation"
import type {TranslationInput} from "../shared/translation"

function fixture():TranslationInput {
  const text="4,000\rBottles of 500ml Water"
  const layer={id:10,name:"private-name",text,indexPath:[0],rect:[0,0,100,50],font:"PrivateFont",size:60,alignment:"CENTER",position:[50,50],mixed:true,missingFont:false,locked:false,styleRuns:[{id:"s0",start:0,end:6,text:text.slice(0,6)},{id:"s1",start:6,end:text.length,text:text.slice(6)}]}
  return {jobId:"styled",protectedTerms:[],groupIds:[1],targetLanguages:["DE"],scan:{documentId:1,document:"private.psd",path:"private.psd",boards:[{id:0,name:"private-board",rect:[0,0,500,500],groups:[{id:1,name:"EN",language:"EN",parentId:0,boardId:0,signature:"original",visible:true,graphics:[],issues:["private-name：包含混合文字样式，需要手动处理"],texts:[layer]}]}]}}
}
const response=(entries:unknown[])=>new Response(JSON.stringify({usage:{total_tokens:100},choices:[{finish_reason:"stop",message:{content:JSON.stringify({translations:entries})}}]}))
describe("styled text translates with anonymous word correspondence",()=>{
  it("returns validated word style IDs, reuses them from cache and invalidates changed source style boundaries",async()=>{
    const fetcher=vi.fn<typeof fetch>(async(_url,options)=>{
      const item=JSON.parse(JSON.parse(options!.body as string).messages[1].content).items[0]
      expect(item.styles).toEqual([{id:"s0",text:"4,000\r"},{id:"s1",text:"Bottles of 500ml Water"}])
      expect(options!.body).not.toMatch(/PrivateFont|private-name|private-board/)
      return response([{id:item.id,language:"DE",text:"4.000\nFlaschen mit 500ml Wasser",segments:[{styleId:"s0",text:"4.000\n"},{styleId:"s1",text:"Flaschen mit 500ml Wasser"}]}])
    })
    const client=new DeepSeekTranslationClient(()=>"mock",fetcher),result=await client.translate(fixture())
    expect(result.issues).toEqual([])
    expect(result.groups[0].texts[0].styleSegments?.DE[0]).toEqual({styleId:"s0",text:"4.000\n"})
    await client.translate({...fixture(),jobId:"cached"});expect(fetcher).toHaveBeenCalledTimes(1)
    const changed=fixture();changed.scan.boards[0].groups[0].texts[0].styleRuns![1].id="s0"
    await client.translate(changed);expect(fetcher).toHaveBeenCalledTimes(2)
  })
  it("does not use plain translated text when the mixed-word correspondence is missing or swapped",async()=>{
    for(const segments of [undefined,[{styleId:"s1",text:"4.000\n"},{styleId:"s0",text:"Flaschen mit 500ml Wasser"}]]){
      const fetcher=vi.fn<typeof fetch>(async()=>response([{id:"t0",language:"DE",text:"4.000\nFlaschen mit 500ml Wasser",segments}]))
      const result=await new DeepSeekTranslationClient(()=>"mock",fetcher).translate(fixture())
      expect(result.groups[0].texts[0].translations.DE).toBeUndefined();expect(result.issues.length).toBeGreaterThan(0);expect(fetcher).toHaveBeenCalledTimes(1)
    }
  })
})
