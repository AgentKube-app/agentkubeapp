# agentkubeapp

AgentKubeApp: make any application agentic.

`agentkubeapp` is AgentKubeApp's command line, `aka` (also installed as `agentkubeapp`): sign up, build agents with the
builder, chat with them and manage your projects from the terminal. It is a thin client on AgentKubeApp's API: your
agents are built and run by the service, and the CLI sends your requests and shows the answers.

## Install

```bash
npm install -g agentkubeapp
```

Needs Node.js 20 or later.

## Usage

```bash
aka login                    # sign in (opens your browser)
aka                          # open the home and run commands inside it
aka agents                   # or run one command straight from your shell
aka agent support chat       # chat with the agent "support"
aka help                     # every command; aka help <command> for usage and examples
```

One grammar for every command: the thing, which one, then the verb. `--json` prints the server's answer for scripts,
`--plain` drops colour and the header, `--project <slug>` acts in another project.

## Documentation

- [CLI quick start](https://github.com/AgentKube-app/agentkubeapp/blob/main/docs/start/cli-quickstart.md)
- [CLI reference](https://github.com/AgentKube-app/agentkubeapp/blob/main/docs/reference/cli.md): every command
- [All documentation](https://github.com/AgentKube-app/agentkubeapp/tree/main/docs)

## Licence

Apache-2.0. See [LICENSE](https://github.com/AgentKube-app/agentkubeapp/blob/main/LICENSE).
