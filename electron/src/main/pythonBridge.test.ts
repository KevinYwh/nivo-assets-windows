import { EventEmitter } from "node:events"
import { describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({ spawn: vi.fn(), watch: vi.fn() }))
vi.mock("electron", () => ({ app: { isPackaged: false, getAppPath: () => "E:/dev/nivo" } }))
vi.mock("node:child_process", () => ({ spawn: mocks.spawn }))
vi.mock("node:fs", () => ({ watch: mocks.watch, existsSync: () => false }))

import { PythonBridge } from "./pythonBridge"

function childProcess() {
  const process = Object.assign(new EventEmitter(), {
    exitCode: null,
    killed: false,
    stdin: Object.assign(new EventEmitter(), {write:vi.fn(),end:vi.fn()}),
    stdout: Object.assign(new EventEmitter(), {setEncoding:vi.fn()}),
    stderr: new EventEmitter()
  })
  return {
    process,
    reply(index: number, result: string) {
      const {id} = JSON.parse(process.stdin.write.mock.calls[index][0])
      process.stdout.emit("data",JSON.stringify({id,ok:true,result})+"\n")
    }
  }
}

describe("development Python reload", () => {
  it("lets requests finish, lazily reloads, and ignores exit events from the old process", async () => {
    const first=childProcess(), second=childProcess()
    const watcher=Object.assign(new EventEmitter(),{close:vi.fn()})
    mocks.spawn.mockReturnValueOnce(first.process).mockReturnValueOnce(second.process)
    let edited!: (event: string,name: string)=>void
    mocks.watch.mockImplementation((_path,_options,listener) => {edited=listener;return watcher})
    const bridge=new PythonBridge()
    bridge.watchDevelopmentSources()
    const request={method:"asset.inspect" as const,params:{path:"demo.png"}}
    const inProgress=bridge.request(request)
    edited("change","nivo_backend.py")
    const secondInFlight=bridge.request(request)
    expect(mocks.spawn).toHaveBeenCalledTimes(1)
    first.reply(0,"first"); first.reply(1,"second")
    await expect(Promise.all([inProgress,secondInFlight])).resolves.toEqual(["first","second"])
    const afterEdit=bridge.request(request)
    expect(first.process.stdin.end).toHaveBeenCalledOnce()
    expect(mocks.spawn).toHaveBeenCalledTimes(2)
    first.process.emit("exit",0,null)
    second.reply(0,"new")
    await expect(afterEdit).resolves.toBe("new")
    edited("change","requirements.txt")
    const unchanged=bridge.request(request)
    expect(mocks.spawn).toHaveBeenCalledTimes(2)
    second.reply(1,"same")
    await expect(unchanged).resolves.toBe("same")
    bridge.closeDevelopmentWatcher()
    expect(watcher.close).toHaveBeenCalledOnce()
  })
})
