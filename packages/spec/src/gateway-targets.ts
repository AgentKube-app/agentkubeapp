// TP11: where "Add a gateway" installs besides Docker on a machine: Azure Container Instances and Google Cloud Run. One
// builder per target, so the server's pairing answer (POST /api/connector/pairing with `target`), the console's step 3,
// `aka gateway add --target` and the SDK's addGateway({ target }) carry the same commands, files and notes. The person runs
// them in their own cloud; AgentKube never deploys for them.
//
// Both targets: 1 vCPU / 2 GB, always running, no public IP or port (the gateway only connects out), the image tag pinned to
// the gateway version, the one-time code kept secret (ACI secure variable, Cloud Run Secret Manager), /data on storage that
// outlives the container (Azure Files share, Cloud Storage bucket). No app preview port: the preview router is started only
// with AGENTKUBEAPP_PREVIEW_LOCAL, the address a browser on the gateway's own machine uses, and there is none here.
// The sandbox is not promised sealed (TP12/TP13): each answer carries the note the person reads before running it.
//
// The code is never written into the commands or the files: the first command asks for it (hidden) unless
// AGENTKUBEAPP_PAIR is already set, and the rest use "$AGENTKUBEAPP_PAIR". The commands can be run again: storage,
// the secret and the service account are created only when missing, so a new code (re-pair) is the same steps.
import { GATEWAY_CONTAINER, GATEWAY_IMAGE, GATEWAY_VOLUME } from './gateway-names.js';
import { shellWord } from './gateway-commands.js';
import { words, type WordSurface } from './words.js';
import { gatewayPortOf } from './app-preview.js';
import { INSTALL_TARGETS, type GeneratedFile, type GeneratedVar, type InstallTarget, type PairingTargetAnswer } from './release-contract.js';

/** The targets this module builds for (Docker keeps the server's own `docker run`). */
export type CloudTarget = Exclude<InstallTarget, 'docker'>;
export const CLOUD_TARGETS: readonly CloudTarget[] = ['aci', 'cloudrun'];
export const isCloudTarget = (v: unknown): v is CloudTarget => v === 'aci' || v === 'cloudrun';

/** The pairing body's (or --target's) target, checked: absent is Docker (today); anything else is the one message. */
export function installTargetOf(v: unknown, surface: WordSurface = 'console'): InstallTarget | { error: string } {
  if (v === undefined || v === null) return 'docker';
  return typeof v === 'string' && (INSTALL_TARGETS as readonly string[]).includes(v) ? (v as InstallTarget) : { error: words('install.targetBad', surface) };
}

/** A cloud resource name both clouds accept for the container group / worker pool and the file share: lowercase letters,
 *  digits and hyphens, starting with a letter, not ending with a hyphen, at most 49 characters (Cloud Run's limit). */
export const CLOUD_NAME = /^[a-z](?:[a-z0-9-]{0,47}[a-z0-9])?$/;

/** The step-by-step guides (agentkubeapp/docs/guides), one per target. */
export const CLOUD_TARGET_GUIDES: Record<CloudTarget, string> = {
  aci: 'docs/guides/azure-container-instances.md',
  cloudrun: 'docs/guides/google-cloud-run.md',
};

/** The variable the commands read the one-time code from (asked for, hidden, when it isn't set). */
export const PAIR_VAR = 'AGENTKUBEAPP_PAIR';

/** What a cloud target's commands need. */
export interface CloudTargetParams {
  target: CloudTarget;
  /** The image flavour: standard, dev or slim (the tag's suffix). */
  image: 'standard' | 'dev' | 'slim';
  /** The gateway version the tag is pinned to (the server's CONNECTOR_VERSION). */
  version: string;
  /** An image instead of the published one (pinned by whoever gives it). */
  ref?: string;
  /** The AgentKube address the gateway connects to. */
  url: string;
  /** The container group (ACI) / worker pool (Cloud Run) name; default agentkubeapp-gateway. */
  name?: string;
  /** ACI: the Azure Files share for /data; default agentkubeapp-gateway. */
  volume?: string;
}

/** What the pairing answer gains for a cloud target, beyond the contract's fields. */
export interface CloudTargetAnswer extends PairingTargetAnswer {
  target: CloudTarget;
  files: GeneratedFile[];
  commands: string[];
  variables: GeneratedVar[];
  secrets: GeneratedVar[];
}

