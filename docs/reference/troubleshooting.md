# Troubleshooting

Common problems and what to do. Find the symptom, then follow the fix.

**On this page**

- [Account and console](#account-and-console)
- [Agents and models](#agents-and-models)
- [Widget](#widget)
- [Gateway (connector)](#gateway-connector)
- [Self-hosted runtime](#self-hosted-runtime)
- [Still stuck](#still-stuck)

## Account and console

| Symptom | Fix |
|---|---|
| No verification email | Check your spam folder. |
| A page or button says **Coming soon** | That feature is in preview. See [Feature flags](../concepts/feature-flags.md). |
| A button is faded or missing | Your role does not allow it. See [Roles and access](../concepts/roles-and-access.md). |

## Agents and models

| Symptom | Fix |
|---|---|
| The agent answers with a provider error | Add or replace the key in **Settings** › **Models and providers**. Use **Test** on the card. |
| A file shows errors after a hand edit | Run `npx agentkubeapp-gateway validate --folder <path>` and fix each diagnostic. |
| A chat hangs | Run `npx agentkubeapp-gateway diagnose --folder <path>` to see the last turns and model calls. |

## Widget

| Symptom | Fix |
|---|---|
| Nothing appears on the site | Check that the snippet is before `</body>` and `data-agent` names an existing agent. |
| `403` in the browser console | Add the site in **Settings** › **Domain restrictions**, or check the widget key in `data-key`. |
| `/w.js` answers 404 on your runtime | The widget is not built in this image. Rebuild with `npm run build`. |

## Gateway (connector)

| Log line | Fix |
|---|---|
| `not paired yet` | Start with `AGENTKUBEAPP_PAIR=<code>` from **Settings** › **Engine and gateway** › **Pair a gateway**. |
| `pairing refused (...)` | The code was used or expired. Make a new one. |
| `cannot reach AgentKubeApp to pair` | Allow outbound HTTPS to `agentkube.app`. |
| `refusing to run as root` | Do not run the image with `--user 0`. |
| `AGENTKUBEAPP_URL must be https` | Use an `https://` address. |
| `sandbox: weak (...)` | Run with the seccomp profile. See [Connect your gateway](../guides/connect-gateway.md#run-it-sealed). |

## Self-hosted runtime

| Symptom | Fix |
|---|---|
| Everyone is read-only | The runtime is not activated. See [Self-hosted and air-gapped](../guides/self-hosted.md#activate-it). |
| `no writable secret store for the new runtime key` | Set the key from your vault, or mount a writable `AGENTKUBEAPP_SECRETS_DIR`. |
| `... is inside the agent folder` or `... is inside the data volume` | Mount the secrets folder somewhere else. |
| `license.state` is not `ok` in `/api/health` | Reconnect from **Settings**, or install a new offline licence. |

## Still stuck

Open an issue at [github.com/AgentKube-app/agentkubeapp](https://github.com/AgentKube-app/agentkubeapp/issues). Report
security problems privately: see [Security](../project/security.md).
