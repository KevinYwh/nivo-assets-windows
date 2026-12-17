import { spawnSync } from "node:child_process"
import { existsSync } from "node:fs"
import { resolve } from "node:path"

const framework = process.env.WINDIR || "C:\\Windows"
const candidates = [
  resolve(framework, "Microsoft.NET", "Framework64", "v4.0.30319", "csc.exe"),
  resolve(framework, "Microsoft.NET", "Framework", "v4.0.30319", "csc.exe")
]
const compiler = candidates.find(existsSync)
if (!compiler) throw new Error("未找到 Windows C# 编译器，无法构建 Native Messaging Host。")
const source = resolve("resources", "native-messaging", "NativeHost.cs")
const output = resolve("resources", "native-messaging", "Nivo Assets Native Host.exe")
const result = spawnSync(compiler, ["/nologo", "/target:exe", "/optimize+", `/out:${output}`, source], { stdio: "inherit" })
if (result.status !== 0) process.exit(result.status || 1)
console.log(`Built ${output}`)
