import {beforeEach, describe, expect, it, vi} from "vitest"
import {checkForUpdates} from "./updater"
const {fetchMock}=vi.hoisted(()=>({fetchMock:vi.fn()}))
vi.mock("electron",()=>({app:{getVersion:()=>"3.0.11"},net:{fetch:fetchMock}}))
const manifest={product:"Nivo Assets",status:"published",version:"3.0.12",assets:[{platform:"win32",arch:"x64",url:"https://example.com/setup.exe",size:100,sha256:"A".repeat(64)}]}
describe("update feed fallback",()=>{
  beforeEach(()=>fetchMock.mockReset())
  it("uses the official mirror after HTTP 429",async()=>{
    fetchMock.mockResolvedValueOnce(new Response(null,{status:429})).mockResolvedValueOnce(Response.json(manifest))
    await expect(checkForUpdates()).resolves.toMatchObject({latestVersion:"3.0.12",available:true,size:100})
    expect(fetchMock.mock.calls[1][0]).toBe("https://flowstudio.top/updates/nivo-assets/latest.json")
  })
  it("falls back on invalid metadata and rejects an invalid mirror too",async()=>{
    fetchMock.mockResolvedValueOnce(Response.json({version:"3.0.12"})).mockResolvedValueOnce(Response.json({...manifest,assets:[{...manifest.assets[0],sha256:"bad"}]}))
    await expect(checkForUpdates()).rejects.toThrow("暂时无法读取")
  })
  it("uses only the primary when it is healthy",async()=>{
    fetchMock.mockResolvedValueOnce(Response.json(manifest))
    await expect(checkForUpdates()).resolves.toMatchObject({available:true})
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})
