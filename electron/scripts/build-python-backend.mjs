import { existsSync, mkdirSync, rmSync } from "node:fs"
import { spawnSync } from "node:child_process"
import { join, resolve } from "node:path"

const localPython = process.env.LOCALAPPDATA
  ? join(process.env.LOCALAPPDATA, "Programs", "Python", "Python312", "python.exe")
  : ""
const candidates = [
  process.env.NIVO_PYTHON ? { command: process.env.NIVO_PYTHON, prefix: [] } : null,
  localPython ? { command: localPython, prefix: [] } : null,
  { command: "python", prefix: [] },
  { command: "py", prefix: ["-3"] }
].filter(Boolean)

function findPython() {
  for (const candidate of candidates) {
    if (candidate.command.includes("\\") && !existsSync(candidate.command)) continue
    const result = spawnSync(candidate.command, [...candidate.prefix, "-c", "import sys; print(sys.executable)"], {
      encoding: "utf8",
      windowsHide: true
    })
    if (result.status === 0) return candidate
  }
  throw new Error("未找到可用的 Python。请安装 Python 3.12，或通过 NIVO_PYTHON 指定解释器。")
}

const python = findPython()
const dependencyCheck = spawnSync(
  python.command,
  [...python.prefix, "-c", "import PyInstaller, PIL, cv2, psd_tools, win32com.client, pythoncom, fitz, openpyxl"],
  { encoding: "utf8", windowsHide: true }
)
if (dependencyCheck.status !== 0) {
  throw new Error("Python 后端构建依赖不完整。请执行：pip install -r python/requirements.txt")
}

const source = resolve("python", "nivo_backend.py")
const outputDirectory = resolve("resources", "backend")
const buildDirectory = resolve("build", "python-backend")
rmSync(outputDirectory, { recursive: true, force: true })
rmSync(buildDirectory, { recursive: true, force: true })
mkdirSync(outputDirectory, { recursive: true })
mkdirSync(buildDirectory, { recursive: true })

const excludedModules = [
  "torch", "torchvision", "torchaudio",
  "tensorflow", "keras", "jax", "jaxlib", "cupy",
  "pandas", "matplotlib", "sklearn", "numba", "llvmlite",
  "scipy", "skimage",
  "dask", "av", "IPython", "notebook", "pytest"
]
const excludeArguments = excludedModules.flatMap((name) => ["--exclude-module", name])

const result = spawnSync(python.command, [
  ...python.prefix,
  "-m", "PyInstaller",
  "--noconfirm",
  "--clean",
  "--onefile",
  "--name", "nivo_backend",
  "--distpath", outputDirectory,
  "--workpath", resolve(buildDirectory, "work"),
  "--specpath", resolve(buildDirectory, "spec"),
  "--add-data", `${resolve("python", "multilingual_ps.jsx")};.`,
  "--add-data", `${resolve("python", "multilingual_ai.jsx")};.`,
  "--add-data", `${resolve("python", "batch_export.jsx")};.`,
  "--add-data", `${resolve("python", "naming_units.jsx")};.`,
  "--add-data", `${resolve("python", "naming_selection.jsx")};.`,
  "--hidden-import", "openpyxl",
  "--hidden-import", "pythoncom",
  "--hidden-import", "pywintypes",
  "--hidden-import", "win32com.client",
  ...excludeArguments,
  source
], { stdio: "inherit", windowsHide: true })
if (result.status !== 0) process.exit(result.status || 1)

const output = resolve(outputDirectory, "nivo_backend.exe")
if (!existsSync(output)) throw new Error("Python 后端构建完成，但未找到 nivo_backend.exe。")
console.log(`Built ${output}`)
