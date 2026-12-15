// TP11: the commands for Azure Container Instances and Google Cloud Run (one builder; the server, the CLI and the SDK carry
// the same text), and the target check's one message.
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { CLOUD_TARGETS, CLOUD_TARGET_GUIDES, cloudImageRef, cloudTargetCommands, cloudTargetText, installTargetOf, words, INSTALL_TARGETS } from '../src/index.js';

const base = { image: 'standard' as const, version: '0.2.1', url: 'https://agentkube.app' };
const ASK = `[ -n "\${AGENTKUBEAPP_PAIR:-}" ] || { printf 'Pairing code: '; stty -echo; read -r AGENTKUBEAPP_PAIR; stty echo; echo; }`;
const GUARD = '"${AGENTKUBEAPP_PAIR:?set AGENTKUBEAPP_PAIR to the pairing code}"';
const DELETE_OLD = `az container show --resource-group '<resource-group>' --name agentkubeapp-gateway >/dev/null 2>&1 && az container delete --resource-group '<resource-group>' --name agentkubeapp-gateway --yes`;
/** Every unquoted < or > outside a quoted word or the storage key: a placeholder left as a redirect. */
const bareAngle = (cmd: string) => cmd.replace(/'[^']*'/g, '').replace(/"[^"]*"/g, '').replace(/>\/dev\/null 2>&1/g, '').match(/[<>]/);

