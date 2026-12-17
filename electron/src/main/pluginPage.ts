import {lookup} from "node:dns/promises"
import {request} from "node:https"
import type {IncomingMessage} from "node:http"
import {createWriteStream} from "node:fs"
import {unlink} from "node:fs/promises"
import {pipeline} from "node:stream/promises"
import {Transform} from "node:stream"
import {join} from "node:path"

export function publicPageUrl(value:string){
  const url=new URL(value.trim())
  if(url.protocol!=="https:"||url.username||url.password||url.port)throw new Error("请输入公开的 HTTPS 页面地址。")
  return url
}
function isPublicV4(ip:string){
  const [a,b,c]=ip.split(".").map(Number)
  return a>0&&a<224&&![10,127].includes(a)&&!(a===169&&b===254)&&!(a===172&&b>=16&&b<=31)&&
    !(a===192&&(b===168||b===0||b===88))&&!(a===100&&b>=64&&b<=127)&&!(a===198&&(b===18||b===19||b===51&&c===100))&&!(a===203&&b===0&&c===113)
}
export function parsePluginPage(html:string){
  const decode=(value:string)=>value.replace(/&(amp|quot|apos|lt|gt|nbsp|#39|#38|#x26);/gi,(_,key:string)=>({amp:"&","#38":"&","#x26":"&",quot:'"',apos:"'","#39":"'",lt:"<",gt:">",nbsp:" "})[key.toLowerCase()]||"")
  const clean=(value:string)=>decode(value).replace(/<[^>]*>/g," ").replace(/\s+/g," ").trim().slice(0,2000)
  const attributes=(tag:string)=>{
    const attrs:Record<string,string>=Object.create(null)
    for(const a of tag.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g))attrs[a[1].toLowerCase()]=a[2]??a[3]??a[4]
    return attrs
  }
  const tags:Record<string,string>=Object.create(null)
  const metaImages:string[]=[]
  const metaVideos:string[]=[]
  const markup=html.replace(/<!--[\s\S]*?-->|<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi,"")
  const openingTags=(name:string)=>new RegExp(`<${name}\\b(?:"[^"]*"|'[^']*'|[^'">])*>`,"gi")
  for(const match of markup.matchAll(openingTags("meta"))){
    const attrs=attributes(match[0])
    const key=(attrs.property||attrs.name||attrs.itemprop||"").toLowerCase()
    if(key&&attrs.content&&!tags[key])tags[key]=attrs.content
    if(attrs.content&&/^(og:image(?::secure_url|:url)?|twitter:image(?::src)?|image|thumbnailurl)$/i.test(key))metaImages.push(attrs.content)
    if(attrs.content&&/^(og:video(?::secure_url|:url)?|twitter:player:stream|contenturl)$/i.test(key))metaVideos.push(attrs.content)
  }
  const records:Record<string,unknown>[]=[]
  function collect(value:unknown,depth=0){
    if(!value||typeof value!=="object"||depth>8||records.length>=100)return
    if(Array.isArray(value)){for(const item of value.slice(0,100))collect(item,depth+1);return}
    const row=value as Record<string,unknown>
    records.push(row)
    collect(row["@graph"],depth+1);collect(row.mainEntity,depth+1);collect(row.video,depth+1)
  }
  for(const item of html.matchAll(/(<script\b[^>]*>)([\s\S]*?)<\/script>/gi)){
    if(attributes(item[1]).type?.toLowerCase()!=="application/ld+json")continue
    try{collect(JSON.parse(item[2]))}catch{/* Invalid structured metadata is optional. */}
  }
  const type=(row:Record<string,unknown>,key:string)=>[row["@type"]].flat().includes(key)
  const product=records.find(row=>type(row,"Product")||type(row,"SoftwareApplication"))
  const video=records.find(row=>type(row,"VideoObject"))
  const scalar=(value:unknown):string=>typeof value==="string"?value:Array.isArray(value)?scalar(value[0]):""
  function urls(value:unknown,depth=0):string[]{
    if(depth>4)return []
    if(typeof value==="string")return [value]
    if(Array.isArray(value))return value.slice(0,10).flatMap(item=>urls(item,depth+1))
    if(!value||typeof value!=="object")return []
    const row=value as Record<string,unknown>
    return [...urls(row.contentUrl,depth+1),...urls(row.url,depth+1)]
  }
  const srcset=(value:string|undefined)=>(value||"").split(/,\s*/).flatMap(entry=>{
    const match=entry.trim().match(/^(\S+)(?:\s+(\d+(?:\.\d+)?)([wx]))?$/)
    return match?[{url:match[1],size:Number(match[2]||0)*(match[3]==="x"?500:1)}]:[]
  }).sort((a,b)=>b.size-a.size).map(item=>item.url)
  const videoAttrs=[...markup.matchAll(openingTags("video"))].map(match=>attributes(match[0]))
  const sourceVideos=[...markup.matchAll(/<video\b[^>]*>([\s\S]*?)<\/video\s*>/gi)].flatMap(videoBlock=>
    [...videoBlock[1].matchAll(openingTags("source"))].flatMap(match=>{const a=attributes(match[0]);return [a["data-src"],a.src]}))
  const imageLinks=[...markup.matchAll(openingTags("link"))].flatMap(match=>{
    const a=attributes(match[0]);return a.rel?.toLowerCase()==="image_src"||a.rel?.toLowerCase()==="preload"&&a.as?.toLowerCase()==="image"?[...srcset(a.imagesrcset),a.href]:[]
  })
  const pageImages=[...markup.matchAll(openingTags("img"))].flatMap((match,index)=>{
    const a=attributes(match[0]);const near=markup.slice(Math.max(0,match.index-380),match.index)
    const w=Number(a.width)||0,h=Number(a.height)||0
    const label=`${a.class||""} ${a.id||""} ${a.alt||""}`
    if((w&&w<160)||(h&&h<100)||/\b(logo|avatar|badge|icon|emoji|tracking|sprite)\b/i.test(label))return []
    const imageSet=[...srcset(a["data-srcset"]),...srcset(a.srcset),a["data-original"],a["data-lazy-src"],a["data-src"],a.src]
    return [{score: (/hero|banner|cover|product[-_ ]?(image|media)|poster/i.test(label)?9:0)+(/<main\b|<article\b|<picture\b/i.test(near)?3:0)+(w>=550||h>=350?5:0)-index/200, urls:imageSet}]
  }).sort((a,b)=>b.score-a.score).flatMap(row=>row.urls)
  const candidates=(values:(string|undefined)[])=>[...new Set(values.map(value=>decode(value||"").trim()).filter(value=>value&&!/^(?:data|blob|javascript):|(?:^|\/)(?:spacer|transparent|placeholder|pixel)(?:[._-]|$)/i.test(value)))].slice(0,12)
  const pictureImages=[...markup.matchAll(/<picture\b[^>]*>([\s\S]*?)<\/picture\s*>/gi)].flatMap(picture=>
    [...picture[1].matchAll(openingTags("source"))].flatMap(match=>{const a=attributes(match[0]);return [...srcset(a["data-srcset"]),...srcset(a.srcset)]}))
  const heroBackgrounds=[...markup.matchAll(openingTags("(?:div|section|header)"))].flatMap(match=>{
    const a=attributes(match[0]);if(!/hero|banner|cover|product[-_ ]?media/i.test(`${a.class||""} ${a.id||""}`))return []
    return [...(a.style||"").matchAll(/background(?:-image)?\s*:[^;]*?url\(\s*(?:"([^"]+)"|'([^']+)'|([^\s)]+))\s*\)/gi)].map(value=>value[1]||value[2]||value[3])
  })
  const images=candidates([tags["og:image:secure_url"],tags["og:image"],...metaImages,...urls(product?.image),...videoAttrs.flatMap(a=>[a.poster,a["data-poster"]]),...urls(video?.thumbnailUrl),...imageLinks,...heroBackgrounds,...pictureImages,...pageImages])
  const videos=candidates([...urls(video?.contentUrl),...videoAttrs.flatMap(a=>[a["data-src"],a.src]),...sourceVideos,...metaVideos,...urls(video?.embedUrl),tags["twitter:player"]])
  return {title:clean(tags["og:title"]||tags["twitter:title"]||scalar(product?.name)||html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]||"").slice(0,160),
    description:clean(tags["og:description"]||tags.description||tags["twitter:description"]||scalar(product?.description)||scalar(video?.description)),
    image:images[0]||"",video:videos[0]||"",images,videos}
}
export async function fetchPluginPage(input:string){
  const url=publicPageUrl(input)
  const {res,finalUrl}=await openPublic(url,"text/html",Date.now()+12000)
  const html=await new Promise<string>((resolve,reject)=>{
      if(!String(res.headers["content-type"]).toLowerCase().includes("text/html")){res.destroy();reject(new Error("网页不是可读取的 HTML。"));return}
      const chunks:Buffer[]=[];let size=0
      res.on("data",(chunk:Buffer)=>{size+=chunk.length;if(size>3*1024*1024){res.destroy(new Error("网页过大。"));return}chunks.push(chunk)})
      res.on("error",reject);res.on("end",()=>resolve(Buffer.concat(chunks).toString("utf8")))
  })
  const page=parsePluginPage(html)
  const optional=(value:string)=>{try{return value?publicPageUrl(new URL(value,finalUrl).href).href:""}catch{return ""}}
  const images=[...new Set(page.images.map(optional).filter(Boolean))],videos=[...new Set(page.videos.map(optional).filter(Boolean))]
  return {...page,image:images[0]||"",video:videos[0]||"",images,videos}
}
class TemporaryMediaError extends Error {}
async function openPublic(url:URL,accept:string,deadline:number,redirects=0,attempt=0):Promise<{res:IncomingMessage;finalUrl:URL}>{
  const remaining=()=>deadline-Date.now()
  if(remaining()<=0)throw new TemporaryMediaError("读取超时。")
  const addresses=(await Promise.race([lookup(url.hostname,{family:4,all:true}),AbortSignalTimeout(Math.min(5000,remaining()))])).filter(row=>isPublicV4(row.address))
  if(!addresses.length)throw new Error("不能读取本地或内部网络地址。")
  const {address}=addresses[attempt%addresses.length]
  const timeout=remaining()
  if(timeout<=0)throw new TemporaryMediaError("读取超时。")
  return new Promise((resolve,reject)=>{
    const req=request(url,{family:4,agent:false,signal:AbortSignal.timeout(timeout),lookup:(_host,options,done)=>{
      if(options.all)done(null,[{address,family:4}]);else done(null,address,4)
    },headers:{Accept:accept}},res=>{
      clearTimeout(headerTimer)
      if([301,302,303,307,308].includes(res.statusCode||0)&&res.headers.location&&redirects<3){
        res.destroy()
        try{void openPublic(publicPageUrl(new URL(res.headers.location,url).href),accept,deadline,redirects+1,attempt).then(resolve,reject)}catch(reason){reject(reason)}
        return
      }
      if([408,500,502,503,504].includes(res.statusCode||0)){res.destroy();reject(new TemporaryMediaError("媒体服务器暂时不可用。"));return}
      if(res.statusCode!==200){res.destroy();reject(new Error("地址不可直接读取，请使用最终公开链接。"));return}
      resolve({res,finalUrl:url})
    })
    const headerTimer=setTimeout(()=>req.destroy(new TemporaryMediaError("连接媒体服务器超时。")),Math.min(timeout,8500))
    req.on("error",reason=>{clearTimeout(headerTimer);reject(reason)});req.end()
  })
}
function isTemporary(error:unknown){
  return error instanceof TemporaryMediaError||["ETIMEDOUT","ECONNRESET","EHOSTUNREACH","ENETUNREACH","EAI_AGAIN","ABORT_ERR","ERR_STREAM_PREMATURE_CLOSE"].includes((error as NodeJS.ErrnoException | undefined)?.code||"")
}
export async function tryPluginMedia<T>(candidates:string[],read:(url:string,attempt:number,deadline:number)=>Promise<T>):Promise<{file:T;url:string}>{
  let last:unknown,temporary=false
  const deadline=Date.now()+50000
  const urls=[...new Set(candidates.filter(value=>typeof value==="string"&&value.length>0&&value.length<=8192))].slice(0,3)
  for(const [index,url] of urls.entries()){
    try{return {file:await read(url,0,deadline),url}}catch(error){last=error;temporary ||= isTemporary(error)}
    if(index===urls.length-1&&isTemporary(last)&&urls.length<3){
      try{return {file:await read(url,1,deadline),url}}catch(error){last=error}
    }
  }
  if(temporary)throw new Error("媒体服务器连接超时或暂时不可用。链接已保留，请稍后重试，或下载后从本地添加。")
  throw last||new Error("没有可直接下载的媒体链接。")
}
export async function downloadPluginMedia(input:string,directory:string,video:boolean,attempt=0,deadline=Date.now()+45000){
  const {res,finalUrl}=await openPublic(publicPageUrl(input),video?"video/*":"image/*",deadline,0,attempt)
  const types:Record<string,string>=video?{"video/mp4":".mp4","video/webm":".webm","video/quicktime":".mov"}:{"image/png":".png","image/jpeg":".jpg","image/webp":".webp","image/gif":".gif"}
  const mime=String(res.headers["content-type"]||"").toLowerCase().split(";")[0].trim()
  const suffix=finalUrl.pathname.match(/\.[a-z0-9]+$/i)?.[0].toLowerCase().replace(/^\.jpeg$/,".jpg")||""
  const extension=Object.hasOwn(types,mime)?types[mime]:(!mime||mime==="application/octet-stream")&&Object.values(types).includes(suffix)?suffix:""
  const limit=(video?200:20)*1024*1024
  if(!extension||Number(res.headers["content-length"])>limit){res.destroy();throw new Error("不是可直接保存的图片／视频，或超出大小限制；可保留网页链接。")}
  const path=join(directory,(video?"插件宣传视频":"插件宣传图片")+extension);let size=0,header=Buffer.alloc(0)
  try{
    await pipeline(res,new Transform({transform(chunk:Buffer,_encoding,done){
    size+=chunk.length;if(header.length<16)header=Buffer.concat([header,chunk.subarray(0,16-header.length)])
    done(size>limit?new Error("宣传素材超过大小限制。"):null,chunk)
  }}),createWriteStream(path,{flags:"wx"}))
  const good=extension===".png"?header.subarray(0,8).equals(Buffer.from("89504e470d0a1a0a","hex")):
    extension===".jpg"?header.subarray(0,3).equals(Buffer.from("ffd8ff","hex")):
    extension===".gif"?/^GIF8[79]a/.test(header.toString("ascii")):
    extension===".webp"?header.toString("ascii",0,4)==="RIFF"&&header.toString("ascii",8,12)==="WEBP":
    extension===".webm"?header.subarray(0,4).equals(Buffer.from("1a45dfa3","hex")):header.toString("ascii",4,8)==="ftyp"
    if(!good)throw new Error("下载内容与媒体类型不一致，未入库。")
    return path
  }catch(error){await unlink(path).catch(()=>{});throw error}
}
function AbortSignalTimeout(timeout:number):Promise<never>{
  return new Promise((_,reject)=>{const timer=setTimeout(()=>reject(new TemporaryMediaError("域名解析超时。")),timeout);timer.unref()})
}
