// Builds containers/gateway/seccomp.json (F5, option C): Docker's default seccomp profile (docker-default.json, copied
// unchanged from moby, see README.md) plus the few rules bubblewrap needs to make a conversation's sandbox. Run it in a
// throwaway container from the repository root after refreshing docker-default.json:
//   docker run --rm -v "$PWD/containers/gateway:/w" -w /w node:24-alpine node seccomp/make.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const profile = JSON.parse(readFileSync(path.join(HERE, 'docker-default.json'), 'utf8'));

// CLONE_NEWUSER. Namespaces may be made only together with a new user namespace, the unprivileged way bubblewrap makes
// them; Docker's default still refuses every other namespace flag (its own clone rule, kept as it is).
const NEWUSER = 0x10000000;
const withNewUser = (index) => [{ index, value: NEWUSER, valueTwo: NEWUSER, op: 'SCMP_CMP_MASKED_EQ' }];
const extra = [
  { names: ['clone'], action: 'SCMP_ACT_ALLOW', args: withNewUser(0), comment: 'agentkubeapp: bubblewrap makes the sandbox\'s namespaces with a new user namespace', excludes: { arches: ['s390', 's390x'] } },
  { names: ['clone'], action: 'SCMP_ACT_ALLOW', args: withNewUser(1), comment: 'agentkubeapp: the same, s390 parameter ordering', includes: { arches: ['s390', 's390x'] } },
  { names: ['unshare'], action: 'SCMP_ACT_ALLOW', args: withNewUser(0), comment: 'agentkubeapp: unshare only together with a new user namespace' },
  // The kernel allows these only with CAP_SYS_ADMIN in the user namespace that owns the mount namespace: inside the
  // sandbox's own namespaces, never on the container's mounts (the gateway runs without CAP_SYS_ADMIN).
  { names: ['mount', 'umount2', 'pivot_root'], action: 'SCMP_ACT_ALLOW', comment: 'agentkubeapp: bubblewrap builds the sandbox\'s file system in its own mount namespace' },
];
profile.syscalls.push(...extra);
writeFileSync(path.join(HERE, '..', 'seccomp.json'), JSON.stringify(profile, null, '\t') + '\n');
console.log(`seccomp.json: Docker default (${profile.syscalls.length - extra.length} rules) + ${extra.length} agentkube rules`);
