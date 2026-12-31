// @agentkubeapp/core: the SDK on AgentKubeApp's token-authenticated API (open-source-cli.md §3). A thin client: all logic
// (turns, steps, routing, the builder, prompts) runs on the API.
export { ApiError, Client, parseFrame, SESSION_COOKIE, type ClientOptions, type StreamEvent, type SessionStore } from './client.js';
// The Node entry signs with the CLI's key (node:crypto); the shared client (client.ts) has no Node imports of its own.
import type { KeyObject } from 'node:crypto';
import { setRequestSigner } from './client.js';
import { signCliRequest as signWithKey } from './sign.js';
setRequestSigner((o) => signWithKey({ ...o, privateKey: o.privateKey as KeyObject }));
export type { ApprovalRequestInfo } from './api-approval.js';
export { AgentKubeApp, type AppliedProposals, type SavedIn, type BuilderBlock, type BuilderSessionCreated, type BuilderSessionInfo, type FileRef, type PendingApproval, type RunOptions, type TurnResult } from './api.js';
export { browserSignIn, listenForCallback, newState, sameState, signinUrl, deviceLabel, callbackListenOf, callbackPortInUse, CALLBACK_PORT_ENV, CALLBACK_HOST_ENV, SIGNED_IN_PAGE, SIGNIN_TIMEOUT_MS, TIMEOUT_MESSAGE, type Callback, type CallbackListen, type TokenGrant } from './auth.js';
export { DEFAULT_BASE, builderSessionKey, clearToken, configDir, configSessionStore, keyFile, loadKey, loadOrCreateKey, readConfig, resolveBase, updateConfig, writeConfig, type CliConfig } from './config.js';
export { CLI_HEADERS, MAX_CLOCK_SKEW_MS, checkCliRequest, newCliKey, privateKeyFromPem, publicKeyFromRaw, rawPublicKey, requestText, signCliRequest, signText, verifyText } from './sign.js';
export { agentTypeOf, agentTypeOfFile } from './agent-type.js';
export {
  addGateway, gatewayPairing, gatewaySandbox, gatewayStatus,
  gatewayDockerCommands, gatewayDockerText, dockerLine, GATEWAY_MANAGE_ACTIONS, gatewayPortOf, GATEWAY_PORT_RANGE, appPreviewLocalUrl, type GatewayManageAction, type GatewayDockerParams, gatewaySecrets, gatewayDisconnect, gatewayPlacement, placeOf, type GatewayPlacement, type ToolPlace,
  gatewayPackages, gatewayPackageRemove, gatewayDependencies, gatewaySbom,
  DEPS_MODE_LABEL, DEPS_SETTING_LABEL, INSTALLED_COLUMNS, INSTALLED_EMPTY, INSTALLED_NEEDS_GATEWAY, INSTALLED_REMOVE_NOTE, INSTALLED_TITLE, installedRowText, isDepsMode, installedAlertText, installedAlertTextFor, gatewayNameText,
  heldRowText, heldWhat, type HeldAdvisory,
  gatewayTags, saveGatewayTags, GATEWAYS_FILE, ENVIRONMENT_TAG, PROJECT_TAG, GATEWAY_TAGS_WORDS, parseGatewaysFile, serializeGatewaysFile, changeGatewayTags, parseTagArgs, tagsLine, gatewayDisplayName,
  environmentGateway, taggedEnvironments, APPROVAL_TAG, needsApproval,
  type GatewaysFile, type GatewayTagEntry,
  type GatewayInstalled, type GatewayInstalledRow, type GatewayInstalledPackage,
  type GatewayPairImage, type GatewayPairing, type GatewaySandbox, type GatewayStatus, type GatewayTool, type GatewayView,
  type GatewayInstall, type GatewayInstallOption, type GatewayAllowed, type GatewayPairParams, type GatewaySecrets, type GatewaySecretKey,
} from './api-gateway.js';
export * from './api-chat.js';
// App preview: the words, the gateway start command's port and how a conversation's results carry the app's local link
export { APP_PREVIEW_PORT, APP_PREVIEW_WORDS, appPreviewRunArgs, conversationAppPreview, latestAppPreview, type AppPreview } from '@agentkubeapp/spec';
// Download all (.zip): made on the spot from the conversation's files, folders kept; never saved
export { DOWNLOAD_ALL_ZIP, conversationZipName } from '@agentkubeapp/spec';
// W2 (agents, chat, files): the words the CLI shows as the console does
export { DELETED_CONVERSATION, CONVERSATION_DATE_WORDS } from '@agentkubeapp/spec';
// An AI app's conversation (kind 'app', no agent): "From: <app>" where the agent would be, as the console shows it
export { conversationAppOf, fromAppText } from '@agentkubeapp/spec';
// the service state words and the needs-attention rule, the same the console's Services panel uses
export { SERVICE_STATE_LABEL, servicesNeedingAttention } from '@agentkubeapp/spec';
// the gateway's names (image, container, volume, words), one source for the CLI and the console
export { CLI_FORM, PRODUCT_TAGLINE } from '@agentkubeapp/spec'; // how an aka command is written, for every hint (one place)
export { GATEWAY_IMAGE, GATEWAY_CONTAINER, GATEWAY_VOLUME, GATEWAY_LABEL, GATEWAY_PLACE, GATEWAY_OFFLINE } from '@agentkubeapp/spec';
export {
  accessKeysView, createAccessKey, revokeAccessKey, addAccessOrigin, removeAccessOrigin, setEnforceOrigins,
  KEY_SCOPES, KEY_SCOPES_TEXT, KEY_SCOPE_LABELS, isKeyScope, ALL_SCOPES, ALL_SCOPES_WARNING, expandKeyScopes, FULL_KEY_DAYS_DEFAULT, FULL_KEY_DAYS_MAX,
  fullKeyDays, FULL_KEY_WARNING, fullKeyWarning, fullKeyExpiry, DEFAULT_KEY_LABEL, keyAgents, NO_ORG_FOR_KEY, KEY_CREATED, NEW_KEY_TITLE, NEW_KEY_NOTE, revokeKeyQuestion, revokedKeyText,
  normalizeOrigin, isEmptyOrigin, addedOriginText, removedOriginText, ORIGIN_USED_BY, NO_ORIGINS_YET, ENFORCE_OFF_WARNING, ENFORCE_OFF_EXPOSES, enforceStatusText,
  type AccessKeysView, type KeysAllowed,
  // G4: embedding the builder on other sites
  setEmbedBuilder, embedStatusText, EMBED_ON_EXPOSES, EMBED_NO_ORIGINS, embedBuilderSnippet, BUILDER_KEY_NOTE,
  // G4 (H2): the public key, its rotation, token audiences, trusted apps (SSO pass-through)
  rotateEmbedKey, builderEmbedSnippet, BUILDER_PK_NOTE, BUILDER_PK_PLACEHOLDER, EMBED_ON_EXPOSES_PK, EMBED_ROTATE_QUESTION, EMBED_ROTATED, EMBED_ROTATE_OWNER_ONLY, EMBED_NO_KEY, isEmbedKey,
  // N7: the allowed origins and embedding the builder are an Owner's
  EMBED_SETTINGS_OWNER_ONLY,
  TOKEN_AUDIENCES, TOKEN_AUDIENCE_ERROR, BUILDER_TOKEN_MINUTES, type TokenAudience,
  trustedApps, addTrustedApp, removeTrustedApp, type TrustedApp, type TrustedAppsView,
  TRUSTED_APP_PATTERN, TRUSTED_APP_ERROR, TRUSTED_APPS_OWNER_ONLY, trustedAppAddedText, trustedAppRemovedText, trustedAppAlreadyText, trustedAppNotListedText, NO_TRUSTED_APPS,
  // N1: a key's "may sign people in to the builder" switch
  setKeyBuilderSignin, KEY_BUILDER_SIGNIN_OFF, KEY_BUILDER_SIGNIN_PRIVILEGED, KEY_BUILDER_SIGNIN_OWNER_ONLY, KEY_BUILDER_SIGNIN_SCOPE, keyBuilderSigninText,
  // G1: widget tokens
  createWidgetToken, WIDGET_TOKEN_MINUTES_DEFAULT, WIDGET_TOKEN_MINUTES_MIN, WIDGET_TOKEN_MINUTES_MAX, widgetTokenMinutes, widgetTokenEmail, WIDGET_TOKEN_TTL_ERROR, WIDGET_TOKEN_EMAIL_ERROR,
  WIDGET_TOKEN_OWN_EMAIL_ONLY, type WidgetToken, type WidgetTokenRequest,
} from './api-account.js';
export { INVITE_LIST_HELP, INVITE_LIST_MAX, parseInviteList, type InviteRow, type InviteListProblem } from '@agentkubeapp/spec';
export { accessView, createGroup, deleteGroup, inviteMember, inviteMembers, orgGroup, orgGroups, orgMembers, removeMember, rolesTable, setMemberRoles, updateGroup, whoAmI, type ApiKeyInfo, type Me, type OrgGroup, type OrgInvite, type OrgMember, type OrgMembers, type RoleAssignment, type RolesTableView, type ViaGroup } from './api-account.js';
export { projectRequirements, updateRequirements, type RequirementsView } from './api-requirements.js';
export { createRepositoryFile, lineDiff, repositoryFile, repositoryFolder, saveRepositoryFile, viewRepositoryFile, type DiffLine, type RepoFile, type RepoFileWrite, type RepoFolder, type RepoGroupView, type RepoTreeNode } from './api-files.js';
export { connectProjectRepo, disconnectProjectRepo, projectRepo, projectRepoChoices, type GitHubOtherLink, type LastCommit, type OrgGitHubLine, type OrgRepoChanged, type OrgRepoQuestion, type ProjectGitHubList, type ProjectRepoLine, type ProjectRepoMoved, type ProjectRepoStatus, type RepoChoice } from './api-repository.js';
export { approvePendingGrants, cancelScheduledChange, importPolicy, pendingGrants, policyView, rejectPendingGrants, scheduledChanges, syncPolicy, type PendingGrantChange, type PolicyView, type ScheduledOwnerChange } from './api-policy.js';
export {
  providers, testProvider, providersView, testProviderOf, liveModels, providerRegistry, providerSchemas, setProviderRoles, removeProvider,
  MODEL_ROLES, MODEL_ROLE_LABELS, CARD_STATE_WORDS, removeProviderQuestion, providerRemovalRefusal, effectiveBuilder, roleChoices, isModelRef, cardState, keyRejected, vendorLabel, settingsProblems, modelChips, keyEnv, roleClearRefusal,
  type ProviderInfo, type ProvidersInfo, type ProviderTest, type ProvidersView, type ModelsAllowed, type RegistryEntryInfo, type ProviderWrite, type ModelRole, type CardState,
  type ProviderSettingsSchema, type ProviderSettingField,
} from './api-models.js';
export { agentDetail, deleteAgent, agentPackages, removeAgentPackages, type AgentAccess, AGENT_ACCESS_DEFAULT, AGENT_ACCESS_LABELS, agentAccessOf, AGENT_ACCESS_VALUES, AGENT_ACCESS_MEANING, type AgentAccessRule, agentAccessRuleOf, agentAccessText, type AgentDetail, type AgentTarget, type AgentLastChange, type AgentDeleteView, type AgentDeleted, type AgentToolPackages, type AgentPackagesView } from './api-agents.js';
// what an agent's steps use that does not exist (`aka agent <name> check`, the MCP tool check_agent)
export { checkAgent, type AgentCheck } from './api-agent-check.js';
export { agentSteps, saveAgentSteps, agentKnowledge, attachAgentKnowledge, detachAgentKnowledge, type AgentStepsView, type StepCard, type AgentConfigWrite, type KnowledgeRow, type AgentKnowledgeView } from './api-agent-config.js';
// A2A: an agent's Agent Card, A2A on/off in its file (`aka agent <name> a2a on|off|card`), and calling a remote A2A agent through its tool
export { a2aCard, agentA2a, setAgentA2a, callA2aTool, type A2AToolAnswer } from './api-a2a.js';
export { conversation, conversations, conversationRows, deleteConversation, type ConversationSummary, type ConversationView, type ConversationRow, type ConversationPerson, type ConversationDerived, type ConversationFilters, type ConversationRowsView } from './api-conversations.js';
export type { PartSource, SentUpload, UploadStart } from './http/index.js';
export { askConversationUpload, sendConversationFile, conversationFileList, conversationZip, deleteUnsavedFiles, saveConversationFile, viewConversationFile, type ConversationFileEntry, type DeleteUnsavedView, type ViewAnswer } from './api-conversation-files.js';
export { handoffTeams, saveHandoffTeam, removeHandoffTeam, type HandoffTeam, type HandoffTeamInput, type HandoffTeamsView, type HandoffTeamWrite, type TeamsDiagnostic } from './api-teams.js';
export { teamMembers, setTeamMembers, changeTeamMembers, syncTeams, type TeamMembers, type TeamMembersWrite, type TeamSyncAnswer } from './api-teams.js';
export { ssoSettings, setSso, removeSso, testSso, ssoGroups, addSsoGroup, removeSsoGroup, searchSsoGroups, type SsoGroupSearch, type SsoView, type SsoInput, type SsoTest, type SsoGroups } from './api-account.js';
export { teamNotify, setTeamNotify, removeTeamNotify, channelState, connectChannel, disconnectChannel, type TeamNotifyView, type ChannelState } from './api-teams.js';
export { COPY_KINDS, listCopies, copyIntoProject, copyChanges, takeOrgUpdate, keepMyCopy, type CopyKind, type CopyInfo, type CopyChanges, type CopyFileInfo, type CopyResolutions } from './api-copies.js';
export {
  testCases, testCase, testRun, testRunEstimate, startTestRun, testJob, failedChecks, newestRun, testPasses, testVerdict, verdictText, TESTS_NOT_ON,
  type TestCaseSummary, type TestRunSummary, type TestsView, type TestCaseView, type TestRunView, type TestVerdict, type TestRunEstimateInfo, type TestJobInfo,
} from './api-tests.js';
export {
  monitorSummary, monitorOrganization, healthView, servicesReport, MONITOR_COSTS_NOTE, MONITOR_TITLE, MONITOR_ORG_TITLE, MONITOR_WINDOWS, MONITOR_WINDOW_ERROR, DEFAULT_MONITOR_WINDOW, parseMonitorWindow, monitorWindowLabel, monitorCostsNote, monitorTitle, type MonitorWindow, COST_ESTIMATE_NOTE, BUILDER_ROW_KEY, popoverCostLines, costText, hitText, savedText, NO_PRICE, allUnpriced, SAVED_LABEL,
  type MonitorSummaryInfo, type MonitorModelRowInfo, type MonitorOrgInfo, type HealthViewInfo, type ServiceInfo,
  monitorStats, environmentStats, type AgentStatsInfo, type EnvironmentStatsInfo,
} from './api-monitor.js';
export { featureFlags, featureRows, type FeaturesInfo } from './api-features.js';
export { money } from '@agentkubeapp/spec';
// Building in your chat: the AI app's own model builds; the guide and the next list (createBuilderSession({ caller: 'ai-app' }))
export { AI_APP_CALLER, buildGuide, buildNext, nextText, type BuildFile, type BuildGuideType, type BuilderCaller, type NextItem } from '@agentkubeapp/spec'; // Monitor's dollars to the cent, one place
export {
  knowledgeJob, knowledgeSources, testKnowledge, uploadKnowledge, addKnowledgeSource, updateKnowledgeSource, removeKnowledgeSource, indexKnowledgeSource, indexAllKnowledge, knowledgeCheck,
  type IndexJob, type KnowledgeSourceInfo, type Passage, type KnowledgeList, type KnowledgeCheckRow,
} from './api-knowledge.js';
export {
  startAgentChat, agentChatSetup, agentChatWaitingText, agentChatLinked, continueChatHere, continueChatText, saveChatTurn, runAgentChatTool, searchAgentChatKnowledge,
  type AgentChatSetup, type AgentChatStart, type AgentChatOpen, type AgentChatOpenLead, type AgentChatNotStarted, type AgentChatTool, type AgentChatToolRun, type AgentChatWaiting, type AgentChatHit,
  type AgentChatTeamRun, type AgentChatTeamReview, type AgentChatLinked, type AgentReviewDecision, type AgentChatTurnSaved, type AgentChatTurnOptions,
  type AgentChatSaveOptions, type AgentChatHistory, type AgentChatHistoryEntry, type AgentChatView,
} from './api-agent-chats.js';
// a team's work: each worker's state and last activity, the hand-overs, and their words, the same the console shows
export { teamAge, teamStateText, teamActivityText, teamSummaryText, type TeamActivity, type TeamHandover, type TeamHandoverKind, type TeamWaiting, type TeamWorkerReport, type TeamWorkerState } from '@agentkubeapp/spec';
export { agentMemory, memoryProposal, memoryOverview, decideMemoryProposals, type MemoryView, type MemoryOverview, type MemoryDecideAll } from './api-memory.js';
export { agentSchedules, pauseAgentSchedule, type ScheduleAllowed, type ScheduleInfo, type ScheduleRunInfo, type SchedulesView, type SchedulePaused } from './api-schedules.js';
export {
  INBOX_FILTERS, INBOX_FILTER_QUERY, isInboxFilter, inboxPickerOf, inboxTookOverText, inboxHandlingText, INBOX_APPROVAL_WAIT, inboxApprovalWaitText, INBOX_APPROVAL_QUEUED, heldPackagesText, heldAdvisoriesText, heldNeedsText, heldApprovedText, type HeldPackage, type RequestApprover, inboxList, inboxItem, readInboxItem, pickInboxItem, replyInboxItem, handBackInboxItem, closeInboxItem, decideInboxItem,
  APP_ACTION_OUTPUT_MAX, parkAppAction, appActionsList, appActionInfo, postAppActionResult, type AppActionInfo,
  type InboxFilter, type InboxItemInfo, type InboxCountsInfo, type InboxListInfo, type InboxThreadInfo, type InboxFileInfo, type InboxItemDetail,
} from './api-inbox.js';
export {
  environmentsView, defineEnvironment, orgEnvironmentNames, definedEnvironments, orgRuntimes, deleteEnvironment, deployTargets, deployLatest, deployComponents, renderDeploy, goLiveView,
  readGoLiveText, saveGoLiveText, goLivePath, readGoLiveSettings, goLivePublished, publishGoLive, unpublishGoLive, goLiveCommitMessage, goLiveCliLines, goLiveEnvProblem, GOLIVE_FILE_WORDS, GOLIVE_COMING_SOON, widgetSnippet, hostedPage, snippetAccess, type GoLiveSettings,
  GOLIVE_OFF_ANSWER, goLiveOffText, goLiveSwitchesFor, isProdEnvironment, DEPLOY_OFF_TEXT, type GoLiveSwitchesInfo,
  imageFor, targetCards, deployActionLabel, environmentsErrorText, NO_ENVIRONMENTS_YET, NO_ENVIRONMENTS_YET_CLI, DEPLOY_FILES_NOTE, DEPLOY_HOW_NOTE, deployCommandLead, AWS_PLACEHOLDER_NOTE, slugEnv,
  goLiveFile, WIDGET_CARD_NOTE, HOSTED_PAGE_NOTE, HOSTED_PAGE_ALWAYS_ON, ALLOWED_ORIGINS_NOTE, NO_SNIPPET_ENVIRONMENTS, noSchedulesText, scheduleLine, defaultSnippetEnvironment, hostOf,
  CHANNEL_VENDORS, channelVendor, unknownChannelText,
  type EnvironmentsViewInfo, type EnvAllowed, type EnvAllowedReason, type DeployRenderedInfo, type GoLiveViewInfo, type DeployTargetInfo, type EnvRow, type TargetCard, type GoLiveAgentView,
  type DefinedEnvironments, type EnvironmentDefinition, type RuntimeInfo,
} from './api-deploy.js';
export {
  galleryTemplates, gallerySnapshot, galleryCreate, gallerySubmit, galleryReplaces, galleryUnpublish, galleryHide, galleryShow, galleryPackage, galleryImport, type GalleryImportView,
  GALLERY_HIDE, GALLERY_SHOW, GALLERY_HIDDEN_MARK, galleryHideQuestion, galleryShowQuestion, galleryHiddenText, galleryShownText, GALLERY_HIDE_REFUSED, GALLERY_HIDE_OWN,
  galleryReadmeOf, galleryHandoffsOf, galleryReadmePath, GALLERY_README_LABEL, GALLERY_README_MAX, GALLERY_README_REQUIRED, galleryReadmeTooLong, galleryReadmeSource, GALLERY_TEAMS_NEVER_SENT, galleryHandoffsText, GALLERY_HANDOFFS_STANDARD, GALLERY_BEFORE_USE, galleryHandoffCount,
  galleryReplacesText, GALLERY_UNPUBLISH, galleryUnpublishQuestion, galleryUnpublishedText, GALLERY_UNPUBLISH_REFUSED, GALLERY_UNPUBLISH_GLOBAL, galleryMayUnpublish, type GalleryReplaces,
  isGalleryVerification, GALLERY_VERIFIED_BADGE, GALLERY_UNVERIFIED_BADGE, GALLERY_UNVERIFIED_WARNING, GALLERY_UNVERIFIED_ACCEPT, GALLERY_UNVERIFIED_NOT_ACCEPTED, type GalleryBadge, type GalleryVerifiedBy, GALLERY_BADGES, isGalleryBadge, GALLERY_BADGE_AGENTKUBEAPP, galleryOrgBadge, galleryBadgeText, galleryBadgeMark, galleryBadgeOf, GALLERY_PUBLISHED_BY, galleryBadgeOfTemplate, galleryIsUnverified, type GalleryVerification,
  GALLERY_SCOPE_LABELS, isGalleryScope, GALLERY_CATEGORIES, GALLERY_CATEGORY_LABELS, isGalleryCategory, type GalleryCategory, GALLERY_NO_CATALOG, GALLERY_NO_TEMPLATES, GALLERY_NO_TOOL_TEMPLATES, GALLERY_CHECK_OK, galleryCheckFailText, galleryCheckLine, galleryPublisherText,
  GALLERY_NAME_STATE_TEXT, GALLERY_CREATE_NOTE, galleryCreateTitle, galleryUseTitle, galleryBindsText, GALLERY_NOT_HERE, GALLERY_SECRET_NOT_CHECKED, GALLERY_TEAMS_NOTE,
  galleryScopeNote, galleryPublishButton, galleryPublishedText, galleryPublishQuestion, GALLERY_NEVER_SENT, GALLERY_NEEDS_HOSTED, galleryTitleOf, galleryScanMessage, galleryDescriptionOf, GALLERY_DESCRIPTION_MAX,
  type GalleryScope, type GalleryCheckLike, type GalleryNameState, type GalleryFile, type GalleryTemplate, type GalleryTemplateBody, type GallerySnapshot, type GalleryCreateView, type GalleryNameStates, type GallerySubmission,
} from './api-gallery.js';
export { cloudAccounts, type CloudAccountInfo } from './api-cloud-accounts.js';
export { agentTypesList, agentTypeView, engineSettingsView, engineRuntimeView, setEngineRuntime, orchestrationCostLine, type AgentTypeRowInfo, type AgentTypeInfo, type AgentTypesInfo, type EngineSettingsInfo, type EngineRuntimeInfo } from './api-engine.js';
export {
  webhooks, addWebhook, updateWebhook, removeWebhook, rotateWebhookSecret, testWebhook, webhookDeliveries, webhookDelivery, redeliverWebhook,
  verifyWebhook, signWebhook, WEBHOOK_EVENTS, WEBHOOK_EVENT_TEXT, WEBHOOK_HEADERS, WEBHOOK_PING, WEBHOOK_TOLERANCE_S,
  type WebhooksView, type WebhookEndpointInfo, type WebhookEndpointInput, type WebhookSecretAnswer, type WebhookDeliveryInfo, type WebhookAttemptInfo,
  type VerifyWebhookInput, type VerifyWebhookResult, type WebhookEvent, type WebhookEventType,
} from './api-webhooks.js';
export { mcpServers, reconnectMcp, skillList, testTool, toolList, toolsView, saveTool, skillsView, mcpView, addMcpServer, mcpSignIn, mcpSignOut, type McpServer, type SkillEntry, type ToolEntry, type ToolTest, type ToolsAllowed, type ToolForm, type McpServerInput } from './api-tools.js';