describe('install targets', () => {
  it('absent is Docker; docker, aci and cloudrun pass; anything else is the one message per surface', () => {
    expect(INSTALL_TARGETS).toEqual(['docker', 'aci', 'cloudrun']);
    expect(CLOUD_TARGETS).toEqual(['aci', 'cloudrun']);
    expect(installTargetOf(undefined)).toBe('docker');
    for (const t of INSTALL_TARGETS) expect(installTargetOf(t)).toBe(t);
    expect(installTargetOf('aws')).toEqual({ error: 'Pick where the gateway runs: Docker, Azure Container Instances or Google Cloud Run.' });
    expect(installTargetOf(7, 'cli')).toEqual({ error: '--target is docker, aci or cloudrun' });
  });

  it('pins the image tag to the gateway version, per flavour', () => {
    expect(cloudImageRef('standard', '0.2.1')).toBe('agentkubeapp/gateway:0.2.1');
    expect(cloudImageRef('dev', 'v0.2.1')).toBe('agentkubeapp/gateway:0.2.1-dev');
    expect(cloudImageRef('slim', '0.2.1', 'docker.io/')).toBe('docker.io/agentkubeapp/gateway:0.2.1-slim');
  });

  it('every placeholder is quoted: none can become a redirect; the code is never in a command or a file', () => {
    for (const target of CLOUD_TARGETS) {
      const a = cloudTargetCommands({ ...base, target });
      for (const c of [...a.commands.slice(1), ...a.update]) expect(bareAngle(c)).toBeNull();
      expect(a.commands[0]).toBe(ASK);
      // only the variable or Cloud Run's secret reference, never a value
      expect(JSON.stringify(a)).not.toMatch(/AGENTKUBEAPP_PAIR=(?!\$\{AGENTKUBEAPP_PAIR:\?|agentkubeapp-gateway-pair:\$\{PAIR_VERSION:\?)/);
    }
  });
});

describe('the scripts run: bash -n, and an empty code stops before anything is deleted or deployed', () => {
  /** Runs `script` in `shell` with fake az and gcloud that log their arguments (and answer "found" to every check). */
  function run(shell: string, script: string, env: Record<string, string> = {}) {
    const dir = mkdtempSync(path.join(tmpdir(), 'akgt-'));
    const log = path.join(dir, 'calls.log');
    for (const tool of ['az', 'gcloud']) {
      writeFileSync(path.join(dir, tool), `#!/bin/sh\necho "${tool} $*" >> "${log}"\necho "projects/p/secrets/s/versions/7"\n`);
      chmodSync(path.join(dir, tool), 0o755);
    }
    writeFileSync(path.join(dir, 'gateway.sh'), script);
    const r = spawnSync(shell, [path.join(dir, 'gateway.sh')], { input: '', env: { PATH: `${dir}:${process.env.PATH}`, ...env }, encoding: 'utf8' });
    const calls = existsSync(log) ? readFileSync(log, 'utf8') : '';
    rmSync(dir, { recursive: true, force: true });
    return { status: r.status, stderr: r.stderr, calls };
  }
  const aciFiles = cloudTargetCommands({ ...base, target: 'aci' }).files;
  const runFiles = cloudTargetCommands({ ...base, target: 'cloudrun' }).files;
  /** The install script without the prompt line: what a person who pastes the rest without setting the code runs. */
  const noPrompt = (s: string) => s.replace(`${ASK}\n`, '');

  it('every generated script parses (bash -n)', () => {
    for (const f of [...aciFiles, ...runFiles]) {
      const r = spawnSync('bash', ['-n'], { input: f.content, encoding: 'utf8' });
      expect({ file: f.path, status: r.status, stderr: r.stderr }).toEqual({ file: f.path, status: 0, stderr: '' });
    }
  });

  it('ACI: with no code, the working gateway is never deleted and nothing is created', () => {
    // no terminal to ask on: the prompt fails and the script stops
    const asked = run('bash', aciFiles[0].content);
    expect(asked.status).not.toBe(0);
    expect(asked.calls).toBe('');
    // the prompt skipped with an empty code: the :? guard stops it before the delete
    const empty = run('bash', noPrompt(aciFiles[0].content), { AGENTKUBEAPP_PAIR: '' });
    expect(empty.status).not.toBe(0);
    expect(empty.stderr).toContain('set AGENTKUBEAPP_PAIR to the pairing code');
    expect(empty.calls).not.toMatch(/container (delete|create)/);
    // with a code: the old group goes and the new one is created with it (never in the script text)
    const ok = run('bash', aciFiles[0].content, { AGENTKUBEAPP_PAIR: 'acme.K3M9' });
    expect(ok.status).toBe(0);
    expect(ok.calls).toMatch(/az container delete [\s\S]*az container create .*AGENTKUBEAPP_PAIR=acme\.K3M9/);
  });

  it('Cloud Run: with no code, no secret version is added and the pool is not deployed; with one, its version is pinned', () => {
    const empty = run('bash', noPrompt(runFiles[0].content), { AGENTKUBEAPP_PAIR: '' });
    expect(empty.status).not.toBe(0);
    expect(empty.calls).not.toMatch(/secrets versions add|worker-pools deploy/);
    const ok = run('sh', runFiles[0].content, { AGENTKUBEAPP_PAIR: 'acme.K3M9' });
    expect(ok.status).toBe(0);
    expect(ok.calls).toContain('gcloud secrets versions add agentkubeapp-gateway-pair --data-file=- --format=value(name)');
    expect(ok.calls).toMatch(/gcloud run worker-pools deploy .*--set-secrets AGENTKUBEAPP_PAIR=agentkubeapp-gateway-pair:7 /);
  });
});

describe('Azure Container Instances', () => {
  const a = cloudTargetCommands({ ...base, target: 'aci' });
  const create = a.commands[a.commands.length - 1];

  it('registers the providers; creates storage only when missing (re-runnable)', () => {
    expect(a.commands.slice(1, 4)).toEqual([
      'az provider register --namespace Microsoft.ContainerInstance --wait',
      'az provider register --namespace Microsoft.Storage --wait',
      `az group create --name '<resource-group>' --location '<region>'`,
    ]);
    expect(a.commands[4]).toMatch(/^az storage account show --name '<storage-account>' --resource-group '<resource-group>' >\/dev\/null 2>&1 \|\| az storage account create /);
    expect(a.commands[5]).toBe(`az storage share-rm show --storage-account '<storage-account>' --resource-group '<resource-group>' --name agentkubeapp-gateway >/dev/null 2>&1 || az storage share-rm create --storage-account '<storage-account>' --resource-group '<resource-group>' --name agentkubeapp-gateway --quota 10`);
    // a group from an earlier run is replaced (same name and share), so a new code re-pairs; only once the code is known
    expect(a.commands[6]).toBe(`: ${GUARD} && ${DELETE_OLD}`);
  });

  it('az container create: 1 vCPU / 2 GB, Always, no public IP, the code from the variable as a secure variable, /data on Azure Files, pinned tag', () => {
    expect(create).toContain(`az container create --resource-group '<resource-group>' --name agentkubeapp-gateway --image agentkubeapp/gateway:0.2.1 `);
    expect(create).toContain('--os-type Linux --cpu 1 --memory 2 --restart-policy Always');
    expect(create).toContain('--environment-variables AGENTKUBEAPP_URL=https://agentkube.app');
    expect(create).toContain(`--secure-environment-variables "AGENTKUBEAPP_PAIR=\${AGENTKUBEAPP_PAIR:?set AGENTKUBEAPP_PAIR to the pairing code}"`);
    expect(create).not.toMatch(/--ip-address|--ports|--dns-name-label|AGENTKUBEAPP_PREVIEW_LOCAL/);
    expect(create).toContain('--azure-file-volume-share-name agentkubeapp-gateway --azure-file-volume-mount-path /data');
    expect(create).toContain(`--azure-file-volume-account-key "$(az storage account keys list --resource-group '<resource-group>' --account-name '<storage-account>' --query '[0].value' --output tsv)"`);
    expect(a.secrets).toEqual([{ name: 'AGENTKUBEAPP_PAIR', note: expect.stringContaining('secure') }]);
    expect(a.variables).toEqual([{ name: 'AGENTKUBEAPP_URL', value: 'https://agentkube.app' }]);
  });

  it('update: the same name and share, a new image, no code', () => {
    expect(a.update[0]).toBe(DELETE_OLD);
    expect(a.update[1]).toContain(`--image 'agentkubeapp/gateway:<version>' `);
    expect(a.update[1]).toContain('--azure-file-volume-share-name agentkubeapp-gateway');
    expect(a.update[1]).not.toContain('AGENTKUBEAPP_PAIR');
    expect(cloudTargetCommands({ ...base, target: 'aci', image: 'dev', name: 'gw-prod', volume: 'gw-prod-data' }).update[1]).toMatch(/--name gw-prod --image 'agentkubeapp\/gateway:<version>-dev' .*--azure-file-volume-share-name gw-prod-data/);
  });

  it('the notes: weaker isolation (not sealed), no inbound, Azure Files and root, /data must persist; the guide', () => {
    expect(a.isolation).toBe('weak');
    expect(a.notes).toEqual([words('install.sandbox.aci', 'console'), words('install.noInbound', 'console'), words('install.risk.azureFiles', 'console'), words('install.risk.data', 'console')]);
    expect(a.notes[2]).toContain('root');
    expect(a.notes[2]).toContain('1001');
    expect(a.notes[3]).toContain('/data');
    expect(a.guide).toBe(CLOUD_TARGET_GUIDES.aci);
    expect(a.lead).toBe(words('install.lead.aci', 'console'));
    expect(a.lead).toContain('asks for the pairing code');
  });

  it('files: the install and update scripts (bash), with the lead and notes as comments', () => {
    expect(a.files.map((f) => f.path)).toEqual(['gateway-aci.sh', 'gateway-aci-update.sh']);
    expect(a.files[0].content.split('\n')[0]).toBe('#!/usr/bin/env bash');
    expect(a.files[0].content).toContain(`# ${a.lead}`);
    expect(a.files[0].content).toContain(`${ASK}\n`);
    expect(a.files[0].content).toContain(create);
    expect(a.files[1].content).toContain(a.update[1]);
    expect(a.files[1].content).not.toContain('Pairing code');
  });
});

describe('Google Cloud Run', () => {
  const r = cloudTargetCommands({ ...base, target: 'cloudrun', image: 'dev' });
  const deploy = r.commands[r.commands.length - 1];
  const sa = 'agentkubeapp-gateway@<project-id>.iam.gserviceaccount.com';

  it('the gateway\'s own service account, IAM enabled; the secret, the bucket and the account created only when missing', () => {
    expect(r.commands[2]).toBe('gcloud services enable run.googleapis.com secretmanager.googleapis.com storage.googleapis.com iam.googleapis.com');
    expect(r.commands[3]).toBe(`gcloud iam service-accounts describe '${sa}' >/dev/null 2>&1 || gcloud iam service-accounts create agentkubeapp-gateway --display-name 'AgentKube gateway'`);
    expect(r.commands[4]).toBe('gcloud secrets describe agentkubeapp-gateway-pair >/dev/null 2>&1 || gcloud secrets create agentkubeapp-gateway-pair --replication-policy automatic');
    // a new version for each code (a re-pair is the same steps), the code checked before the pipe, the version kept
    expect(r.commands[5]).toBe(`: ${GUARD} && PAIR_VERSION=$(printf '%s' "$AGENTKUBEAPP_PAIR" | gcloud secrets versions add agentkubeapp-gateway-pair --data-file=- '--format=value(name)') && PAIR_VERSION=\${PAIR_VERSION##*/}`);
    // the bindings right after the account is created are tried again a few times
    expect(r.commands[6]).toBe(`for i in 1 2 3 4 5; do gcloud secrets add-iam-policy-binding agentkubeapp-gateway-pair --member 'serviceAccount:${sa}' --role roles/secretmanager.secretAccessor && break; [ "$i" -lt 5 ] || false; sleep 10; done`);
    expect(r.commands[8]).toMatch(/^for i in 1 2 3 4 5; do gcloud storage buckets add-iam-policy-binding /);
    expect(r.commands.some((c) => c.startsWith(`gcloud storage buckets describe 'gs://<bucket>' >/dev/null 2>&1 || gcloud storage buckets create 'gs://<bucket>'`))).toBe(true);
    expect(cloudTargetCommands({ ...base, target: 'cloudrun', name: 'gw' }).commands[3]).toContain('gcloud iam service-accounts create gw-gateway ');
  });

  it('a worker pool: pinned tag from Docker Hub, 1 vCPU / 2 GiB, one instance, the code from Secret Manager, /data on a bucket as 1001', () => {
    expect(deploy).toMatch(/^gcloud run worker-pools deploy agentkubeapp-gateway --region '<region>' --image docker\.io\/agentkubeapp\/gateway:0\.2\.1-dev /);
    expect(deploy).toContain(`--service-account '${sa}' --cpu 1 --memory 2Gi --instances 1`);
    expect(deploy).toContain('--set-env-vars AGENTKUBEAPP_URL=https://agentkube.app');
    // the version just added, pinned: a re-pair always makes a new revision
    expect(deploy).toContain(`--set-secrets "AGENTKUBEAPP_PAIR=agentkubeapp-gateway-pair:\${PAIR_VERSION:?run the secrets versions add command first}"`);
    expect(deploy).not.toContain(':latest');
    expect(deploy).toContain(`--add-volume 'name=data,type=cloud-storage,bucket=<bucket>,mount-options=uid=1001;gid=0' --add-volume-mount volume=data,mount-path=/data`);
    expect(deploy).not.toMatch(/services|--port|AGENTKUBEAPP_PREVIEW_LOCAL/);
  });

  it('update: the same pool with a new image', () => {
    expect(r.update).toEqual([`gcloud run worker-pools deploy agentkubeapp-gateway --region '<region>' --image 'docker.io/agentkubeapp/gateway:<version>-dev'`]);
  });

  it('the notes: the sandbox is not promised sealed; /data must persist; no Azure note', () => {
    expect(r.isolation).toBe('unknown');
    expect(r.notes).toEqual([words('install.sandbox.cloudrun', 'console'), words('install.noInbound', 'console'), words('install.risk.data', 'console')]);
    expect(r.guide).toBe('docs/guides/google-cloud-run.md');
    expect(r.files.map((f) => f.path)).toEqual(['gateway-cloudrun.sh', 'gateway-cloudrun-update.sh']);
  });

  it('the text the CLI prints: the lead, the commands, the update, the notes, the guide', () => {
    const t = cloudTargetText(r);
    expect(t.split('\n')[0]).toBe(r.lead);
    expect(t).toContain(`  ${deploy}`);
    expect(t).toContain(`${words('install.updateLead', 'cli')}\n  ${r.update[0]}`);
    expect(t).toContain(words('install.guide', 'cli', { guide: 'docs/guides/google-cloud-run.md' }));
  });
});