/** The pinned image: <image>:<version>, -dev or -slim (the release's tags). */
export function cloudImageRef(image: CloudTargetParams['image'], version: string, registry = ''): string {
  const suffix = image === 'dev' ? '-dev' : image === 'slim' ? '-slim' : '';
  return `${registry}${GATEWAY_IMAGE}:${version.replace(/^v/, '')}${suffix}`;
}

/** A word written as is (a shell expansion the commands rely on); every other word goes through shellWord, so a
 *  <placeholder> is always quoted and can never become a redirect. */
interface Raw { raw: string }
const raw = (s: string): Raw => ({ raw: s });
const line = (args: ReadonlyArray<string | Raw>) => args.map((a) => (typeof a === 'string' ? shellWord(a) : a.raw)).join(' ');
/** `check || create`: run `create` only when `check` fails (the thing is missing), so the commands can be run again. */
const unless = (check: ReadonlyArray<string | Raw>, create: ReadonlyArray<string | Raw>) => `${line(check)} >/dev/null 2>&1 || ${line(create)}`;
/** The first command: the code from AGENTKUBEAPP_PAIR, or asked for without echo (sh, bash and zsh). */
const ASK_CODE = `[ -n "\${${PAIR_VAR}:-}" ] || { printf 'Pairing code: '; stty -echo; read -r ${PAIR_VAR}; stty echo; echo; }`;
/** The code, or the command stops here (an empty code never reaches a cloud, and nothing after it on the line runs). */
const PAIR_CODE = `"\${${PAIR_VAR}:?set ${PAIR_VAR} to the pairing code}"`;
const PAIR_VALUE = raw(`"${PAIR_VAR}=\${${PAIR_VAR}:?set ${PAIR_VAR} to the pairing code}"`);
/** `cmd` again a few times, a short wait between (a new service account can take a moment to be visible to IAM); the
 *  last failure still fails the script. */
/** Cloud Run: the secret version the code was added as (pinned in the worker pool). */
const PAIR_VERSION_VAR = 'PAIR_VERSION';
const retry = (cmd: string) => `for i in 1 2 3 4 5; do ${cmd} && break; [ "$i" -lt 5 ] || false; sleep 10; done`;

function aci(p: CloudTargetParams) {
  const name = p.name ?? GATEWAY_CONTAINER;
  const share = p.volume ?? GATEWAY_VOLUME;
  const ref = p.ref ?? cloudImageRef(p.image, p.version);
  const next = p.ref ? '<image>' : cloudImageRef(p.image, '<version>');
  const rg = '<resource-group>'; const sa = '<storage-account>';
  const key = raw(`"$(az storage account keys list --resource-group ${shellWord(rg)} --account-name ${shellWord(sa)} --query '[0].value' --output tsv)"`);
  const create = (image: string, pair: boolean) => line([
    'az', 'container', 'create', '--resource-group', rg, '--name', name, '--image', image,
    '--os-type', 'Linux', '--cpu', '1', '--memory', '2', '--restart-policy', 'Always',
    '--environment-variables', `AGENTKUBEAPP_URL=${p.url}`,
    ...(pair ? ['--secure-environment-variables', PAIR_VALUE] : []),
    '--azure-file-volume-account-name', sa, '--azure-file-volume-account-key', key,
    '--azure-file-volume-share-name', share, '--azure-file-volume-mount-path', '/data',
  ]);
  // Microsoft: CPU, memory and restart policy can't change in place, and an update may not work with a storage mount, so a
  // group that exists is deleted and created again with the same name and share (the identity on /data stays)
  const removeOld = `${line(['az', 'container', 'show', '--resource-group', rg, '--name', name])} >/dev/null 2>&1 && ${line(['az', 'container', 'delete', '--resource-group', rg, '--name', name, '--yes'])}`;
  // at install, a working gateway is only removed once the new code is known (an empty code stops the line first)
  const removeOldForCode = `: ${PAIR_CODE} && ${removeOld}`;
  return {
    commands: [
      ASK_CODE,
      line(['az', 'provider', 'register', '--namespace', 'Microsoft.ContainerInstance', '--wait']),
      line(['az', 'provider', 'register', '--namespace', 'Microsoft.Storage', '--wait']),
      line(['az', 'group', 'create', '--name', rg, '--location', '<region>']),
      unless(['az', 'storage', 'account', 'show', '--name', sa, '--resource-group', rg],
        ['az', 'storage', 'account', 'create', '--name', sa, '--resource-group', rg, '--location', '<region>', '--sku', 'Standard_LRS', '--kind', 'StorageV2', '--min-tls-version', 'TLS1_2', '--allow-blob-public-access', 'false']),
      unless(['az', 'storage', 'share-rm', 'show', '--storage-account', sa, '--resource-group', rg, '--name', share],
        ['az', 'storage', 'share-rm', 'create', '--storage-account', sa, '--resource-group', rg, '--name', share, '--quota', '10']),
      removeOldForCode,
      create(ref, true),
    ],
    // the update needs no code: the gateway keeps its identity on /data
    update: [removeOld, create(next, false)],
    secret: { name: PAIR_VAR, note: '--secure-environment-variables (not shown in the container group\'s properties)' },
    risks: ['install.risk.azureFiles', 'install.risk.data'] as const,
  };
}