import { AgentKubeApp } from './api.js';
import { configSessionStore, loadKey, readConfig, resolveBase } from './config.js';
/** The SDK signed in as the CLI is: the token, key and base from ~/.agentkubeapp/ (or AGENTKUBEAPP_HOME). */
export function fromConfig(o: { base?: string; project?: string; dir?: string } = {}): AgentKubeApp {
  const cfg = o.dir ? readConfig(o.dir) : readConfig();
  return new AgentKubeApp({ base: resolveBase({ flag: o.base, config: cfg }), token: cfg.token, privateKey: o.dir ? loadKey(o.dir) : loadKey(), project: o.project, session: o.dir ? configSessionStore(o.dir) : configSessionStore(), org: cfg.org });
}
export { setupSteps, providersWithSteps, ssoRedirectUri, copySegments, SSO_SETUP_STEPS, SSO_PROVIDER_NAMES, type SetupStep, type CopySegment, type SsoProviderId } from '@agentkubeapp/spec';
// TP10: a team's directory group (`membersFrom`), checked by the same rule as the team route
export { parseDirectoryRef, membersFromProblem, MEMBERS_FROM_OFF, type DirectoryRef } from '@agentkubeapp/spec';
// The words file: every message, read with words(key, 'sdk' | 'cli', vars?), so the CLI and the SDK say what
// the console says from one place.
export { words, wordPlaceholders, WORDS, WORD_SECTIONS, type WordEntry, type WordKey, type WordSurface, type WordVars } from '@agentkubeapp/spec';
// A message as a server's answer carries it (key and values), shown in the surface's own wording
export { wordOf, wordRef, isWordKey, type WordRef } from '@agentkubeapp/spec';
export { skillImportFoundWord } from '@agentkubeapp/spec'; // "1 skill", "6 skills" for a filtered browse (the server's rule)
// Step 3B: conversation reset, Inbox item files, add a skill (archiveBuilderSession is api-chat.ts's, exported above)
export { resetConversation } from './api-conversations.js';
export { inboxFiles } from './api-inbox.js';
export { addSkill } from './api-tools.js';
// ---- block: s3c ----
// Step 3C: owner recovery, organization settings, file keep days, project edit, the sandbox settings, cloud accounts add and
// remove, Gallery submissions review.
export { recoverOwner, endRecovery, recoveryContacts, setRecoveryContacts } from './api-policy.js';
export { saveOrg, setFilesKeepDays, setAccessCheckEvery } from './api-account.js';
export { ACCESS_CHECK_MINUTES, ACCESS_CHECK_DEFAULT, isAccessCheckMinutes, type AccessCheckMinutes } from '@agentkubeapp/spec';
// MCP sign-in: Settings › Models and providers › Connected apps and the "AI apps allowed" switch (`aka org apps`, the SDK)
export { OAUTH_SCOPES, isOAuthScope } from '@agentkubeapp/spec';
export { aiAppsAllowed, connectedApps, revokeConnectedApp, setAiAppsAllowed, type AiAppsChanged, type AiAppsView, type ConnectedApp, type ConnectedAppRevoked, type ConnectedAppsView, type OAuthScope } from './api-account.js';
export { updateProject, type ProjectPatch } from './api-projects.js';
export { setGatewaySandbox, type GatewaySandboxConfig } from './api-gateway.js';
// saving a key's value to the gateway, locked on this machine
export { setGatewaySecret } from './api-gateway.js';
export { secretNameProblem, secretValueProblem } from '@agentkubeapp/spec';
export { mcpSignInNeed, MCP_KEY_HEADER, type McpKeyView, type McpSignInNeed, type McpSignInState, type McpSignInView } from '@agentkubeapp/spec'; // signing in to an MCP server's company
export { secretGatewayName, secretGatewayOf, secretSentTo, type SecretAddress, type SecretAddressConfirmed, type SecretGateway, type SecretSaved } from './http/secrets.js';
// TP11: addGateway({ target: 'aci' | 'cloudrun' }) and the text aka gateway add prints for it
export { cloudTargetText, installTargetOf, INSTALL_TARGETS, type InstallTarget, type CloudTarget, type PairingTargetAnswer, type PairingTargetBody, type GeneratedFile } from './api-gateway.js';
export { addCloudAccount, removeCloudAccount, type CloudAccountInput } from './api-cloud-accounts.js';
export { gallerySubmissions, gallerySubmission, decideGallerySubmission, type GallerySubmissionView, type GalleryFileDiff } from './api-gallery.js';
// ---- end: s3c ----
// ---- block: TP15 ----
// Linked groups (an organization group linked to an allowed Entra group) and project roles.
export { linkGroup, syncGroups, projectRoles, setProjectRole, removeProjectRole, type LinkedGroupSync, type ProjectRoleRow } from './api-account.js';
// ---- end: TP15 ----
// ---- block: top-priority ----
// TP14–TP18, R6, R7, R10: ALM providers, gateway deploys and changes, the audit log, the Protected
// switch, one function per route of spec RELEASE_ROUTES (core/test/release-parity.test.ts checks every one).
export { connectProjectRepository } from './api-repository.js';
export { almProviders, almConnectUrl, almConnect, disconnectAlm, almIdentity, linkAlmIdentity, unlinkAlmIdentity, type AlmIdentity, type AlmIdentityLinkAnswer, type AlmIdentityUnlinkAnswer, type AlmConnectAnswer, type AlmDisconnectAnswer, type AlmPermissions, type AlmProviderInfo, type AlmProvidersAnswer, type AlmWords } from './api-alm.js';
export {
  deployGateway, gatewayDeploys, gatewayDeploy, deployFinished, updateGateway, rollbackGateway, DeployRefusedError, deployRefusalOf, DEPLOY_REFUSALS, GATEWAY_DEPLOY_STATUSES,
  type DeployGatewayOptions, type StartedDeploy, type GatewayChangeOptions, type DeployRefusal, type GatewayChangeAnswer, type GatewayDeploy, type GatewayDeployStatus, type StartDeployBody,
  type DeployCan, type GatewayRowDeployFields, type GatewayDeployMethod, type UpdatedOutside,
} from './api-deploys.js';
export { audit, auditExport, auditCommitOf, auditFromOf, AUDIT_ACTIONS, AUDIT_EXPORT_FORMATS, type AuditAction, type AuditAnswer, type AuditExportFormat, type AuditQuery, type AuditRecord, type AuditSurface } from './api-audit.js';
export { protectEnvironment, unprotectEnvironment, isProtectedEnvironment, protectedFileHint, type EnvironmentProtectedAnswer, type ProtectableEnvironment } from './api-environments.js';
// ---- end: top-priority ----
