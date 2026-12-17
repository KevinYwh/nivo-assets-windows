import {describe,it,expect,vi} from 'vitest'
import {defaultBrandTranslationRules,validateBrandTranslationRules,parseBrandTerminology,BRAND_SITE_REFERENCES} from '../shared/brandTranslation'
import {brandRulesFingerprint,DeepSeekTranslationClient} from './deepseekTranslation'
describe('brand localization',()=>{
 it('validates independent defaults and empty reference list',()=>{
  const a=defaultBrandTranslationRules(),b=defaultBrandTranslationRules();a.locales.DE.guidance='Edited'
  expect(b.locales.DE.guidance).not.toBe('Edited');expect(validateBrandTranslationRules(b)).toEqual(b)
  expect(BRAND_SITE_REFERENCES).toHaveLength(0)
 })
 it('rejects malformed or duplicate glossary entries',()=>{
  expect(()=>parseBrandTerminology('hood')).toThrow()
  expect(()=>parseBrandTerminology('hood = a\nHOOD = b')).toThrow(/重复/)
  const p=defaultBrandTranslationRules();p.locales.FR.terminology='invalid';expect(()=>validateBrandTranslationRules(p)).toThrow()
 })
 it('fingerprints edits and enablement without mutating saved defaults',()=>{
  const p=defaultBrandTranslationRules(),first=brandRulesFingerprint(p);p.writingRules+=' New style'
  expect(brandRulesFingerprint(p)).not.toBe(first);p.enabled=false;const disabled=brandRulesFingerprint(p);p.writingRules+=' ignored'
  expect(brandRulesFingerprint(p)).toBe(disabled)
 })
 it('sends relevant locale preferences, invalidates cache after edits and supports disabling',async()=>{
  const p=defaultBrandTranslationRules(),cache=new Map<string,unknown>()
  const fetcher=vi.fn<typeof fetch>(async(_url,init)=>{
   const user=JSON.parse(JSON.parse(init!.body as string).messages[1].content)
   return new Response(JSON.stringify({usage:{total_tokens:10},choices:[{finish_reason:'stop',message:{content:JSON.stringify({translations:user.items.map((item:any)=>({id:item.id,language:'DE',text:'ExampleBrand Schreibtischlampe'}))})}}]}))
  })
  const group:any={id:1,language:'EN',signature:'test',parentId:0,issues:[],texts:[{id:2,text:'ExampleBrand desk lamp',mixed:false,missingFont:false,locked:false}]}
  const input:any={jobId:'test',groupIds:[1],targetLanguages:['DE'],protectedTerms:[],scan:{boards:[{id:10,groups:[group]}]}}
  const client=new DeepSeekTranslationClient(()=> 'mock',fetcher,cache,()=>p)
  const first=await client.translate(input);expect(first.requests).toBe(1);expect(first.protectedTerms).toContain('ExampleBrand')
  const body=JSON.parse(JSON.parse(fetcher.mock.calls[0][1]!.body as string).messages[1].content)
  expect(Object.keys(body.localization.locales)).toEqual(['DE']);expect(body.localization.locales.DE.terminology).toEqual([{source:'desk lamp',target:'Schreibtischlampe'}])
  expect((await client.translate(input)).cacheHits).toBe(1)
  p.writingRules+=' Keep natural.';expect((await client.translate(input)).requests).toBe(1)
  p.enabled=false;await client.translate(input)
  expect(JSON.parse(JSON.parse(fetcher.mock.calls.at(-1)![1]!.body as string).messages[1].content).localization).toBeUndefined()
 })
})
