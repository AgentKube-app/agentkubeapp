# Third-party software in agentkubeapp/cli

The CLI image runs our packages `agentkubeapp`, `@agentkubeapp/core` and `@agentkubeapp/spec` (Apache-2.0), installed
under `/opt/aka/node_modules`. Everything else in the image is third-party open source, installed unchanged from its
publisher. Each is under its own licence, listed below. The full licence texts are in the image: Debian packages under
`/usr/share/doc/<package>/copyright`, and Node packages in their package folders under `/opt/aka/node_modules`.

| Component | Licence | From |
|---|---|---|
| Debian 12 (bookworm) base and its packages | Various (DFSG free) | Debian, through `node:24-slim` |
| Node.js 24 | MIT | Node.js |
| yaml | ISC | npm |
