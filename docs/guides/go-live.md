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

**Go live** shows the exact snippet, with your workspace's address on hosted plans or your runtime's address when
self-hosted. The widget talks to wherever it was loaded from.

## The hosted chat page

Turn on **Hosted chat page** to get a full-page chat for one agent. **Go live** shows its link. Share it with customers
who have no website. Conversations from it are tagged **Public**.

## Restrict where it runs

Open **Settings** › **Domain restrictions** and list the sites allowed to use the widget. As soon as any allowed origin
or widget key exists, the widget answers only on those sites; other sites get `403`. The console and the hosted chat
page always work.

## Widget options

| Attribute | Default | Meaning |
|---|---|---|
| `data-agent` | required | The agent id: `agents/intake-desk.md` is `intake-desk` |
| `data-inline` | floating | CSS selector of a container to fill |
| `data-accent` | indigo | Any CSS colour |
| `data-position` | `right` | `right` or `left` |
| `data-welcome` | `Hi! How can I help?` | First message; empty for none |
| `data-name`, `data-avatar` | the agent id | Header name and avatar |
| `data-no-brand` | | Hide the "Built with AgentKubeApp" line |

The script also exposes `window.AgentKubeAppWidget` with `open()`, `close()`, `toggle()` and `send(text)`. Every option:
[`public/reference/widget.md`](../public/reference/widget.md).

> **Note**
> The **Widget designer** (themes and parts) is coming soon.

## Related

- [Getting started](../start/getting-started.md)
- [Keys and secrets](keys-and-secrets.md)
