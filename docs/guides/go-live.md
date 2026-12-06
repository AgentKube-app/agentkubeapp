# Go live

About 3 minutes to put an agent on your website or share it as a page.

**On this page**

- [The widget](#the-widget)
- [The hosted chat page](#the-hosted-chat-page)
- [Restrict where it runs](#restrict-where-it-runs)
- [Widget options](#widget-options)
- [Related](#related)

![Go live](../assets/screenshots/go-live.png)

## The widget

1. Open **Go live** in your project.
2. Pick the environment and the agent under **Widget snippet per environment**.
3. Copy the snippet and paste it into your site, before `</body>`:

   ```html
   <script src="https://<your-address>/w.js" data-agent="intake-desk"></script>
   ```

A launcher bubble appears in the corner. To fill a box on the page instead, add `data-inline` with a CSS selector:

```html
<div id="agentkube-chat" style="height:520px"></div>
<script src="https://<your-address>/w.js" data-agent="intake-desk" data-inline="#agentkube-chat"></script>
```

**Go live** shows the exact snippet, with your workspace's address on hosted plans or the environment's address when
self-hosted. When a widget key exists, the snippet also carries `data-org` and `data-key`. The widget talks to wherever
it was loaded from. With the CLI, `aka golive` or `aka agent <name> golive` prints the same snippets and links.

## The hosted chat page

**Hosted chat page** is a full-page chat for one agent, at `https://<your-address>/chat/<agent>`. It is on by default;
the console has no switch for it. **Go live** shows its link. Share it with customers who have no website. Conversations from it are tagged **Public**.
A project can turn the widget or the page off for one environment with `widget` or `hosted_page` in its
`golive/<env>.yaml`; visitors then get "This chat is turned off."

## Restrict where it runs

Open **Settings** › **Domain restrictions** and list the sites allowed to use the widget. As soon as any allowed origin
or API key exists, the widget needs a key with the `widget` scope in its snippet (`data-key`) and answers only on the
listed sites; other sites get `403`. Domain restrictions never block the console or the hosted chat page.

## Widget options

| Attribute | Default | Meaning |
|---|---|---|
| `data-agent` | required | The agent id: `agents/intake-desk.md` is `intake-desk` |
| `data-inline` | floating | CSS selector of a container to fill |
| `data-accent` | indigo (`#3b5bdb`) | Any CSS colour |
| `data-position` | `right` | `right` or `left` |
| `data-welcome` | `Hi! How can I help?` | First message; empty for none |
| `data-name` | the agent id | Header name |
| `data-avatar` | the name's initials | Header avatar (up to 2 letters) |
| `data-no-brand` | | Hide the "Built with AgentKubeApp" line |
| `data-org`, `data-key` | | Your organization id and a `widget`-scope API key; **Go live** fills them in |
| `data-runtime` | where `w.js` came from | The address the widget talks to |

The script also exposes `window.AgentKubeAppWidget` with `open()`, `close()`, `toggle()` and `send(text)`. Every option:
[`public/reference/widget.md`](../public/reference/widget.md).

> **Note**
> The **Widget designer** (themes and parts) is coming soon.

## Related

- [Getting started](../start/getting-started.md)
- [Keys and secrets](keys-and-secrets.md)