/** A service account id (6–30 characters) from the pool's name. */
const serviceAccountId = (name: string) => { const id = name.slice(0, 30).replace(/-+$/, ''); return id.length >= 6 ? id : `${id}-gateway`.slice(0, 30); };

function cloudrun(p: CloudTargetParams) {
  const name = p.name ?? GATEWAY_CONTAINER;
  const secret = `${name}-pair`;
  const ref = p.ref ?? cloudImageRef(p.image, p.version, 'docker.io/');
  const next = p.ref ? '<image>' : cloudImageRef(p.image, '<version>', 'docker.io/');
  const saId = serviceAccountId(name);
  const sa = `${saId}@<project-id>.iam.gserviceaccount.com`;
  const member = `serviceAccount:${sa}`;
  return {
    commands: [
      ASK_CODE,
      line(['gcloud', 'config', 'set', 'project', '<project-id>']),
      line(['gcloud', 'services', 'enable', 'run.googleapis.com', 'secretmanager.googleapis.com', 'storage.googleapis.com', 'iam.googleapis.com']),
      // the gateway's own service account: it reads the code's secret and writes the bucket, nothing else
      unless(['gcloud', 'iam', 'service-accounts', 'describe', sa], ['gcloud', 'iam', 'service-accounts', 'create', saId, '--display-name', 'AgentKube gateway']),
      unless(['gcloud', 'secrets', 'describe', secret], ['gcloud', 'secrets', 'create', secret, '--replication-policy', 'automatic']),
      // a new version for every code, kept in PAIR_VERSION and pinned below, so a re-pair always makes a new revision
      // (the code is checked first: a failed check inside the pipe would still send an empty version)
      `: ${PAIR_CODE} && ${PAIR_VERSION_VAR}=$(printf '%s' "$${PAIR_VAR}" | ${line(['gcloud', 'secrets', 'versions', 'add', secret, '--data-file=-', '--format=value(name)'])}) && ${PAIR_VERSION_VAR}=\${${PAIR_VERSION_VAR}##*/}`,
      retry(line(['gcloud', 'secrets', 'add-iam-policy-binding', secret, '--member', member, '--role', 'roles/secretmanager.secretAccessor'])),
      unless(['gcloud', 'storage', 'buckets', 'describe', 'gs://<bucket>'], ['gcloud', 'storage', 'buckets', 'create', 'gs://<bucket>', '--location', '<region>', '--uniform-bucket-level-access', '--public-access-prevention']),
      retry(line(['gcloud', 'storage', 'buckets', 'add-iam-policy-binding', 'gs://<bucket>', '--member', member, '--role', 'roles/storage.objectUser'])),
      // a worker pool: no port and no requests, so its CPU isn't throttled between requests; one instance (one identity).
      // Cloud Run mounts a bucket as root by default: mounted as the gateway's user (1001, group 0), so it can write /data
      line(['gcloud', 'run', 'worker-pools', 'deploy', name, '--region', '<region>', '--image', ref, '--service-account', sa,
        '--cpu', '1', '--memory', '2Gi', '--instances', '1',
        '--set-env-vars', `AGENTKUBEAPP_URL=${p.url}`, '--set-secrets', raw(`"${PAIR_VAR}=${secret}:\${${PAIR_VERSION_VAR}:?run the secrets versions add command first}"`),
        '--add-volume', 'name=data,type=cloud-storage,bucket=<bucket>,mount-options=uid=1001;gid=0', '--add-volume-mount', 'volume=data,mount-path=/data']),
    ],
    // the same pool with a new image: the rest (secret, volume, size) is kept; the gateway keeps its identity on /data
    update: [line(['gcloud', 'run', 'worker-pools', 'deploy', name, '--region', '<region>', '--image', next])],
    secret: { name: PAIR_VAR, note: `Secret Manager secret ${secret}` },
    risks: ['install.risk.data'] as const,
  };
}

