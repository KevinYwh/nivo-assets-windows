# Nivo Assets for Windows

[简体中文](README.zh-CN.md) · [Product page](https://flowstudio.top/nivo-assets/) · [Guides](https://flowstudio.top/guides/)

Find the source artwork, switch between product variants, and export localized images. Nivo Assets brings a local media library and a Photoshop and Illustrator workbench together on Windows.

![Local asset library](docs/screenshots/library.webp)

## Try a project

1. Import a copy of a project folder. Use tags and previews to find the artwork.
2. Preview a batch rename or switch between product variants.
3. Check the text on each artboard, then export the selected images to a new folder.

<details>
<summary>Explore the workbench</summary>

**Batch rename**

![Batch rename](docs/screenshots/rename.webp)

**Multilingual artboards**

![Multilingual artboards](docs/screenshots/translation.webp)

**Quick switch**

![Quick switch](docs/screenshots/switch.webp)

**Batch export**

![Batch export](docs/screenshots/export.webp)

**Automatic tags**

![Automatic tags](docs/screenshots/tags.webp)

</details>

Adobe workflows require the corresponding desktop applications. Optional AI features send selected content to an external provider and may incur charges. Use sample data first. Browser collection is under maintenance.

[Windows installer](https://github.com/KevinYwh/nivo-assets-windows/releases/latest) · [Release notes](docs/releases/v3.0.14.md)

## Build from source · 3.0.14

> **Dependency warning** — npm audit reported 10 moderate findings in the packaging toolchain and no high or critical findings, in this snapshot. Review dependencies in an isolated environment before building. Avoid untrusted files.

Use Windows x64, Node.js 24 with npm, Python 3.12 and the .NET Framework C# compiler. Run in PowerShell from the repository root.

~~~powershell
py -3.12 -m venv .venv
$env:NIVO_PYTHON = (Resolve-Path .venv/Scripts/python.exe).Path
& $env:NIVO_PYTHON -m pip install -r electron/python/requirements.txt
npm --prefix electron ci
npm --prefix browser-extension test
npm --prefix electron test
& $env:NIVO_PYTHON -m unittest discover -s electron/python
npm --prefix electron run build
npm start
~~~

The public source uses a sample glossary. Edit it in Settings. Remote glossary updates are disabled unless you set NIVO_BRAND_RULES_URL to an HTTPS endpoint without credentials, query or fragment. Private project fixtures and release automation are excluded. Two optional tests skip without the local fixture.

## Contributing

Include the Windows version, file format and steps to reproduce in an issue. Share only synthetic examples. Never attach private artwork, API keys or complete project libraries.

## License

[AGPL-3.0-only](LICENSE) · Third-party dependencies retain their own licenses.
