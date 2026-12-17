# Windows build inputs for 3.0.14

The release uses the Electron lockfile, Node.js 24.14.0 and Python 3.12 on Windows x64. Run the README build steps followed by `npm --prefix electron run dist:win`. The unsigned installer is built with NSIS.

Python packages used for this build (upstream sources and license information):

- [Pillow 11.3.0](https://pypi.org/project/pillow/11.3.0/)
- [opencv-python 4.13.0.92](https://pypi.org/project/opencv-python/4.13.0.92/)
- [psd-tools 1.17.0](https://pypi.org/project/psd-tools/1.17.0/)
- [pywin32 311](https://github.com/mhammond/pywin32/tree/b311)
- [PyMuPDF 1.27.2.3](https://pypi.org/project/PyMuPDF/1.27.2.3/#files) and [MuPDF 1.27.2](https://github.com/ArtifexSoftware/mupdf/tree/1.27.2) under the GNU AGPL
- [PyInstaller 6.19.0](https://pypi.org/project/pyinstaller/6.19.0/)
- [openpyxl 3.1.5](https://pypi.org/project/openpyxl/3.1.5/)

The source code of [Electron 45.8.0](https://github.com/electron/electron/tree/v45.8.0) is available upstream. The distribution includes the Electron and Chromium license files.
