# Contributing to AgentKubeApp

Thank you for helping. Bug reports, fixes, docs and new tools are all welcome.

## Before you start

- **Sign the CLA once.** On your first pull request the CLA bot links `CLA.md` and asks you to agree in a comment.
- **Security issues** go privately to the address in `SECURITY.md`, never in a public issue.
- For a larger change, open an issue first so we can agree on the approach.

## Working on the code

```bash
npm ci
npm run build      # runs the boundary check first
npm test           # every package's tests
```

Node 24 is the supported version. The connector image builds with Docker or Podman:
`docker build -f containers/gateway/Containerfile -t agentkubeapp/connector:dev .`. Images never run as root.

## Rules the build enforces

- **The boundary check** (`npm run boundary`): nothing in this repository may import AgentKubeApp's private packages.
  An engine plugs in through `@agentkubeapp/engine-api`.
- **No secrets in the repository**: no `.env`, licences, keys, tokens or `.agentkubeapp/` state. Use `${VAR}` in config
  files and keep values in `.env` or a vault.
- **Synthetic data only** in `examples/` and tests: `example.com` / `example.org` addresses, made-up names.

## Pull requests

- One topic per pull request, with tests for what changed.
- Commit messages say what changed and why, in plain words.
- CI must pass: build, boundary check, tests.
