# Feature flags

About 2 minutes to read. Every area of the console has a flag with one of three states. The list ships with
AgentKubeApp; this page shows some of it.

**On this page**

- [States](#states)
- [Turning a flag off](#turning-a-flag-off)
- [Examples](#examples)
- [Related](#related)

## States

| State | What you see |
|---|---|
| `on` | Shown and working. |
| `preview` | Shown as **Coming soon**, not usable. |
| `off` | Not shown anywhere: no menu entry, no button, no link. |

A flag may have a different state on the hosted service, for example where a feature is self-hosted only. A flag can
also be a **pilot** flag: off until a pilot passes, and only the operator of a deployment can turn it on for the pilot.
No flag is a pilot flag today.

## Turning a flag off

Overrides go in `runtime.yaml` under `features:`, and may only turn a flag **off**, never on:

```yaml
features:
  golive.embed: off
```

Keys are stable: `runtime.yaml` and the console name them the same way. `off` and `false` both turn a flag off. An
unknown key, or any other value, is ignored with a warning. The one exception is `tests: true`, which unlocks the
**Tests** page on any plan.

## Examples

| Key | What it covers | State |
|---|---|---|
| `conversations` | One list of conversations from every source, with filters | on |
| `agent.steps` | Agent › Steps: steps editor, schedules, packages, tools | on |
| `agent.try` | Agent › Try: a conversation in Test mode | on |
| `golive` | Go live: widget on or off, snippet, hosted chat page | on |
| `golive.widgetDesigner` | Widget designer: themes, parts | preview |
| `deploy` | Deploy: environments, deploy files, start locally | on self-hosted, off hosted |
| `deploy.promote`, `deploy.rollback` | Promote and roll back between environments | preview |
| `monitor` | Monitor: usage and cost by activity and source | on |
| `settings.sso` | Directory and SSO | preview |
| `projects.multiple` | Several projects per organization: the project switcher, `projects/<slug>/` | on |
| `tests.suite` | Tests: suite, cases, runs, on the plans that include it | on |
| `inbox.twoApprover` | Two-approver production approvals | off |
| `engine.agentRuntime` | The agent runtime choice: AgentKubeApp (`agentkubeapp`) or Claude (`claude`). Claude is the default when it is available | on |

## Related

- [Configuration](../reference/configuration.md)
