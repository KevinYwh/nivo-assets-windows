import {validateBrandTranslationRules,type BrandRulesRelease} from "../shared/brandTranslation"
export const DEFAULT_BRAND_RULES_URL=""

export async function fetchBrandRulesRelease(endpoint:string, request:typeof fetch=fetch):Promise<BrandRulesRelease>{
  const url=new URL(endpoint)
  if(url.protocol!=="https:"||url.username||url.password||url.hash||(url.search&&url.href!==DEFAULT_BRAND_RULES_URL))throw new Error("品牌规则更新地址必须是无凭据的 HTTPS 地址")
  const response=await request(url,{redirect:"error",signal:AbortSignal.timeout(8000),headers:{Accept:"application/json"}})
  if(!response.ok||!response.body)throw new Error(`读取品牌规则失败（HTTP ${response.status}）`)
  const reader=response.body.getReader(),decoder=new TextDecoder("utf-8",{fatal:true})
  let size=0,body=""
  try{
    for(;;){
      const {done,value}=await reader.read()
      if(done)break
      size+=value.byteLength
      if(size>48_000)throw new Error("品牌规则更新包过大")
      body+=decoder.decode(value,{stream:true})
    }
    body+=decoder.decode()
  }finally{await reader.cancel().catch(()=>{})}
  const data=JSON.parse(body)
  if(data?.schemaVersion!==1||typeof data.version!=="string"||!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/.test(data.version))throw new Error("品牌规则更新包版本无效")
  return {version:data.version,rules:validateBrandTranslationRules(data.rules)}
}
