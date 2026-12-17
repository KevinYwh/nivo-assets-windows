import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

const root = dirname(fileURLToPath(import.meta.url))
const files = ["native-client.js", "shortcut.js", "background.js", "content-script.js", "popup.html", "popup.css", "popup.js", "badge.svg", "README.md", "PRIVACY.md"]

for (const target of ["chrome", "edge"]) {
  const output = join(root, "dist", target)
  await rm(output, { recursive: true, force: true })
  await mkdir(output, { recursive: true })
  const manifest = JSON.parse(await readFile(join(root, "manifest.json"), "utf8"))
  manifest.name = target === "edge" ? "Nivo Assets 图片收藏（Edge）" : "Nivo Assets 图片收藏"
  await writeFile(join(output, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`, "utf8")
  await Promise.all(files.map((file) => cp(join(root, file), join(output, file))))
}

console.log("Built unpacked Chrome and Edge extensions in browser-extension/dist.")
