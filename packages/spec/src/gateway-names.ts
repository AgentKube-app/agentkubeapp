// what customers call the container that runs their tools and MCP servers: one name, "gateway", everywhere they see
// it (console, CLI, docs, messages, the image and the container). Internal names (the connector package, wire operations,
// API ids such as the service id `connector`) are unchanged: they are not shown to people.

/** The image (tags: latest/standard, dev, slim). */
export const GATEWAY_IMAGE = 'agentkubeapp/gateway';
/** The container name and the /data volume the docs and the console's Pair a gateway command use. */
export const GATEWAY_CONTAINER = 'agentkubeapp-gateway';
export const GATEWAY_VOLUME = 'agentkubeapp-gateway';
/** How the gateway is named in the services list and the tools' "runs on" choice. */
export const GATEWAY_LABEL = 'Gateway';
/** Where it runs, in the services list. */
export const GATEWAY_PLACE = 'Your gateway';
/** What an agent is told when a call can't reach it; `container`: the gateway's own, when it is known. */
export const gatewayOfflineText = (container: string = GATEWAY_CONTAINER) => `Your gateway is offline. Start the AgentKubeApp gateway again (docker start ${container}), or run this tool on AgentKubeApp.`;
export const GATEWAY_OFFLINE = gatewayOfflineText();
