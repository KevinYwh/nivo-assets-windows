/** Curated brand preferences, not scraped product facts or executable instructions. */
export const BRAND_RULE_VERSION="example-v1"
export const BRAND_LANGUAGES=["DE","ES","FR","IT","NL","PT"] as const
export type BrandLanguage=typeof BRAND_LANGUAGES[number]
export interface BrandLocaleRules {guidance:string;terminology:string}
export interface BrandTranslationRules {
  schemaVersion:1;enabled:boolean;brandContext:string;writingRules:string;protectedTerms:string[]
  locales:Record<BrandLanguage,BrandLocaleRules>
}
export const BRAND_SITE_REFERENCES: {label:string;url:string;note:string}[] = []
export function defaultBrandTranslationRules():BrandTranslationRules {
  const locales = {} as BrandTranslationRules["locales"]
  for (const language of BRAND_LANGUAGES) locales[language] = {guidance:"", terminology:""}
  locales.DE.terminology = "desk lamp = Schreibtischlampe"
  return {schemaVersion:1, enabled:true, brandContext:"Example product catalog",
    writingRules:"Use clear language and preserve measurements.", protectedTerms:["ExampleBrand"], locales}
}

export function parseBrandTerminology(value:string):Array<{source:string;target:string}> {
  const result:Array<{source:string;target:string}>=[],seen=new Set<string>()
  for(const line of value.split(/\r?\n/).map(v=>v.trim()).filter(Boolean)){
    const split=line.indexOf("=")
    if(split<1)throw new Error("术语格式应为 英文术语 = 目标语种用语，每行一条")
    const source=line.slice(0,split).trim(),target=line.slice(split+1).trim(),identity=source.toLocaleLowerCase()
    if(!source||!target||source.length>100||target.length>180||/[\u0000-\u001f]/.test(line))throw new Error("术语不能为空，英文不超过 100 字符，译法不超过 180 字符")
    if(seen.has(identity))throw new Error(`同一语种的英文术语重复：${source}`)
    seen.add(identity);result.push({source,target})
  }
  if(result.length>30)throw new Error("每个语种最多 30 条术语")
  return result
}
export function validateBrandTranslationRules(value:unknown):BrandTranslationRules {
  const v=value as BrandTranslationRules
  if(!v||v.schemaVersion!==1||typeof v.enabled!=="boolean")throw new Error("品牌规则版本或启用状态无效")
  const text=(value:unknown,name:string,max:number)=>{
    if(typeof value!=="string"||value.length>max||/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value))throw new Error(`${name}无效或超过 ${max} 字符`)
    return value.trim()
  }
  const brandContext=text(v.brandContext,"品牌背景",1200),writingRules=text(v.writingRules,"表达规则",1600)
  if(!brandContext||!writingRules)throw new Error("品牌背景和表达规则不能为空")
  if(!Array.isArray(v.protectedTerms)||v.protectedTerms.length>40)throw new Error("品牌保护词最多 40 条")
  const protectedTerms=[...new Set(v.protectedTerms.map(term=>text(term,"品牌保护词",100)).filter(Boolean))]
  const locales={} as BrandTranslationRules["locales"]
  for(const language of BRAND_LANGUAGES){
    const row=v.locales?.[language]
    if(!row)throw new Error(`缺少 ${language} 语种规则`)
    const guidance=text(row.guidance,`${language} 表达习惯`,700),terminology=text(row.terminology,`${language} 术语`,5000)
    parseBrandTerminology(terminology);locales[language]={guidance,terminology}
  }
  const result:BrandTranslationRules={schemaVersion:1,enabled:v.enabled,brandContext,writingRules,protectedTerms,locales}
  if(new TextEncoder().encode(JSON.stringify(result)).length>32_000)throw new Error("品牌规则总计不得超过 32 KB，请精简后保存")
  return result
}
export interface BrandRulesRelease {version:string;rules:BrandTranslationRules}
