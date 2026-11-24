# Third-party software in agentkubeapp/connector

The connector image runs one file of ours: `/app/connector.mjs`, the minified AgentKubeApp connector. Everything else in the image
is third-party open source, installed unchanged from its publisher. Each is under its own licence, listed below. The full
licence texts are in the image: Debian packages under `/usr/share/doc/<package>/copyright`, and Python and Node packages in
their package folders under `/opt/venv` and `/opt/node-libs`.

## Standard tag (default)

| Component | Licence | From |
|---|---|---|
| Debian 12 (bookworm) base and its packages | Various (DFSG free) | Debian, through `node:24-bookworm-slim` |
| Node.js 24 | MIT | Node.js |
| Python 3 | PSF License | Debian |
| Chromium | BSD-3-Clause and others | Debian |
| Noto fonts (incl. Naskh Arabic, Nastaliq Urdu) | SIL Open Font License 1.1 | Debian `fonts-noto-*` |
| Amiri font | SIL Open Font License 1.1 | Debian `fonts-hosny-amiri` |
| DejaVu fonts | Bitstream Vera / public domain | Debian |
| curl, jq, git, tini | MIT / curl, MIT, GPL-2.0, MIT | Debian |
| bubblewrap, socat (the conversation sandbox) | LGPL-2.0-or-later, GPL-2.0 | Debian |
| npm (the package installer, /opt/installer) | Artistic-2.0 | npm |
| requests | Apache-2.0 | PyPI |
| Pillow | MIT-CMU (HPND) | PyPI |
| CairoSVG | LGPL-3.0-or-later | PyPI |
| python-docx | MIT | PyPI |
| openpyxl | MIT | PyPI |
| pypdf | BSD-3-Clause | PyPI |
| reportlab | BSD-3-Clause | PyPI |
| msal | MIT | PyPI |
| matplotlib | PSF-based (matplotlib licence) | PyPI |
| numpy | BSD-3-Clause | PyPI |
| docx (npm) | MIT | npm |
| exceljs | MIT | npm |
| pdf-lib | MIT | npm |

## Dev tag (adds)

| Component | Licence | From |
|---|---|---|
| .NET 8 SDK | MIT | Microsoft package repository |
| Azure CLI | MIT | Microsoft package repository |
| Google Cloud CLI | Apache-2.0 | Google package repository |
| AWS CLI v2 | Apache-2.0 | AWS installer |
| build-essential (gcc, make) | GPL-3.0 and others | Debian |
| pnpm | MIT | corepack |
