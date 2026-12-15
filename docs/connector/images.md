# The gateway images

The customer's gateway (`agentkubeapp/gateway`) is one container on their machine. It runs their tools and MCP servers.
It comes in three tags. All of them run the same gateway program as user 1001 and keep everything in the `/data` volume.
Of AgentKubeApp's own code they hold only the minified gateway file (`/app/connector.mjs`). The standard and dev tags
also hold two small helpers: the `agentkube-block` script (a plain Python script) and `akc-drop` (the sandbox's
user switch, built from a 30-line C file).

| Tag | Offered in **Pair a gateway** as | What tools can use | Sandbox | Size (about) |
|---|---|---|---|---|
| `agentkubeapp/gateway` (`latest`) | **Standard** | Node 24; Python 3 (Debian 13) with requests, Pillow, CairoSVG, python-docx, openpyxl, pypdf, reportlab, msal, matplotlib, numpy; Chromium (headless shell); Noto fonts with Arabic and Urdu, Amiri; Node docx, exceljs, pdf-lib; git, curl, jq; the gateway blocks (`agentkube-block`). No npm. | sealed (seccomp profile in the command) | 1.9 GB |
| `agentkubeapp/gateway:dev` | **Standard + app development** (the default) | All of the standard tag, plus npm, pnpm, the .NET 8 SDK, build tools, Google Cloud CLI, AWS CLI v2, Azure CLI | sealed when **Seccomp sandbox** is ticked | 3.5 GB |
| `agentkubeapp/gateway:slim` | **Slim** | Node 24 only | none: command tools run as the gateway's own user | 60 MB |

The command-line tools the image puts on `PATH` for tools: `node`, `python3` (the virtual environment), `chromium`, `git`,
`curl`, `jq` and `agentkube-block`. `akc-drop`, `bwrap` and `socat` are the sandbox's own; tools do not call them.

## The conversation sandbox
Each conversation's tool runs get a sandbox of their own inside the container (standard and dev tags). Run the container
with AgentKubeApp's seccomp profile (it is inside the image) so the sandbox is **sealed**; without it the gateway uses
weaker isolation, with a user of its own for each conversation. How, for `docker run`, Compose, Podman and Kubernetes, and gVisor or sysbox for the
strongest isolation: [sandbox.md](sandbox.md).

## Switching tags
Stop the container and start the other tag with the same `/data` volume. The gateway keeps its identity and keys in
`/data`, so it reconnects as itself with no new pairing. **Settings** › **Execution & Gateway** › **Switch image** shows
the commands; `aka gateway switch standard|dev` runs them.

```bash
docker rm -f agentkubeapp-gateway
docker run -d --name agentkubeapp-gateway --restart unless-stopped --security-opt seccomp="$PWD/agentkube-seccomp.json" \
  -v agentkubeapp-gateway:/data agentkubeapp/gateway:dev
```

## Where tools find things
- Python: `python3` is the image's virtual environment (`/opt/venv`). Its libraries are read-only; a tool cannot `pip install`.
- Node: `require('exceljs')`, `require('docx')` and `require('pdf-lib')` work from any script (`NODE_PATH=/opt/node-libs/node_modules`).
- Chromium: `chromium` on `PATH`, `/usr/local/bin/chromium` (`AGENTKUBEAPP_CHROMIUM`). It is Chrome's headless shell.
  `read_page` uses it for pages built by JavaScript.
- PDFs: write them directly (reportlab in Python, pdf-lib in Node), or print HTML with Chromium:
  `chromium --headless=new --no-sandbox --print-to-pdf=out.pdf page.html`. LibreOffice is not in the image.
- Writable places: `/data/work` (the home folder) and, during a conversation, `AGENTKUBEAPP_SESSION_DIR`, `AGENTKUBEAPP_WORK_DIR`
  and `AGENTKUBEAPP_OUT_DIR`. Files a tool writes to `AGENTKUBEAPP_OUT_DIR`, or at the top of `AGENTKUBEAPP_WORK_DIR`, come back to
  the chat as drafts.
