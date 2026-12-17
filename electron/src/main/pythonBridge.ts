import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process"
import { randomUUID } from "node:crypto"
import { existsSync, watch, type FSWatcher } from "node:fs"
import { join, resolve } from "node:path"
import { app } from "electron"
import type { BackendRequest, BackendResponse } from "../shared/types"

interface PendingRequest {
  resolve(value: unknown): void
  reject(error: Error): void
  timer: NodeJS.Timeout
}

export class PythonBridge {
  private process: ChildProcessWithoutNullStreams | null = null
  private pending = new Map<string, PendingRequest>()
  private buffer = ""
  private stderr = ""
  private restartUsed = false
  private stopping = false
  private developmentWatcher?: FSWatcher
  private developmentReloadNeeded = false
  private outstanding = new Set<string>()

  watchDevelopmentSources(): void {
    if (app.isPackaged || this.developmentWatcher) return
    try {
      const watcher = watch(resolve(app.getAppPath(), "python"), { persistent: false }, (_event, name) => {
        if (!name || /\.(py|jsx)$/i.test(name)) this.developmentReloadNeeded = true
      })
      this.developmentWatcher = watcher
      watcher.on("error", (error) => {
        console.warn("[python] 开发模式自动重载监听已停止：", error.message)
        this.closeDevelopmentWatcher()
      })
    } catch (error) { console.warn("[python] 开发模式无法监听后端文件：", error) }
  }

  closeDevelopmentWatcher(): void {
    this.developmentWatcher?.close()
    this.developmentWatcher = undefined
  }

  private pythonCommand(): { command: string; args: string[] } {
    const configured = process.env.NIVO_PYTHON
    const local = process.env.LOCALAPPDATA
      ? join(process.env.LOCALAPPDATA, "Programs", "Python", "Python312", "python.exe")
      : ""
    const command = configured || (local && existsSync(local) ? local : "python")
    if (app.isPackaged) {
      const bundledBackend = join(process.resourcesPath, "backend", "nivo_backend.exe")
      if (existsSync(bundledBackend)) return { command: bundledBackend, args: [] }
      return { command, args: [join(process.resourcesPath, "python", "nivo_backend.py")] }
    }
    return { command, args: [resolve(app.getAppPath(), "python", "nivo_backend.py")] }
  }

  private rejectPending(error: Error): void {
    for (const request of this.pending.values()) {
      clearTimeout(request.timer)
      request.reject(error)
    }
    this.pending.clear()
  }

  private start(): void {
    if (this.developmentReloadNeeded && !this.stopping && this.outstanding.size === 0 && this.process) {
      const previous = this.process
      this.process = null
      previous.stdin.end()
    }
    if (this.process && this.process.exitCode === null && !this.process.killed) return
    this.developmentReloadNeeded = false
    this.outstanding.clear()
    const executable = this.pythonCommand()
    this.buffer = ""
    this.stderr = ""
    const child = spawn(executable.command, executable.args, { stdio: ["pipe", "pipe", "pipe"], windowsHide: true })
    this.process = child
    child.stdout.setEncoding("utf8")
    child.stdout.on("data", (chunk: string) => { if (this.process === child) this.consume(chunk) })
    child.stdin.on("error", (reason) => {
      if (this.process !== child) return
      child.kill()
      this.process = null
      this.outstanding.clear()
      this.rejectPending(new Error(`素材处理后端通信失败：${reason.message}`))
    })
    child.stderr.on("data", (chunk: Buffer) => {
      if (this.process !== child) return
      const text = chunk.toString()
      this.stderr = `${this.stderr}${text}`.slice(-4000)
      console.error(`[python] ${text}`)
    })
    child.on("error", (reason) => {
      if (this.process !== child) return
      this.process = null
      this.outstanding.clear()
      this.rejectPending(new Error(`素材处理后端启动失败：${reason.message}`))
    })
    child.on("exit", (code, signal) => {
      if (this.process !== child) return
      this.process = null
      this.outstanding.clear()
      const detail = this.stderr.trim().split(/\r?\n/).slice(-3).join(" ").slice(-1200)
      const status = code !== null ? `退出码 ${code}` : signal ? `信号 ${signal}` : "未知状态"
      this.rejectPending(new Error(`素材处理后端已退出（${status}）${detail ? `：${detail}` : ""}`))
    })
  }

  private consume(chunk: string): void {
    this.buffer += chunk
    let newline = this.buffer.indexOf("\n")
    while (newline >= 0) {
      const line = this.buffer.slice(0, newline).trim()
      this.buffer = this.buffer.slice(newline + 1)
      if (line) {
        try {
          const response = JSON.parse(line) as BackendResponse
          this.outstanding.delete(response.id)
          const pending = this.pending.get(response.id)
          if (pending) {
            this.restartUsed = false
            clearTimeout(pending.timer)
            this.pending.delete(response.id)
            if (response.ok) pending.resolve(response.result)
            else pending.reject(new Error(`${response.error.code}: ${response.error.message}`))
          }
        } catch (error) {
          console.error("Invalid Python response", error)
        }
      }
      newline = this.buffer.indexOf("\n")
    }
  }

  async request<T>(request: Omit<BackendRequest, "id">): Promise<T> {
    this.start()
    const id = randomUUID()
    const payload: BackendRequest = { ...request, id }
    try {
      return await new Promise<T>((resolvePromise, reject) => {
        const timeout = request.method.startsWith("multilingual.") || request.method.startsWith("batchExport.") ? 180_000 : request.method === "adobe.extract" ? 120_000 : 30_000
        const timer = setTimeout(() => {
          this.pending.delete(id)
          reject(new Error(`素材处理请求超时：${request.method}`))
        }, timeout)
        this.pending.set(id, { resolve: (value) => resolvePromise(value as T), reject, timer })
        this.outstanding.add(id)
        this.process?.stdin.write(`${JSON.stringify(payload)}\n`)
      })
    } catch (error) {
      if (!this.stopping && !this.restartUsed && (!this.process || this.process.killed)) {
        this.restartUsed = true
        return this.request<T>(request)
      }
      throw error
    }
  }

  async stop(): Promise<void> {
    this.stopping = true
    const child = this.process
    this.process = null
    this.outstanding.clear()
    try {
      if (!child) return
      this.rejectPending(new Error("素材处理已取消，文件系统操作即将开始。"))
      if (child.exitCode !== null) return
      await new Promise<void>((resolvePromise) => {
        let finished = false
        const finish = (): void => {
          if (finished) return
          finished = true
          clearTimeout(timeout)
          resolvePromise()
        }
        const timeout = setTimeout(finish, 1_000)
        child.once("exit", finish)
        child.once("error", finish)
        child.kill()
      })
    } finally {
      this.stopping = false
    }
  }
}
