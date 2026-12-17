import {execFile} from "node:child_process"
import {promisify} from "node:util"
import {constants,createReadStream} from "node:fs"
import {copyFile,lstat,mkdir,realpath,readdir,rename,rm,writeFile,readFile,link} from "node:fs/promises"
import {basename,extname,isAbsolute,join,relative,sep} from "node:path"
import {createHash,randomUUID} from "node:crypto"

const exec=promisify(execFile)
const managed="Nivo Assets Managed"
const hash=async(path:string)=>{const digest=createHash("sha256");for await(const chunk of createReadStream(path))digest.update(chunk);return digest.digest("hex")}
const exists=async(path:string)=>{try{return await lstat(path)}catch(error){if((error as NodeJS.ErrnoException).code==="ENOENT")return null;throw error}}
export async function listAeTargets(){
  if(process.platform!=="win32")return []
  const {stdout}=await exec("reg.exe",["query","HKLM\\SOFTWARE\\Adobe\\After Effects","/s","/v","PluginInstallPath","/reg:64"],{windowsHide:true}).catch(()=>({stdout:""}))
  const results:{id:string;path:string}[]=[]
  let version=""
  for(const line of stdout.split(/\r?\n/)){
    if(line.startsWith("HKEY_"))version=line.split("\\").at(-1)||""
    const match=line.match(/^\s*PluginInstallPath\s+REG_SZ\s+(.+?)\s*$/i)
    if(match&&/^\d+(?:\.\d+)*$/.test(version)&&isAbsolute(match[1])&&(await exists(match[1]))?.isDirectory())results.push({id:version,path:await realpath(match[1])})
  }
  return results
}
export async function pluginSource(root:string,path:string){
  const file=await realpath(path),rel=relative(await realpath(root),file)
  if(!rel||rel===".."||rel.startsWith(".."+sep)||isAbsolute(rel)||extname(file).toLowerCase()!==".aex"||!(await lstat(path)).isFile())throw new Error("请选择素材库中的 .aex 文件。")
  return file
}
export async function pluginState(directory:string,name:string){
  const folder=join(directory,managed),target=join(folder,name),marker=target+".nivo.json"
  const dir=await exists(folder)
  if(dir&&(!dir.isDirectory()||dir.isSymbolicLink()||(await realpath(folder)).toLowerCase()!==folder.toLowerCase()))throw new Error("托管目录不是普通目录。")
  const file=await exists(target),record=await exists(marker)
  if(!file&&!record)return {state:"inactive" as const,target,marker,folder}
  if(!file?.isFile()||!record?.isFile()||file.isSymbolicLink()||record.isSymbolicLink()||record.size>512)return {state:"conflict" as const,target,marker,folder}
  const value=await readFile(marker,"utf8").then(raw=>JSON.parse(raw)).catch(()=>null)
  return {state:value?.owner==="nivo-assets"&&value.sha256===await hash(target)?"active" as const:"conflict" as const,target,marker,folder}
}
export async function inspectAePlugin(directory:string,source:string){
  const named=await pluginState(directory,basename(source)),digest=await hash(source)
  if(named.state==="active"&&await hash(named.target)!==digest)return {...named,state:"conflict" as const}
  if(named.state!=="inactive"||!await exists(named.folder))return named
  // The library original can be renamed or moved without losing ownership of its deployed copy.
  const matches=[]
  for(const entry of await readdir(named.folder,{withFileTypes:true})){
    if(!entry.isFile()||!entry.name.toLowerCase().endsWith(".aex.nivo.json"))continue
    const marker=join(named.folder,entry.name)
    if((await lstat(marker)).size>512)continue
    const saved=await readFile(marker,"utf8").then(raw=>JSON.parse(raw)).catch(()=>null)
    if(saved?.owner==="nivo-assets"&&saved.sha256===digest)matches.push(await pluginState(directory,entry.name.slice(0,-10)))
  }
  if(matches.length===1)return matches[0]
  return matches.length?{...named,state:"conflict" as const}:named
}
async function hasSameName(directory:string,name:string,depth=0):Promise<boolean>{
  for(const entry of await readdir(directory,{withFileTypes:true})){
    if(entry.name.toLowerCase()===name.toLowerCase())return true
    if(depth<10&&entry.isDirectory()&&!entry.isSymbolicLink()&&await hasSameName(join(directory,entry.name),name,depth+1))return true
  }
  return false
}
export async function changePlugin(directory:string,source:string,enable:boolean){
  const name=basename(source)
  const row=await inspectAePlugin(directory,source)
  if(enable){
    if(row.state!=="inactive")throw new Error("目标已有文件，未覆盖。")
    if(await hasSameName(directory,name))throw new Error("AE 插件目录中已有同名文件，未覆盖。")
    await mkdir(row.folder,{recursive:true})
    const digest=await hash(source)
    const temporary=join(row.folder,randomUUID()+".tmp")
    try{
      await copyFile(source,temporary,constants.COPYFILE_EXCL)
      if(await hash(temporary)!==digest)throw new Error("复制校验失败。")
      await writeFile(row.marker,JSON.stringify({owner:"nivo-assets",sha256:digest}),{flag:"wx"})
      try{await link(temporary,row.target)}catch(error){await rm(row.marker,{force:true});throw error}
    }finally{await rm(temporary,{force:true})}
  }else{
    if(row.state!=="active"||await hash(source)!==await hash(row.target))throw new Error("副本未受管理或内容已经变化，未移除。")
    const quarantine=join(row.folder,randomUUID()+".disabled")
    await rename(row.target,quarantine)
    try{await rm(row.marker)}catch(error){await rename(quarantine,row.target);throw error}
    await rm(quarantine,{force:true})
  }
}
export async function ensureAeClosed(){
  const {stdout}=await exec("tasklist.exe",["/FO","CSV","/NH"],{windowsHide:true})
  if(/"(AfterFX|aerender|aerendercore)\.exe"/i.test(stdout))throw new Error("请保存工程并关闭 After Effects／渲染进程，再执行启用或停用。")
}
