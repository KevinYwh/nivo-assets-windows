# Nivo Assets for Windows

[English](README.md) · [产品主页](https://flowstudio.top/nivo-assets/) · [使用指南](https://flowstudio.top/guides/)

把素材查找、版本切换和多语言导出放在同一个工作流程中。Nivo Assets 是面向 Windows 设计师的本地素材库与 Photoshop、Illustrator 电商工作台。

![本地素材库](docs/screenshots/library.webp)

## 从一个项目开始

1. 用项目副本建立素材库，通过标签和预览找到设计文件。
2. 预览批量重命名结果，或按型号、语言切换版本。
3. 核对各画板的文字，选择要导出的图片并输出到新文件夹。

<details>
<summary>查看工作台截图</summary>

**批量重命名**

![批量重命名](docs/screenshots/rename.webp)

**多语种画板**

![多语种画板](docs/screenshots/translation.webp)

**快速切换**

![快速切换](docs/screenshots/switch.webp)

**批量导出**

![批量导出](docs/screenshots/export.webp)

**自动标签**

![自动标签](docs/screenshots/tags.webp)

</details>

Adobe 工作流需要单独安装对应的桌面应用。可选 AI 功能会把所选内容发送给外部服务商，可能产生费用，请先用示例数据验证。浏览器收藏功能维护中。

[Windows 安装包](https://github.com/KevinYwh/nivo-assets-windows/releases/latest) · [更新说明](docs/releases/v3.0.14.md)

## 从源码构建 · 3.0.14

> **依赖告警**　此版本 npm audit 报告 10 项中危告警，涉及打包工具链，无严重或高危告警。请先在隔离环境中审查依赖，避免打开不可信文件。

使用 Windows x64、Node.js 24 和 npm、Python 3.12、.NET Framework C# 编译器。在仓库根目录打开 PowerShell。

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

公开版使用示例词库，可在设置中编辑。默认关闭远程词库更新。如需使用，请将 NIVO_BRAND_RULES_URL 设为不含凭据、查询参数或片段的 HTTPS 地址。仓库不包含内部项目样本和发布自动化，缺少样本时会跳过两项可选测试。

## 参与贡献

提交 Issue 时请附 Windows 版本、文件格式与复现步骤。请使用模拟样例，勿上传客户原稿、API 密钥或完整素材库。

## 许可

[AGPL-3.0-only](LICENSE) · 第三方依赖沿用各自许可。
