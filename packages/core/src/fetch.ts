// @agentkubeapp/core/fetch: the edge-safe entry (Cloudflare Workers, Deno, Bun, edge functions). The same client interface
// as the Node entry (index.ts): the same Client, AgentKubeApp and functions, re-exported from the same modules, for an API
// key. Only the global fetch, TextDecoder and web streams are used; no module reachable from here may import a Node.js
// module (test/fetch-entry.test.ts bundles it for a Workers target and fails on any `node:` import).
// To add a call to this entry: write it once in a Node-free module (as the api-*.ts modules are) and re-export it here.
export { ApiError, Client, parseFrame, SESSION_COOKIE, type ClientOptions, type StreamEvent, type SessionStore, type SigningKey } from './client.js';
export type { ApprovalRequestInfo } from './api-approval.js';
export { AgentKubeApp, type FileRef, type PendingApproval, type RunOptions, type TurnResult } from './api.js';
// conversations: start, read (transcript), list, follow; their files
export { createConversation, getConversation, getFile, getBytes, conversationEvents, EVENTS_RETRY_MS, sendWithFiles, type SessionView, type SessionSettings, type Upload } from './api-chat.js';
export { conversation, conversations, type ConversationSummary, type ConversationView, type ConversationDerived, type ConversationRow, type ConversationPerson } from './api-conversations.js';
export type { AgentChatLinked } from './api-agent-chats.js';
export type { TeamActivity, TeamHandover, TeamHandoverKind, TeamWaiting, TeamWorkerReport, TeamWorkerState } from '@agentkubeapp/spec';
export { conversationFileList, conversationZip, type ConversationFileEntry, type DeleteUnsavedView } from './api-conversation-files.js';
// the Inbox (`as`: the deciding person's email); deciding is AgentKubeApp.decide
export { inboxList, inboxItem, INBOX_FILTERS, isInboxFilter, type InboxFilter, type InboxItemInfo, type InboxItemDetail, type InboxListInfo, type InboxCountsInfo, type InboxThreadInfo, type InboxFileInfo } from './api-inbox.js';
// agents: AgentKubeApp.agents lists them; one agent's parsed file
export { agentDetail, type AgentDetail } from './api-agents.js';
