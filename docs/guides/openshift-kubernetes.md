# OpenShift and Kubernetes

About 5 minutes to run the connector in a cluster. The same rules apply to the enterprise runtime image.

**On this page**

- [Arbitrary user ids (OpenShift)](#arbitrary-user-ids-openshift)
- [Deployment](#deployment)
- [Seccomp profile](#seccomp-profile)
- [Secrets](#secrets)
- [Related](#related)

## Arbitrary user ids (OpenShift)

The images never need root. Everything they write belongs to **group 0** with group write (folders `0770`). OpenShift
starts containers as a random user id in group 0, and the images run that way with no changes to the image. Rootless
Podman works the same way.

> **Note**
> The sandbox helper needs `allowPrivilegeEscalation: true` (below). If your security context constraint forbids it,
> tool runs cannot switch to their own user. Check with your cluster admin which constraint the namespace uses.

## Deployment

```yaml
apiVersion: apps/v1
kind: Deployment
metadata: { name: agentkubeapp-connector }
spec:
  replicas: 1
  selector: { matchLabels: { app: agentkubeapp-connector } }
  template:
    metadata: { labels: { app: agentkubeapp-connector } }
    spec:
      securityContext:
        runAsNonRoot: true
      containers:
        - name: connector
          image: agentkubeapp/connector
          env:
            - name: AGENTKUBEAPP_PAIR
              valueFrom: { secretKeyRef: { name: agentkubeapp-pairing, key: code, optional: true } }
          volumeMounts: [{ name: data, mountPath: /data }]
      volumes:
        - name: data
          persistentVolumeClaim: { claimName: agentkubeapp-connector }
```

Run **one** replica per pairing: the identity lives in the `/data` volume. No Service or Ingress is needed; the
connector only connects out.

## Seccomp profile

For the sealed sandbox, copy `agentkube-seccomp.json` to the kubelet's seccomp folder on each node
(`/var/lib/kubelet/seccomp/` by default, or use the Security Profiles Operator), then add:

```yaml
      securityContext:
        runAsNonRoot: true
        seccompProfile:
          type: Localhost
          localhostProfile: agentkube-seccomp.json
      containers:
        - name: connector
          securityContext: { allowPrivilegeEscalation: true }
```

`allowPrivilegeEscalation` must stay true: the small helper that switches tool runs to the `tools` user holds the
setuid and setgid file capabilities, and nothing else. Without the profile the gateway runs in weak mode. On clusters
that block user namespaces it stays in weak mode. gVisor and sysbox: see [`connector/sandbox.md`](../connector/sandbox.md).

## Secrets

- Pairing code: a Kubernetes Secret, as above. Remove it after the first start if you like.
- Runtime image: mount the runtime's private key and session secret read-only from your secret store (for example the
  Secrets Store CSI driver) and point `AGENTKUBEAPP_SECRETS_DIR` at the mount. It must not be inside `/data` or
  `/var/lib/agentkubeapp`. See [Keys and secrets](keys-and-secrets.md).

## Related

- [Container types](../concepts/container-types.md)
- [Self-hosted and air-gapped](self-hosted.md)
