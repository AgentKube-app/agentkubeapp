# Contributing

Bug reports, fixes, docs and new tools are welcome. The full guide is [`CONTRIBUTING.md`](../../CONTRIBUTING.md).

**On this page**

- [Quick start](#quick-start)
- [Rules the build enforces](#rules-the-build-enforces)
- [Related](#related)

## Quick start

1. Sign the CLA once: the CLA bot asks on your first pull request. See [Licence and CLA](licence.md).
2. For a larger change, open an issue first.
3. Build and test:

   ```bash
   npm ci
   npm run build      # runs the boundary check first
   npm test
   ```

4. Open a pull request.

## Rules the build enforces

- **Boundary check** (`npm run boundary`): nothing here imports AgentKubeApp's private packages; every `@agentkubeapp/*`
  import is one of this repository's packages.
- **No secrets**: no `.env`, licences, keys, tokens or `.agentkubeapp/` state in commits.
- **Synthetic data only** in examples and tests.
- **Images never run as root.**

## Related

- [Security](security.md)
- [Licence and CLA](licence.md)
