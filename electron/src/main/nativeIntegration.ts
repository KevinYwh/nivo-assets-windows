import { execFile } from "node:child_process"
import { existsSync } from "node:fs"
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises"
import { join, resolve } from "node:path"
import { promisify } from "node:util"
import { app, shell } from "electron"
import type { BrowserIntegrationStatus } from "../shared/types"
import { NATIVE_HOST_NAME, NIVO_EXTENSION_ID } from "./nativeMessaging"

const execFileAsync = promisify(execFile)
const REGISTRY_KEYS = [
  `HKCU\\Software\\Google\\Chrome\\NativeMessagingHosts\\${NATIVE_HOST_NAME}`,
  `HKCU\\Software\\Microsoft\\Edge\\NativeMessagingHosts\\${NATIVE_HOST_NAME}`
]

function packagedResource(...parts: string[]): string {
  return app.isPackaged ? join(process.resourcesPath, ...parts) : resolve(app.getAppPath(), "resources", ...parts)
}

export function nativeHostManifestPath(): string {
  return join(nativeHostDirectory(), `${NATIVE_HOST_NAME}.json`)
}

function nativeHostExecutablePath(): string {
  return join(nativeHostDirectory(), "Nivo Assets Native Host.exe")
}

function nativeHostDirectory(): string {
  return app.isPackaged ? packagedResource("native-messaging") : join(app.getPath("userData"), "browser-bridge-dev")
}

export function browserExtensionPath(): string {
  return app.isPackaged
    ? packagedResource("browser-extension", "chrome")
    : resolve(app.getAppPath(), "..", "browser-extension", "dist", "chrome")
}

export function nativeActivityPath(): string {
  return join(app.getPath("userData"), "native-messaging-activity.json")
}

export async function recordNativeActivity(): Promise<void> {
  await writeFile(nativeActivityPath(), JSON.stringify({ timestamp: Date.now() }), "utf8")
}

async function registryValue(key: string): Promise<string> {
  try {
    const { stdout } = await execFileAsync("reg.exe", ["query", key, "/ve"], { windowsHide: true, encoding: "utf8" })
    const match = stdout.match(/REG_SZ\s+(.+)$/m)
    return match?.[1]?.trim() || ""
  } catch {
    return ""
  }
}

async function lastActivity(): Promise<number> {
  try {
    const value = JSON.parse(await readFile(nativeActivityPath(), "utf8")) as { timestamp?: number }
    return Number(value.timestamp) || 0
  } catch {
    return 0
  }
}

export async function getBrowserIntegrationStatus(): Promise<BrowserIntegrationStatus> {
  const manifest = nativeHostManifestPath()
  const [chromeValue, edgeValue, activity] = await Promise.all([
    registryValue(REGISTRY_KEYS[0]), registryValue(REGISTRY_KEYS[1]), lastActivity()
  ])
  const expected = manifest.toLowerCase()
  const chromeRegistered = chromeValue.toLowerCase() === expected
  const edgeRegistered = edgeValue.toLowerCase() === expected
  const hostReachable = existsSync(manifest) && existsSync(nativeHostExecutablePath())
  return {
    registered: chromeRegistered && edgeRegistered,
    chromeRegistered,
    edgeRegistered,
    hostReachable,
    extensionConnected: activity > Date.now() - 15_000,
    lastActivity: activity,
    extensionId: NIVO_EXTENSION_ID,
    extensionPath: browserExtensionPath(),
    error: hostReachable ? "" : "Native Messaging Host 清单不存在，请重新安装 Nivo Assets。"
  }
}

export async function repairBrowserIntegration(): Promise<BrowserIntegrationStatus> {
  const manifest = nativeHostManifestPath()
  if (!app.isPackaged) {
    const directory = nativeHostDirectory()
    await mkdir(directory, {recursive:true})
    await copyFile(packagedResource("native-messaging", "Nivo Assets Native Host.exe"), nativeHostExecutablePath())
    await copyFile(packagedResource("native-messaging", `${NATIVE_HOST_NAME}.json`), manifest)
    await writeFile(join(directory,"nivo-dev-host.txt"), `${process.execPath}\n${app.getAppPath()}\n`, "utf8")
  }
  if (!existsSync(manifest) || !existsSync(nativeHostExecutablePath())) throw new Error("安装资源不完整，请重新安装 Nivo Assets。")
  for (const key of REGISTRY_KEYS) {
    await execFileAsync("reg.exe", ["add", key, "/ve", "/t", "REG_SZ", "/d", manifest, "/f"], { windowsHide: true })
  }
  return getBrowserIntegrationStatus()
}

export async function openBrowserExtensionFolder(): Promise<void> {
  const path = browserExtensionPath()
  if (!existsSync(path)) throw new Error("扩展目录不存在，请重新构建或安装 Nivo Assets。")
  const error = await shell.openPath(path)
  if (error) throw new Error(error)
}

export async function openExtensionManager(browser: "chrome" | "edge"): Promise<void> {
  const local = process.env.LOCALAPPDATA || ""
  const programFiles = process.env.PROGRAMFILES || "C:\\Program Files"
  const programFilesX86 = process.env["PROGRAMFILES(X86)"] || "C:\\Program Files (x86)"
  const candidates = browser === "chrome"
    ? [join(local, "Google", "Chrome", "Application", "chrome.exe"), join(programFiles, "Google", "Chrome", "Application", "chrome.exe"), join(programFilesX86, "Google", "Chrome", "Application", "chrome.exe")]
    : [join(programFilesX86, "Microsoft", "Edge", "Application", "msedge.exe"), join(programFiles, "Microsoft", "Edge", "Application", "msedge.exe")]
  const executable = candidates.find(existsSync)
  if (!executable) throw new Error(`未找到 ${browser === "chrome" ? "Chrome" : "Edge"}。`)
  await execFileAsync(executable, [`${browser}://extensions`], { windowsHide: false })
}
