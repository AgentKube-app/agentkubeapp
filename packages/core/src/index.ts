// @agentkubeapp/core: the SDK on AgentKubeApp's token-authenticated API (open-source-cli.md §3). A thin client: all logic
// (turns, steps, routing, the builder, prompts) runs on the API.
export { ApiError, Client, parseFrame, type ClientOptions, type StreamEvent } from './client.js';
export { AgentKubeApp, type AppliedProposals, type BuilderBlock, type FileRef, type PendingApproval, type RunOptions, type TurnResult } from './api.js';
export { browserSignIn, listenForCallback, newState, sameState, signinUrl, deviceLabel, SIGNED_IN_PAGE, SIGNIN_TIMEOUT_MS, TIMEOUT_MESSAGE, type Callback, type TokenGrant } from './auth.js';
export { DEFAULT_BASE, clearToken, configDir, keyFile, loadKey, loadOrCreateKey, readConfig, resolveBase, updateConfig, writeConfig, type CliConfig } from './config.js';
export { CLI_HEADERS, MAX_CLOCK_SKEW_MS, checkCliRequest, newCliKey, privateKeyFromPem, publicKeyFromRaw, rawPublicKey, requestText, signCliRequest, signText, verifyText } from './sign.js';
export { agentTypeOf, agentTypeOfFile } from './agent-type.js';
export { gatewayPairing, gatewaySandbox, gatewayStatus, type GatewayPairImage, type GatewayPairing, type GatewaySandbox, type GatewayStatus, type GatewayTool, type GatewayView } from './api-gateway.js';
export * from './api-chat.js';
export { accessView, createGroup, deleteGroup, inviteMember, orgGroup, orgGroups, orgMembers, removeMember, rolesTable, setMemberRoles, updateGroup, whoAmI, type ApiKeyInfo, type Me, type OrgGroup, type OrgInvite, type OrgMember, type OrgMembers, type RoleAssignment, type RolesTableView, type ViaGroup } from './api-account.js';
export { projectRequirements, updateRequirements, type RequirementsView } from './api-requirements.js';
export { lineDiff, repositoryFile, repositoryFolder, saveRepositoryFile, type DiffLine, type RepoFile, type RepoFileWrite, type RepoFolder, type RepoGroupView, type RepoTreeNode } from './api-files.js';
export { connectProjectRepo, disconnectProjectRepo, projectRepo, projectRepoChoices, type OrgGitHubLine, type ProjectRepoLine, type ProjectRepoMoved, type ProjectRepoStatus, type RepoChoice } from './api-repository.js';
export { approvePendingGrants, cancelScheduledChange, importPolicy, pendingGrants, policyView, rejectPendingGrants, scheduledChanges, syncPolicy, type PendingGrantChange, type PolicyView, type ScheduledOwnerChange } from './api-policy.js';
export { providers, testProvider, type ProviderInfo, type ProvidersInfo, type ProviderTest } from './api-models.js';
export { agentDetail, deleteAgent, agentPackages, removeAgentPackages, type AgentDetail, type AgentTarget, type AgentLastChange, type AgentDeleteView, type AgentDeleted, type AgentToolPackages, type AgentPackagesView } from './api-agents.js';
export { agentSteps, saveAgentSteps, agentKnowledge, attachAgentKnowledge, detachAgentKnowledge, type AgentStepsView, type StepCard, type AgentConfigWrite, type KnowledgeRow, type AgentKnowledgeView } from './api-agent-config.js';
export { conversation, conversations, type ConversationSummary, type ConversationView } from './api-conversations.js';
export { testCases, type TestCaseSummary, type TestRunSummary, type TestsView } from './api-tests.js';
export { knowledgeJob, knowledgeSources, testKnowledge, uploadKnowledge, type IndexJob, type KnowledgeSourceInfo, type Passage } from './api-knowledge.js';
export { agentMemory, memoryProposal, type MemoryView } from './api-memory.js';
export { mcpServers, reconnectMcp, skillList, testTool, toolList, type McpServer, type SkillEntry, type ToolEntry, type ToolTest } from './api-tools.js';

import { AgentKubeApp } from './api.js';
import { loadKey, readConfig, resolveBase } from './config.js';
/** The SDK signed in as the CLI is: the token, key and base from ~/.agentkubeapp/ (or AGENTKUBEAPP_HOME). */
export function fromConfig(o: { base?: string; project?: string; dir?: string } = {}): AgentKubeApp {
  const cfg = o.dir ? readConfig(o.dir) : readConfig();
  return new AgentKubeApp({ base: resolveBase({ flag: o.base, config: cfg }), token: cfg.token, privateKey: o.dir ? loadKey(o.dir) : loadKey(), project: o.project });
}