const SCRIPT_HEAD = (lead: string, notes: string[]) => ['#!/usr/bin/env bash', ...[lead, ...notes].map((l) => `# ${l}`), 'set -e', ''];

/** One target's commands, files, variables and notes, in the words of `surface` (the console's by default). */
export function cloudTargetCommands(p: CloudTargetParams, surface: WordSurface = 'console'): CloudTargetAnswer {
  const b = p.target === 'aci' ? aci(p) : cloudrun(p);
  const lead = words(`install.lead.${p.target}`, surface);
  const notes = [
    words(`install.sandbox.${p.target}`, surface),
    words('install.noInbound', surface),
    ...b.risks.map((k) => words(k, surface)),
  ];
  const file = p.target === 'aci' ? 'gateway-aci' : 'gateway-cloudrun';
  return {
    target: p.target,
    lead,
    commands: b.commands,
    update: b.update,
    notes,
    isolation: p.target === 'aci' ? 'weak' : 'unknown',
    guide: CLOUD_TARGET_GUIDES[p.target],
    variables: [{ name: 'AGENTKUBEAPP_URL', value: p.url }],
    secrets: [{ name: b.secret.name, note: b.secret.note }],
    files: [
      { path: `${file}.sh`, content: [...SCRIPT_HEAD(lead, notes), ...b.commands, ''].join('\n') },
      { path: `${file}-update.sh`, content: [...SCRIPT_HEAD(words('install.updateLead', surface), []), ...b.update, ''].join('\n') },
    ],
  };
}

/** The answer as the CLI prints it (and a person reads it): the lead, the commands, the update, the notes, the guide. */
export function cloudTargetText(a: PairingTargetAnswer, surface: WordSurface = 'cli'): string {
  const out: string[] = [];
  if (a.lead) out.push(a.lead, '');
  out.push(...(a.commands ?? []).map((c) => `  ${c}`));
  if (a.update?.length) out.push('', words('install.updateLead', surface), ...a.update.map((c) => `  ${c}`));
  if (a.notes?.length) out.push('', ...a.notes);
  if (a.guide) out.push('', words('install.guide', surface, { guide: a.guide }));
  return out.join('\n');
}

/** The checks before POST /api/connector/pairing, shared by the SDK's addGateway and the console: a known target, no
 *  Docker-only field for a cloud target (the server refuses them), a port in range. The refusal's words, else undefined. */
export function pairingBodyProblem(body: { target?: unknown; port?: unknown; sandbox?: unknown; network?: unknown; hostname?: unknown; seccompFile?: unknown }): string | undefined {
  const target = installTargetOf(body.target, 'console');
  if (typeof target !== 'string') return target.error;
  if (target !== 'docker') {
    for (const k of ['port', 'sandbox', 'network', 'hostname', 'seccompFile'] as const) if (body[k] !== undefined) return words('install.dockerOnly', 'console', { field: k });
  }
  if (body.port !== undefined) { const port = gatewayPortOf(body.port); if (typeof port === 'string') return port; }
  return undefined;
}
/** The check of its answer for a cloud target: an older server answers Docker's command whatever the target, never to be
 *  shown as the cloud's. The refusal's words, else undefined. */
export function pairingAnswerProblem(target: InstallTarget, answer: { target?: unknown } | null | undefined): string | undefined {
  if (target === 'docker' || answer?.target === target) return undefined;
  return words('install.olderServer', 'console', { target: words(`install.target.${target}`, 'console') });
}
