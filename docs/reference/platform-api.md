# Platform API reference

<!-- Generated from packages/api/openapi.yaml. Do not edit by hand: change the contract, then run
     AKA_WRITE_REFERENCE=1 npx vitest run test/reference.test.ts in packages/api. A test fails when this file is out
     of date. -->

AgentKubeApp Platform API, version 1.0.0. The /v1 platform calls runtimes, surfaces and the hosted frontend make: sign-in, organizations, environments, licences, check-in and heartbeats. Most calls carry a token: a person's session, or a runtime's licence (see each operation's security).

- Base URL: `https://api.agentkube.app`.
- The contract: [`packages/api/openapi.yaml`](../../packages/api/openapi.yaml) (OpenAPI 3.1.0, package
  `@agentkubeapp/api`). Load it into any OpenAPI tool to generate a client.
- The console, the `aka` CLI and the SDK use AgentKubeApp's own `/api/*` routes instead: see [API overview](api.md)
  and [SDK](sdk.md).

70 operations.

**On this page**

- [Authentication](#authentication)
- [Sign-in and accounts](#sign-in-and-accounts)
- [Organizations](#organizations)
- [Members and roles](#members-and-roles)
- [Groups and claim mappings](#groups-and-claim-mappings)
- [Environments and deploy](#environments-and-deploy)
- [Runtimes and licences](#runtimes-and-licences)
- [Roles policy and recovery](#roles-policy-and-recovery)
- [Gallery](#gallery)
- [Related](#related)

## Authentication

- <a id="auth-session"></a>**`session`** (bearer token in `Authorization`): A person's accounts session, returned by POST /v1/signin as `session` (valid for 12 hours): `Authorization: Bearer <session>`.
- <a id="auth-licence"></a>**`licence`** (bearer token in `Authorization`): An organization's licence, as a self-hosted runtime holds it: `Authorization: Bearer <licence>`. A licence bound to a runtime also needs that runtime key's signature of the request in the `X-AgentKubeApp-Runtime` header. On organization routes the runtime names the person it acts for in `X-Actor` and their roles in `X-Actor-Role`.
- <a id="auth-intake"></a>**`intake`** (`X-AgentKubeApp-Intake` header): The hosted frontend's and hosted engine's shared token. Not for customers.
- <a id="auth-engine"></a>**`engine`** (`X-AgentKubeApp-Engine` header): The hosted engine's own token for the repository mirror. Not for customers.

## Sign-in and accounts

Sign in, the signed-in person, connect codes and signup leads.

### `POST /v1/signin`

Sign in with an identity token; the first sign-in creates the organization.

No header token. The body carries the identity provider's ID token; the answer carries the session token other calls use.

Operation id: `post_v1_signin` · no token needed

| Response | Description | Body |
|---|---|---|
| default | The service answer. | - |

### `GET /v1/me`

Get the signed-in person and their open organizations.

Operation id: `get_v1_me` · Auth: [`session`](#auth-session)

| Response | Description | Body |
|---|---|---|
| default | The service answer. | - |

### `POST /v1/leads`

Save or update a signup lead (the hosted frontend only).

Operation id: `post_v1_leads` · Auth: [`intake`](#auth-intake)

| Response | Description | Body |
|---|---|---|
| default | The service answer. | - |

### `POST /v1/connect/exchange`

Exchange a one-time connect code for a console sign-in or a runtime's licence.

No header token. The one-time code from sign-in is the credential; a runtime's licence exchange is also signed with that runtime's key.

Operation id: `post_v1_connect_exchange` · no token needed

| Response | Description | Body |
|---|---|---|
| default | The service answer. | - |

## Organizations

The organization's plan, data requests, licence status and approval hold.

### `POST /v1/orgs/{id}/plan-request`

Request a paid or partner plan (Owner only).

Operation id: `post_v1_orgs_id_plan_request` · Auth: [`session`](#auth-session)

| Parameter | In | Type | Required | Description |
|---|---|---|---|---|
| `id` | path | string | yes |  |

| Response | Description | Body |
|---|---|---|
| default | The service answer. | - |

### `GET /v1/orgs/{id}/requests`

List the data export and account deletion requests (Owner only).

Operation id: `get_v1_orgs_id_requests` · Auth: [`session`](#auth-session)

| Parameter | In | Type | Required | Description |
|---|---|---|---|---|
| `id` | path | string | yes |  |

| Response | Description | Body |
|---|---|---|
| default | The service answer. | - |

### `POST /v1/orgs/{id}/requests`

Request a data export or account deletion (Owner only).

Operation id: `post_v1_orgs_id_requests` · Auth: [`session`](#auth-session)

| Parameter | In | Type | Required | Description |
|---|---|---|---|---|
| `id` | path | string | yes |  |

| Response | Description | Body |
|---|---|---|
| default | The service answer. | - |

### `POST /v1/orgs/{id}/requests/{rid}/cancel`

Cancel an open data request (Owner only).

Operation id: `post_v1_orgs_id_requests_rid_cancel` · Auth: [`session`](#auth-session)

| Parameter | In | Type | Required | Description |
|---|---|---|---|---|
| `id` | path | string | yes |  |
| `rid` | path | string | yes |  |

| Response | Description | Body |
|---|---|---|
| default | The service answer. | - |

### `POST /v1/orgs/{id}/restore`

Restore the organization's revoked licence (Owner only).

Operation id: `post_v1_orgs_id_restore` · Auth: [`session`](#auth-session)

| Parameter | In | Type | Required | Description |
|---|---|---|---|---|
| `id` | path | string | yes |  |

| Response | Description | Body |
|---|---|---|
| default | The service answer. | - |

### `POST /v1/orgs/{id}/revoke`

Revoke the organization's licence (Owner only).

Operation id: `post_v1_orgs_id_revoke` · Auth: [`session`](#auth-session)

| Parameter | In | Type | Required | Description |
|---|---|---|---|---|
| `id` | path | string | yes |  |

| Response | Description | Body |
|---|---|---|
| default | The service answer. | - |

### `GET /v1/orgs/{id}/status`

Get whether an organization is open, archived or deleted (the hosted frontend only).

Operation id: `get_v1_orgs_id_status` · Auth: [`intake`](#auth-intake)

| Parameter | In | Type | Required | Description |
|---|---|---|---|---|
| `id` | path | string | yes |  |

| Response | Description | Body |
|---|---|---|
| default | The service answer. | - |

### `POST /v1/orgs/{id}/hold`

Hold a new hosted organization until staff approve it (the hosted frontend only).

Operation id: `post_v1_orgs_id_hold` · Auth: [`intake`](#auth-intake)

| Parameter | In | Type | Required | Description |
|---|---|---|---|---|
| `id` | path | string | yes |  |

| Response | Description | Body |
|---|---|---|
| default | The service answer. | - |

## Members and roles

Members, invitations, roles and project role grants.

### `GET /v1/orgs/{id}/members`

List the members and pending invitations.

Operation id: `get_v1_orgs_id_members` · Auth: [`session`](#auth-session) or [`licence`](#auth-licence)

| Parameter | In | Type | Required | Description |
|---|---|---|---|---|
| `id` | path | string | yes |  |

| Response | Description | Body |
|---|---|---|
| default | The service answer. | - |

### `POST /v1/orgs/{id}/members`

Invite a person with one or more roles.

Operation id: `post_v1_orgs_id_members` · Auth: [`session`](#auth-session) or [`licence`](#auth-licence)

| Parameter | In | Type | Required | Description |
|---|---|---|---|---|
| `id` | path | string | yes |  |

| Response | Description | Body |
|---|---|---|
| default | The service answer. | - |

### `DELETE /v1/orgs/{id}/members/{email}`

Remove a member or withdraw an invitation.

Operation id: `delete_v1_orgs_id_members_email` · Auth: [`session`](#auth-session) or [`licence`](#auth-licence)

| Parameter | In | Type | Required | Description |
|---|---|---|---|---|
| `id` | path | string | yes |  |
| `email` | path | string | yes |  |

| Response | Description | Body |
|---|---|---|
| default | The service answer. | - |

### `PATCH /v1/orgs/{id}/members/{email}`

Change a member's roles, name or licence, or an invitation's roles.

Operation id: `patch_v1_orgs_id_members_email` · Auth: [`session`](#auth-session) or [`licence`](#auth-licence)

| Parameter | In | Type | Required | Description |
|---|---|---|---|---|
| `id` | path | string | yes |  |
| `email` | path | string | yes |  |

| Response | Description | Body |
|---|---|---|
| default | The service answer. | - |

### `GET /v1/orgs/{id}/access/me`

Get the caller's own effective access in the organization.

Operation id: `get_v1_orgs_id_access_me` · Auth: [`session`](#auth-session) or [`licence`](#auth-licence)

| Parameter | In | Type | Required | Description |
|---|---|---|---|---|
| `id` | path | string | yes |  |

| Response | Description | Body |
|---|---|---|
| default | The service answer. | - |

### `GET /v1/orgs/{id}/audit`

List the organization's audit log (Owner and Admin), newest first, by filters and a cursor.

Operation id: `get_v1_orgs_id_audit` · Auth: [`session`](#auth-session) or [`licence`](#auth-licence)

| Parameter | In | Type | Required | Description |
|---|---|---|---|---|
| `id` | path | string | yes |  |
| `from` | query | string | no |  |
| `to` | query | string | no |  |
| `actor` | query | string | no |  |
| `action` | query | string | no |  |
| `gateway` | query | string | no |  |
| `project` | query | string | no |  |
| `cursor` | query | string | no |  |
| `limit` | query | string | no |  |

| Response | Description | Body |
|---|---|---|
| default | The service answer. | - |

### `GET /v1/orgs/{id}/audit/export`

Export the organization's audit log to Excel (.xlsx; Owner and Admin), with the list's filters.

Operation id: `get_v1_orgs_id_audit_export` · Auth: [`session`](#auth-session) or [`licence`](#auth-licence)

| Parameter | In | Type | Required | Description |
|---|---|---|---|---|
| `id` | path | string | yes |  |
| `format` | query | string | no |  |
| `from` | query | string | no |  |
| `to` | query | string | no |  |
| `actor` | query | string | no |  |
| `action` | query | string | no |  |
| `gateway` | query | string | no |  |
| `project` | query | string | no |  |

| Response | Description | Body |
|---|---|---|
| default | The service answer. | - |

### `GET /v1/orgs/{id}/roles`

Get the roles and permissions table.

Operation id: `get_v1_orgs_id_roles` · Auth: [`session`](#auth-session) or [`licence`](#auth-licence)

| Parameter | In | Type | Required | Description |
|---|---|---|---|---|
| `id` | path | string | yes |  |

| Response | Description | Body |
|---|---|---|
| default | The service answer. | - |

### `GET /v1/orgs/{id}/projects/{project}/roles`

List the role grants on a project.

Operation id: `get_v1_orgs_id_projects_project_roles` · Auth: [`session`](#auth-session) or [`licence`](#auth-licence)

| Parameter | In | Type | Required | Description |
|---|---|---|---|---|
| `id` | path | string | yes |  |
| `project` | path | string | yes |  |

| Response | Description | Body |
|---|---|---|
| default | The service answer. | - |

### `PUT /v1/orgs/{id}/projects/{project}/roles`

Give a person or group roles on a project.

Operation id: `put_v1_orgs_id_projects_project_roles` · Auth: [`session`](#auth-session) or [`licence`](#auth-licence)

| Parameter | In | Type | Required | Description |
|---|---|---|---|---|
| `id` | path | string | yes |  |
| `project` | path | string | yes |  |

| Response | Description | Body |
|---|---|---|
| default | The service answer. | - |

### `DELETE /v1/orgs/{id}/projects/{project}/roles/{type}/{subject}`

Remove a person's or group's roles on a project.

Operation id: `delete_v1_orgs_id_projects_project_roles_type_subject` · Auth: [`session`](#auth-session) or [`licence`](#auth-licence)

| Parameter | In | Type | Required | Description |
|---|---|---|---|---|
| `id` | path | string | yes |  |
| `project` | path | string | yes |  |
| `type` | path | string | yes |  |
| `subject` | path | string | yes |  |

| Response | Description | Body |
|---|---|---|
| default | The service answer. | - |

## Groups and claim mappings

Groups of members and the identity claims that map to them.

### `GET /v1/orgs/{id}/groups`

List the groups.

Operation id: `get_v1_orgs_id_groups` · Auth: [`session`](#auth-session) or [`licence`](#auth-licence)

| Parameter | In | Type | Required | Description |
|---|---|---|---|---|
| `id` | path | string | yes |  |

| Response | Description | Body |
|---|---|---|
| default | The service answer. | - |

### `POST /v1/orgs/{id}/groups`

Create a group.

Operation id: `post_v1_orgs_id_groups` · Auth: [`session`](#auth-session) or [`licence`](#auth-licence)

| Parameter | In | Type | Required | Description |
|---|---|---|---|---|
| `id` | path | string | yes |  |

| Response | Description | Body |
|---|---|---|
| default | The service answer. | - |

### `POST /v1/orgs/{id}/groups/sync`

Sync the groups linked to a directory group.

Operation id: `post_v1_orgs_id_groups_sync` · Auth: [`session`](#auth-session) or [`licence`](#auth-licence)

| Parameter | In | Type | Required | Description |
|---|---|---|---|---|
| `id` | path | string | yes |  |

| Response | Description | Body |
|---|---|---|
| default | The service answer. | - |

### `GET /v1/orgs/{id}/groups/{gid}`

Get one group.

Operation id: `get_v1_orgs_id_groups_gid` · Auth: [`session`](#auth-session) or [`licence`](#auth-licence)

| Parameter | In | Type | Required | Description |
|---|---|---|---|---|
| `id` | path | string | yes |  |
| `gid` | path | string | yes |  |

| Response | Description | Body |
|---|---|---|
| default | The service answer. | - |

### `DELETE /v1/orgs/{id}/groups/{gid}`

Delete a group.

Operation id: `delete_v1_orgs_id_groups_gid` · Auth: [`session`](#auth-session) or [`licence`](#auth-licence)

| Parameter | In | Type | Required | Description |
|---|---|---|---|---|
| `id` | path | string | yes |  |
| `gid` | path | string | yes |  |

| Response | Description | Body |
|---|---|---|
| default | The service answer. | - |

### `PATCH /v1/orgs/{id}/groups/{gid}`

Change a group's name, members or roles.

Operation id: `patch_v1_orgs_id_groups_gid` · Auth: [`session`](#auth-session) or [`licence`](#auth-licence)

| Parameter | In | Type | Required | Description |
|---|---|---|---|---|
| `id` | path | string | yes |  |
| `gid` | path | string | yes |  |

| Response | Description | Body |
|---|---|---|
| default | The service answer. | - |

### `GET /v1/orgs/{id}/claim-mappings`

List the identity claim mappings.

Operation id: `get_v1_orgs_id_claim_mappings` · Auth: [`session`](#auth-session) or [`licence`](#auth-licence)

| Parameter | In | Type | Required | Description |
|---|---|---|---|---|
| `id` | path | string | yes |  |

| Response | Description | Body |
|---|---|---|
| default | The service answer. | - |

### `POST /v1/orgs/{id}/claim-mappings`

Add a claim mapping to a group or role.

Operation id: `post_v1_orgs_id_claim_mappings` · Auth: [`session`](#auth-session) or [`licence`](#auth-licence)

| Parameter | In | Type | Required | Description |
|---|---|---|---|---|
| `id` | path | string | yes |  |

| Response | Description | Body |
|---|---|---|
| default | The service answer. | - |

### `DELETE /v1/orgs/{id}/claim-mappings/{mid}`

Delete a claim mapping.

Operation id: `delete_v1_orgs_id_claim_mappings_mid` · Auth: [`session`](#auth-session) or [`licence`](#auth-licence)

| Parameter | In | Type | Required | Description |
|---|---|---|---|---|
| `id` | path | string | yes |  |
| `mid` | path | string | yes |  |

| Response | Description | Body |
|---|---|---|
| default | The service answer. | - |

### `PATCH /v1/orgs/{id}/claim-mappings/{mid}`

Change a claim mapping.

Operation id: `patch_v1_orgs_id_claim_mappings_mid` · Auth: [`session`](#auth-session) or [`licence`](#auth-licence)

| Parameter | In | Type | Required | Description |
|---|---|---|---|---|
| `id` | path | string | yes |  |
| `mid` | path | string | yes |  |

| Response | Description | Body |
|---|---|---|
| default | The service answer. | - |

## Environments and deploy

Environments, the runtimes that report to them, runtime bundles and onboarding progress.

### `GET /v1/orgs/{id}/environments`

List the organization's environment names.

Operation id: `get_v1_orgs_id_environments` · Auth: [`session`](#auth-session) or [`licence`](#auth-licence)

| Parameter | In | Type | Required | Description |
|---|---|---|---|---|
| `id` | path | string | yes |  |

| Response | Description | Body |
|---|---|---|
| default | The service answer. | - |

### `PUT /v1/orgs/{id}/environments`

Set the organization's declared environment names.

Operation id: `put_v1_orgs_id_environments` · Auth: [`session`](#auth-session) or [`licence`](#auth-licence)

| Parameter | In | Type | Required | Description |
|---|---|---|---|---|
| `id` | path | string | yes |  |

| Response | Description | Body |
|---|---|---|
| default | The service answer. | - |

### `GET /v1/orgs/{id}/environments/defined`

List the defined environments with the runtimes that report to each.

Operation id: `get_v1_orgs_id_environments_defined` · Auth: [`session`](#auth-session) or [`licence`](#auth-licence)

| Parameter | In | Type | Required | Description |
|---|---|---|---|---|
| `id` | path | string | yes |  |

| Response | Description | Body |
|---|---|---|
| default | The service answer. | - |

### `PUT /v1/orgs/{id}/environments/{name}`

Create or update an environment.

Operation id: `put_v1_orgs_id_environments_name` · Auth: [`session`](#auth-session) or [`licence`](#auth-licence)

| Parameter | In | Type | Required | Description |
|---|---|---|---|---|
| `id` | path | string | yes |  |
| `name` | path | string | yes |  |

| Response | Description | Body |
|---|---|---|
| default | The service answer. | - |

### `DELETE /v1/orgs/{id}/environments/{name}`

Delete an environment.

Operation id: `delete_v1_orgs_id_environments_name` · Auth: [`session`](#auth-session) or [`licence`](#auth-licence)

| Parameter | In | Type | Required | Description |
|---|---|---|---|---|
| `id` | path | string | yes |  |
| `name` | path | string | yes |  |

| Response | Description | Body |
|---|---|---|
| default | The service answer. | - |

### `PUT /v1/orgs/{id}/environments/{name}/protected`

Turn an environment's Protected switch on (Owner or Admin) or off (Owner).

Operation id: `put_v1_orgs_id_environments_name_protected` · Auth: [`session`](#auth-session) or [`licence`](#auth-licence)

| Parameter | In | Type | Required | Description |
|---|---|---|---|---|
| `id` | path | string | yes |  |
| `name` | path | string | yes |  |

| Response | Description | Body |
|---|---|---|
| default | The service answer. | - |

### `GET /v1/orgs/{id}/runtimes`

List the organization's runtimes and environment names.

Operation id: `get_v1_orgs_id_runtimes` · Auth: [`session`](#auth-session) or [`licence`](#auth-licence)

| Parameter | In | Type | Required | Description |
|---|---|---|---|---|
| `id` | path | string | yes |  |

| Response | Description | Body |
|---|---|---|
| default | The service answer. | - |

### `POST /v1/orgs/{id}/bundles`

Download a runtime bundle for an environment (Owner only).

Operation id: `post_v1_orgs_id_bundles` · Auth: [`session`](#auth-session) or [`licence`](#auth-licence)

| Parameter | In | Type | Required | Description |
|---|---|---|---|---|
| `id` | path | string | yes |  |

| Response | Description | Body |
|---|---|---|
| default | The service answer. | - |

### `GET /v1/orgs/{id}/onboarding/{env}`

Get the onboarding progress of one environment.

Operation id: `get_v1_orgs_id_onboarding_env` · Auth: [`session`](#auth-session) or [`licence`](#auth-licence)

| Parameter | In | Type | Required | Description |
|---|---|---|---|---|
| `id` | path | string | yes |  |
| `env` | path | string | yes |  |

| Response | Description | Body |
|---|---|---|
| default | The service answer. | - |

## Runtimes and licences

Runtime check-in, activation, heartbeats and licence renewal.

### `POST /v1/orgs/{id}/hosted-heartbeat`

Report a hosted organization's latest usage snapshot (the hosted engine only).

Operation id: `post_v1_orgs_id_hosted_heartbeat` · Auth: [`intake`](#auth-intake)

| Parameter | In | Type | Required | Description |
|---|---|---|---|---|
| `id` | path | string | yes |  |

| Response | Description | Body |
|---|---|---|
| default | The service answer. | - |

### `POST /v1/checkin`

Check in a runtime with a signed request; get its licence and policy floor.

No header token. The request is signed with the runtime's key and carries a challenge from POST /v1/runtime/challenge; the reply is signed by AgentKubeApp.

Operation id: `post_v1_checkin` · no token needed

| Response | Description | Body |
|---|---|---|
| default | The service answer. | - |

### `POST /v1/runtime/challenge`

Get a short-lived challenge for a runtime's signed request.

No token. Limited per address and per runtime.

Operation id: `post_v1_runtime_challenge` · no token needed

| Response | Description | Body |
|---|---|---|
| default | The service answer. | - |

### `POST /v1/activation/register`

Register a runtime's one-time activation code.

No header token. The request is signed with the runtime's key. Limited per address and per runtime.

Operation id: `post_v1_activation_register` · no token needed

| Response | Description | Body |
|---|---|---|
| default | The service answer. | - |

### `POST /v1/orgs/{id}/runtimes/activate`

Activate a runtime with its one-time code (Owner only).

Operation id: `post_v1_orgs_id_runtimes_activate` · Auth: [`session`](#auth-session)

| Parameter | In | Type | Required | Description |
|---|---|---|---|---|
| `id` | path | string | yes |  |

| Response | Description | Body |
|---|---|---|
| default | The service answer. | - |

### `POST /v1/heartbeat`

Send a runtime's daily heartbeat and renew its licence.

Operation id: `post_v1_heartbeat` · Auth: [`licence`](#auth-licence)

| Response | Description | Body |
|---|---|---|
| default | The service answer. | - |

## Roles policy and recovery

The signed roles policy, pending grants changes and break-glass recovery.

### `GET /v1/orgs/{id}/policy`

Get the organization's roles policy and its state.

Operation id: `get_v1_orgs_id_policy` · Auth: [`session`](#auth-session) or [`licence`](#auth-licence)

| Parameter | In | Type | Required | Description |
|---|---|---|---|---|
| `id` | path | string | yes |  |

| Response | Description | Body |
|---|---|---|
| default | The service answer. | - |

### `POST /v1/orgs/{id}/policy/sync`

Fetch and adopt the latest signed roles policy.

Operation id: `post_v1_orgs_id_policy_sync` · Auth: [`session`](#auth-session) or [`licence`](#auth-licence)

| Parameter | In | Type | Required | Description |
|---|---|---|---|---|
| `id` | path | string | yes |  |

| Response | Description | Body |
|---|---|---|
| default | The service answer. | - |

### `POST /v1/orgs/{id}/policy/import`

Import a signed roles policy.

Operation id: `post_v1_orgs_id_policy_import` · Auth: [`session`](#auth-session) or [`licence`](#auth-licence)

| Parameter | In | Type | Required | Description |
|---|---|---|---|---|
| `id` | path | string | yes |  |

| Response | Description | Body |
|---|---|---|
| default | The service answer. | - |

### `GET /v1/orgs/{id}/policy/pending`

List the grants changes waiting for approval.

Operation id: `get_v1_orgs_id_policy_pending` · Auth: [`session`](#auth-session) or [`licence`](#auth-licence)

| Parameter | In | Type | Required | Description |
|---|---|---|---|---|
| `id` | path | string | yes |  |

| Response | Description | Body |
|---|---|---|
| default | The service answer. | - |

### `POST /v1/orgs/{id}/policy/pending/{pid}/approve`

Approve a pending grants change.

Operation id: `post_v1_orgs_id_policy_pending_pid_approve` · Auth: [`session`](#auth-session) or [`licence`](#auth-licence)

| Parameter | In | Type | Required | Description |
|---|---|---|---|---|
| `id` | path | string | yes |  |
| `pid` | path | string | yes |  |

| Response | Description | Body |
|---|---|---|
| default | The service answer. | - |

### `POST /v1/orgs/{id}/policy/pending/{pid}/reject`

Reject a pending grants change.

Operation id: `post_v1_orgs_id_policy_pending_pid_reject` · Auth: [`session`](#auth-session) or [`licence`](#auth-licence)

| Parameter | In | Type | Required | Description |
|---|---|---|---|---|
| `id` | path | string | yes |  |
| `pid` | path | string | yes |  |

| Response | Description | Body |
|---|---|---|
| default | The service answer. | - |

### `POST /v1/orgs/{id}/policy/repo`

Reconcile the roles policy with the organization's repository (the hosted engine only).

Operation id: `post_v1_orgs_id_policy_repo` · Auth: [`engine`](#auth-engine)

| Parameter | In | Type | Required | Description |
|---|---|---|---|---|
| `id` | path | string | yes |  |

| Response | Description | Body |
|---|---|---|
| default | The service answer. | - |

### `GET /v1/orgs/{id}/recovery`

Get the break-glass recovery contacts (Owner only).

Operation id: `get_v1_orgs_id_recovery` · Auth: [`session`](#auth-session)

| Parameter | In | Type | Required | Description |
|---|---|---|---|---|
| `id` | path | string | yes |  |

| Response | Description | Body |
|---|---|---|
| default | The service answer. | - |

### `PUT /v1/orgs/{id}/recovery`

Set the break-glass recovery contacts (Owner only).

Operation id: `put_v1_orgs_id_recovery` · Auth: [`session`](#auth-session)

| Parameter | In | Type | Required | Description |
|---|---|---|---|---|
| `id` | path | string | yes |  |

| Response | Description | Body |
|---|---|---|
| default | The service answer. | - |

### `POST /v1/orgs/{id}/policy/recover`

Start a break-glass recovery with a signed recovery token.

Operation id: `post_v1_orgs_id_policy_recover` · Auth: [`session`](#auth-session)

| Parameter | In | Type | Required | Description |
|---|---|---|---|---|
| `id` | path | string | yes |  |

| Response | Description | Body |
|---|---|---|
| default | The service answer. | - |

### `POST /v1/orgs/{id}/policy/recover/end`

End a break-glass recovery.

Operation id: `post_v1_orgs_id_policy_recover_end` · Auth: [`session`](#auth-session) or [`licence`](#auth-licence)

| Parameter | In | Type | Required | Description |
|---|---|---|---|---|
| `id` | path | string | yes |  |

| Response | Description | Body |
|---|---|---|
| default | The service answer. | - |

### `GET /v1/orgs/{id}/policy/scheduled`

List the Owner changes scheduled during a recovery.

Operation id: `get_v1_orgs_id_policy_scheduled` · Auth: [`session`](#auth-session) or [`licence`](#auth-licence)

| Parameter | In | Type | Required | Description |
|---|---|---|---|---|
| `id` | path | string | yes |  |

| Response | Description | Body |
|---|---|---|
| default | The service answer. | - |

### `POST /v1/orgs/{id}/policy/scheduled/{sid}/cancel`

Cancel a scheduled Owner change.

Operation id: `post_v1_orgs_id_policy_scheduled_sid_cancel` · Auth: [`session`](#auth-session) or [`licence`](#auth-licence)

| Parameter | In | Type | Required | Description |
|---|---|---|---|---|
| `id` | path | string | yes |  |
| `sid` | path | string | yes |  |

| Response | Description | Body |
|---|---|---|
| default | The service answer. | - |

## Gallery

Gallery submissions, their approval and the signed templates.

### `GET /v1/orgs/{id}/catalog/submissions`

List the organization's Gallery submissions.

Operation id: `get_v1_orgs_id_catalog_submissions` · Auth: [`session`](#auth-session)

| Parameter | In | Type | Required | Description |
|---|---|---|---|---|
| `id` | path | string | yes |  |

| Response | Description | Body |
|---|---|---|
| default | The service answer. | - |

### `POST /v1/orgs/{id}/catalog/submissions`

Submit an agent to the Gallery (through the console).

Operation id: `post_v1_orgs_id_catalog_submissions` · Auth: [`session`](#auth-session) and [`intake`](#auth-intake)

| Parameter | In | Type | Required | Description |
|---|---|---|---|---|
| `id` | path | string | yes |  |

| Response | Description | Body |
|---|---|---|
| default | The service answer. | - |

### `GET /v1/orgs/{id}/catalog/submissions/{sid}`

Get a Gallery submission and what it changes.

Operation id: `get_v1_orgs_id_catalog_submissions_sid` · Auth: [`session`](#auth-session)

| Parameter | In | Type | Required | Description |
|---|---|---|---|---|
| `id` | path | string | yes |  |
| `sid` | path | string | yes |  |

| Response | Description | Body |
|---|---|---|
| default | The service answer. | - |

### `POST /v1/orgs/{id}/catalog/submissions/{sid}/approve`

Approve an organization's Gallery submission.

Operation id: `post_v1_orgs_id_catalog_submissions_sid_approve` · Auth: [`session`](#auth-session)

| Parameter | In | Type | Required | Description |
|---|---|---|---|---|
| `id` | path | string | yes |  |
| `sid` | path | string | yes |  |

| Response | Description | Body |
|---|---|---|
| default | The service answer. | - |

### `POST /v1/orgs/{id}/catalog/submissions/{sid}/reject`

Reject an organization's Gallery submission.

Operation id: `post_v1_orgs_id_catalog_submissions_sid_reject` · Auth: [`session`](#auth-session)

| Parameter | In | Type | Required | Description |
|---|---|---|---|---|
| `id` | path | string | yes |  |
| `sid` | path | string | yes |  |

| Response | Description | Body |
|---|---|---|
| default | The service answer. | - |

### `GET /v1/orgs/{id}/catalog/templates`

List the Gallery templates the organization can use.

Operation id: `get_v1_orgs_id_catalog_templates` · Auth: [`session`](#auth-session)

| Parameter | In | Type | Required | Description |
|---|---|---|---|---|
| `id` | path | string | yes |  |

| Response | Description | Body |
|---|---|---|
| default | The service answer. | - |

### `GET /v1/orgs/{id}/catalog/templates/{tid}`

Get one signed Gallery template.

Operation id: `get_v1_orgs_id_catalog_templates_tid` · Auth: [`session`](#auth-session)

| Parameter | In | Type | Required | Description |
|---|---|---|---|---|
| `id` | path | string | yes |  |
| `tid` | path | string | yes |  |

| Response | Description | Body |
|---|---|---|
| default | The service answer. | - |

### `POST /v1/orgs/{id}/catalog/templates/{tid}/unpublish`

Unpublish one of the organization's own templates.

For the organization's Owner or Admin. A template for everyone is AgentKubeApp's to unpublish, unless it was published unverified by this organization.

Operation id: `post_v1_orgs_id_catalog_templates_tid_unpublish` · Auth: [`session`](#auth-session)

| Parameter | In | Type | Required | Description |
|---|---|---|---|---|
| `id` | path | string | yes |  |
| `tid` | path | string | yes |  |

| Response | Description | Body |
|---|---|---|
| default | The service answer. | - |

### `GET /v1/orgs/{id}/catalog/replaces`

Find the published template a new submission would replace.

The organization's published template that publishing `agent` for `scope` would replace, or null.

Operation id: `get_v1_orgs_id_catalog_replaces` · Auth: [`session`](#auth-session)

| Parameter | In | Type | Required | Description |
|---|---|---|---|---|
| `id` | path | string | yes |  |
| `agent` | query | string | yes |  |
| `scope` | query | string | yes |  |

| Response | Description | Body |
|---|---|---|
| default | The service answer. | - |

## Related

- [API overview](api.md)
- [SDK](sdk.md)
- [Self-hosted and air-gapped](../guides/self-hosted.md)