- The work folder: `AGENTKUBEAPP_WORK_DIR` is `/data/sessions/<conversation>/<folder>`, `files` unless the
  conversation chose another work folder. It is made for the run, and every file of the conversation (uploads and earlier
  drafts) is there by its name, so `logo.png` in a page or a script just works. Subfolders a tool makes there (an app's
  sources) stay as its workspace; only files at the top become drafts.
- Each tool run logs one line on the gateway: the tool, how long it took, whether it worked and how many files it made.
  Never its arguments.

## Gateway blocks (`agentkube-block`)
One command in the standard image (and so in dev), at `/usr/local/bin/agentkube-block`. A tool calls a block
instead of carrying a long inline script, and the gateway reports `blocks: ["html-to-image", "docs", "zip", "read-page"]`
in its capabilities. The command also has `state` (see [sandbox.md](sandbox.md#state-that-outlives-a-conversation)). Every block works in `AGENTKUBEAPP_WORK_DIR` (or the current folder),
reads inputs only from there, writes `NAME-v1`, `NAME-v2`, … (the next free number for that file type; a PNG and its PDF
share one; never overwriting) to
`AGENTKUBEAPP_OUT_DIR` (or the work folder), and prints one JSON line. Exit codes: 0 done, 1 failed, 2 refused (arguments,
names or paths not allowed).

```bash
agentkube-block html-to-image flyer.html --size 1080x1350 --out flyer        # flyer-v1.png + flyer-v1.pdf (Chromium)
agentkube-block html-to-image --html '<h1>Hi</h1>' --size 800x600 --out card --format png
agentkube-block html-to-image mock.html --size 390xauto --out mock           # the page's own height, up to 8000 px
agentkube-block docs --spec '{"title":"Quote","blocks":[{"heading":"Quote"},{"text":"Hello"},{"bullets":["a","b"]},
  {"table":{"header":["item","qty"],"rows":[["flyer",2]]}},{"image":"logo.png","width_cm":5},{"pagebreak":true}]}' --out quote.docx
agentkube-block docs --spec spec.json --out prices.xlsx                     # or "sheets": [{"name","header","rows","widths"}]
agentkube-block zip --dir site --out site                                   # site-v1.zip, hidden files left out
agentkube-block read-page https://example.org/times --render [--out times]  # Chromium dump-dom, then text
agentkube-block --list
```

- `html-to-image`: the page from a file in the work folder, `--html`, or standard input. Its base address is the work
  folder, so uploads and drafts load by name; scripts, frames and plugins are off (a Content Security Policy), and anything
  it refers to outside the work folder (`../`,
  other `file://` paths) is refused. The PDF page is the same size as the image. `--format` is `png`, `pdf` and/or
  `html` (default `png,pdf`).
- `docs`: `--spec` is JSON, a JSON file in the work folder, or `-`; `--out name.docx|.xlsx|.pdf` (or `--type`) picks the
  document. Blocks: `heading` (with `level`), `text`, `bullets`, `numbers`, `table`, `image`, `pagebreak`. Word with
  python-docx, Excel with openpyxl (a value starting with `=` is a formula), PDF with reportlab (A4, or `"page": "letter"`).
- `zip`: a folder inside the work folder; a zip over 10 MB is refused (a conversation keeps files up to 10 MB).
- `read-page`: http and https only; `--render` for pages built by JavaScript.
- Inputs (HTML files, spec files, images, folders to zip) are found by name in the work folder, or else in the session
  folder; nothing outside those two. Temporary files go under the work folder's `.tmp/` (never `/tmp`); the block removes
  its own, and the gateway removes `.tmp/` after every tool run.
- An empty document is refused (exit 2, "the document has no content"): a spec with no blocks and no sheets, or blocks with
  no text (a page break alone is not content). A Word or PDF needs text blocks; an Excel needs tables or `sheets`.

### `--from-args`: the tool's own arguments on standard input
A command tool gets its arguments as JSON on standard input (the command-tool convention), so the simplest TOOL.md is one
line, with no `{placeholders}` and nothing else on the command line:

```bash
agentkube-block html-to-image --from-args   # {"html": "<h1>Hi</h1>", "size": "1080x1350", "name": "flyer", "format": "png"?}
agentkube-block docs --from-args            # {"content": {"title": ..., "blocks": [...]} or {"sheets": [...]}, "name": "quote", "type": "pdf"?}
agentkube-block zip --from-args             # {"files": {"index.html": "<h1>Hi</h1>", "css/site.css": "..."}, "name": "site"}
```

- `html-to-image`: `html` (the page as text), `size` (`WxH`), `name`, optional `format` (`png`, `pdf` and/or `html`).
- `docs`: `content` (or `spec`): an object, or the same as JSON text, with `title` + `blocks`, or `sheets`; `name`;
  optional `type` (`docx`, `xlsx`, `pdf`, or a comma list). Without `type` it makes every kind the content can fill, all
  with one draft number: Word and PDF from text blocks, Excel when there are tables or sheets (`"types"` in the answer
  says which). A `name` ending in `.docx`, `.xlsx` or `.pdf` picks that one.
- `zip`: `files` (an object, or JSON text, of path → file text; a value that is not text is written as JSON) and `name`.
  The files are written under `.tmp/`, zipped and removed; a path that is absolute or climbs out (`..`) is refused.
- Errors are one JSON line with a clear message (`"html" is required ...`, `"content" is not valid JSON ...`), exit 2.
  The TOOL.md must declare each argument as a string; an object the engine turned into `[object Object]` is refused
  with a message saying to pass it as JSON text.

When a command tool fails, the gateway answers the last ~1,500 characters of its standard error (a traceback ends with
the exception; a block's JSON line when there is no standard error) and its run log line notes the exit code
(`tool flyer: 812 ms, failed (exit 2), 0 files`).

Answer: `{"ok": true, "block": "html-to-image", "draft": 2, "files": ["flyer-v2.png", "flyer-v2.pdf"], "size": "1080x1350"}`,
or `{"ok": false, "block": "docs", "error": "..."}`.

## Owners who need more
Build your own image on top of ours and run that instead. For example:

```Dockerfile
FROM agentkubeapp/gateway:latest
USER root
RUN apt-get update && apt-get install -y --no-install-recommends libreoffice-writer-nogui && rm -rf /var/lib/apt/lists/*   # exact Word-to-PDF
RUN /opt/venv/bin/pip install --no-cache-dir pandas==2.2.3
USER 1001
```

Keep `USER 1001` at the end. AgentKubeApp never installs anything in your image, and never restarts your container on
its own.

## Updates without doing anything (rootless Podman)
Run the gateway with Podman's auto-update label, and turn on Podman's timer once:

```bash
podman run -d --name agentkubeapp-gateway --label io.containers.autoupdate=registry -v agentkubeapp-gateway:/data docker.io/agentkubeapp/gateway:latest
podman generate systemd --new --name agentkubeapp-gateway --files && mkdir -p ~/.config/systemd/user && mv container-agentkubeapp-gateway.service ~/.config/systemd/user/
systemctl --user enable --now container-agentkubeapp-gateway.service podman-auto-update.timer
```

## How we build them
`scripts/connector-images.sh <version>` builds all three tags (`slim`, `<version>` and `latest`, `<version>-dev` and
`dev`). It checks that each one runs as user 1001, runs the use-case checks in `containers/gateway/checks/` inside the
standard and dev tags, and, when Trivy is installed, writes a vulnerability scan and SBOM per tag
(`build/connector-images/<version>/`). Run it weekly for security patches and on every release. It never pushes. The licences are in the image at `/usr/share/doc/agentkubeapp/THIRD-PARTY-NOTICES.md`.
