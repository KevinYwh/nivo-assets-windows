import {mkdtemp,mkdir,readFile,readdir,rename,rm,writeFile} from "node:fs/promises"
import {tmpdir} from "node:os"
import {join} from "node:path"
import {afterEach,describe,expect,it} from "vitest"
import {changePlugin,inspectAePlugin,pluginSource} from "./aePlugins"
import {pluginMediaDirectory,scanLibrary,savePluginInfo,storePluginMedia} from "./library"
import {fetchPluginPage,parsePluginPage,publicPageUrl,tryPluginMedia} from "./pluginPage"

const roots:string[]=[]
afterEach(async()=>{for(const root of roots.splice(0))await rm(root,{recursive:true,force:true})})
async function fixture(){
  const root=await mkdtemp(join(tmpdir(),"nivo-ae-test-"));roots.push(root)
  const ae=join(root,"AE"),library=join(root,"Library");await mkdir(ae);await mkdir(library)
  const source=join(library,"示例.aex");await writeFile(source,"demo")
  return {ae,library,source}
}
describe("AE plugin storage and deployment",()=>{
  it("keeps the archive, and locates a managed deployment after the archive is renamed",async()=>{
    const {ae,library,source}=await fixture()
    await changePlugin(ae,source,true)
    const target=await inspectAePlugin(ae,source)
    expect(target.state).toBe("active")
    expect(await readFile(target.target,"utf8")).toBe("demo")
    const renamed=join(library,"改名.aex");await rename(source,renamed)
    expect((await inspectAePlugin(ae,renamed)).state).toBe("active")
    await changePlugin(ae,renamed,false)
    expect((await inspectAePlugin(ae,renamed)).state).toBe("inactive")
    expect(await readFile(renamed,"utf8")).toBe("demo")
  })
  it("never replaces an unmanaged copy or removes a modified one",async()=>{
    const {ae,source}=await fixture()
    const sub=join(ae,"Vendor");await mkdir(sub);const external=join(sub,"示例.aex")
    await writeFile(external,"external")
    await expect(changePlugin(ae,source,true)).rejects.toThrow("同名")
    await expect(changePlugin(ae,source,false)).rejects.toThrow("未移除")
    expect(await readFile(external,"utf8")).toBe("external")
    await rm(external);await changePlugin(ae,source,true)
    const deployed=await inspectAePlugin(ae,source)
    await writeFile(deployed.target,"modified")
    await expect(changePlugin(ae,source,false)).rejects.toThrow("未移除")
    expect(await readFile(deployed.target,"utf8")).toBe("modified")
  })
  it("shows a library plugin without an executable preview and keeps sources in the sidecar",async()=>{
    const {ae,library,source}=await fixture()
    await expect(pluginSource(ae,source)).rejects.toThrow(".aex")
    await savePluginInfo(library,source,{title:"示例",description:"插件描述",productUrl:"https://example.org/product",downloadUrl:"https://example.org/download",image:"",video:"",attachments:["插件宣传素材/封面.png","../private.png"]})
    expect((await scanLibrary(library)).assets[0]).toMatchObject({kind:"ae-plugin",previewUrl:"",plugin:{description:"插件描述",attachments:["插件宣传素材/封面.png"]}})
  })
  it("only extracts display metadata and blocks internal targets",async()=>{
    expect(parsePluginPage('<meta content="A &amp; B" property="og:title"><meta name="description" content="Plugin"><script>secret</script>')).toMatchObject({title:"A & B",description:"Plugin"})
    expect(()=>publicPageUrl("file:///private")).toThrow()
    await expect(fetchPluginPage("https://127.0.0.1")).rejects.toThrow("内部网络")
  })
  it("hides owned legacy assets, keeps unrelated assets visible and shows one attachment of each kind",async()=>{
    const {ae,library,source}=await fixture()
    const folder=join(library,"插件宣传素材");await mkdir(folder)
    for(const name of ["旧.mp4","新.mp4","独立素材.mp4","封面.png"])await writeFile(join(folder,name),name)
    const initial={title:"插件",description:"",productUrl:"",downloadUrl:"",image:"",video:"",attachments:["插件宣传素材/旧.mp4","插件宣传素材\\新.mp4","插件宣传素材/封面.png"]}
    const legacy=await savePluginInfo(library,source,initial)
    expect(legacy.assets.map(asset=>asset.name).sort()).toEqual(["独立素材.mp4","示例.aex"])
    expect(legacy.assets.find(asset=>asset.path===source)?.pluginMedia?.map(media=>media.name)).toEqual(["新.mp4","封面.png"])
    const fresh=join(ae,"promo.mp4");await writeFile(fresh,"fresh-video")
    const first=await storePluginMedia(library,fresh)
    expect(await storePluginMedia(library,fresh)).toEqual(first)
    expect(await readdir(join(library,pluginMediaDirectory))).toEqual([first.name])
    const updated=await savePluginInfo(library,source,{...initial,media:{video:first.name}})
    expect(updated.assets).toHaveLength(2)
    expect(updated.assets.find(asset=>asset.path===source)?.pluginMedia?.find(media=>media.kind==="video")?.path).toBe(join(library,pluginMediaDirectory,first.name))
    const savedText=await savePluginInfo(library,source,{...initial,title:"新标题"})
    expect(savedText.assets.find(asset=>asset.path===source)?.plugin?.media?.video).toBe(first.name)
    expect(await readFile(join(folder,"旧.mp4"),"utf8")).toBe("旧.mp4")
  })
  it("prefers a direct promotional video over a player URL and reads structured descriptions",()=>{
    const html='<meta property="og:video" content="https://example.org/player"><script type="application/ld+json">'+JSON.stringify({
      "@graph":[{"@type":"SoftwareApplication",name:"Demo plugin",description:"Print effect"},
        {"@type":"VideoObject",thumbnailUrl:["/cover.jpg"],contentUrl:"https://cdn.example.org/demo.mp4?x=1&y=2"}]
    })+'</script>'
    expect(parsePluginPage(html)).toMatchObject({title:"Demo plugin",description:"Print effect",image:"/cover.jpg",video:"https://cdn.example.org/demo.mp4?x=1&y=2"})
  })
  it("reads a video poster and direct source without altering query parameters",()=>{
    expect(parsePluginPage('<video poster="/poster.webp"><source src="/demo.webm?x=1&amp;y=2"></video>')).toMatchObject({
      image:"/poster.webp",video:"/demo.webm?x=1&y=2"
    })
  })
  it("finds responsive and lazy-loaded covers without treating placeholders and logos as covers",()=>{
    expect(parsePluginPage('<img class="logo" src="/logo.png"><main><picture><source data-srcset="/sm.webp 480w, /lg.webp 960w"><img class="hero" src="/placeholder.png" data-src="/cover.jpg"></picture></main>')).toMatchObject({
      image:"/lg.webp",images:["/lg.webp","/sm.webp","/cover.jpg"]
    })
    expect(parsePluginPage('<section class="hero" style="background-image: url(\'/hero.jpg\')"></section>').image).toBe("/hero.jpg")
    expect(parsePluginPage('<script type="application/ld+json">{"@type":"Product","image":{"@type":"ImageObject","url":"/photo.jpg"}}</script>').image).toBe("/photo.jpg")
  })
  it("tries alternate media sources and limits transient retry to once",async()=>{
    const timeout=Object.assign(new Error("connect ETIMEDOUT 203.0.113.4:443"),{code:"ETIMEDOUT"})
    const attempts:Array<[string,number]>=[]
    const read=async(url:string,attempt:number)=>{attempts.push([url,attempt]);if(url==="first")throw timeout;return "downloaded"}
    expect(await tryPluginMedia(["first","first","second"],read)).toEqual({file:"downloaded",url:"second"})
    expect(attempts.splice(0)).toEqual([["first",0],["second",0]])
    await expect(tryPluginMedia(["first"],read)).rejects.toThrow("链接已保留")
    expect(attempts).toEqual([["first",0],["first",1]])
  })
})
