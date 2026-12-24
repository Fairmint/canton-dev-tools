# @fairmint/canton-dev-tools

Shared Canton LocalNet CLI, DAML package tooling, and integration-test helpers for Canton LocalNet consumers.

This package owns the versioned LocalNet lifecycle (start, readiness, diagnostics, teardown), reusable TypeScript helpers used by Canton integration tests, and shared DAML multi-package scripts (prepare-build, DAR policy, Splice DAR sync). Introduced to own the shared LocalNet lifecycle.

## Docs

Canonical documentation lives in this repository:

- [LocalNet](#localnet) — CLI, prerequisites, consumer setup, and ready endpoints
- [COMPATIBILITY.md](./COMPATIBILITY.md) — pinned Quickstart / Splice / PQS / protocol versions and auth defaults
- [DAML package CLI](#daml-package-cli) — multi-package build, DAR policy, and Splice DAR sync
- [TypeScript helpers](#typescript-helpers) — `@fairmint/canton-dev-tools/testing`

Implementation: [`bin/canton-dev-tools`](./bin/canton-dev-tools) and [`scripts/localnet-cloud.sh`](./scripts/localnet-cloud.sh). CI smoke: [`.github/workflows/localnet-smoke.yml`](./.github/workflows/localnet-smoke.yml).

## Install

```bash
npm install -D @fairmint/canton-dev-tools
```

Peer dependency: `@fairmint/canton-node-sdk` (for TypeScript helpers).

## LocalNet

This package owns the shared Canton LocalNet lifecycle. The CLI wraps [Canton Network Quickstart](https://docs.canton.network/appdev/quickstart) with pinned versions from [COMPATIBILITY.md](./COMPATIBILITY.md).

### Prerequisites

- Docker and Compose v2
- First start pulls images and bootstraps Splice (~10–15 minutes on a cold cache)
- Host aliases `scan.localhost`, `sv.localhost`, and `wallet.localhost` (the CLI adds them with passwordless `sudo` when available; otherwise add manually)

`start` writes cn-quickstart's `.env.local` profile itself (the same keys `make setup` would write) instead of running `make setup`, so the default infra-only start needs no Java or Gradle and downloads nothing from Gradle or Maven registries. Full (non-infra-only) starts still build cn-quickstart with Gradle.

In npm consumer packages the CLI fetches [cn-quickstart](https://github.com/digital-asset/cn-quickstart) at the pinned ref into `~/.cache/fairmint/canton-localnet` (override with `CANTON_LOCALNET_CACHE_DIR` / `CANTON_LOCALNET_QUICKSTART_DIR`). In a git checkout with `libs/cn-quickstart`, submodule init is used instead.

`start` then replaces cn-quickstart's `docker/modules/localnet` with the LocalNet compose module
Splice ships at the pinned Splice tag (`cluster/compose/localnet` in
[canton-network/splice](https://github.com/canton-network/splice)), so the compose config always
matches the images. See [COMPATIBILITY.md](./COMPATIBILITY.md#localnet-compose-module) for why and
how to opt out.

By default, `start` and `teardown` also pass cn-quickstart's `resource-constraints.yaml` so Canton,
Splice, and LocalNet Postgres run with fixed memory ceilings independent of host size (same as
upstream `RESOURCE_CONSTRAINTS_ENABLED`). Set `CANTON_LOCALNET_RESOURCE_CONSTRAINTS=false` to opt
out. Use `CANTON_LOCALNET_COMPOSE_OVERRIDE` to append a final compose file for tighter caps without
a new package release.

### CLI

```bash
npx canton-dev-tools start
npx canton-dev-tools readiness
npx canton-dev-tools diagnostics
npx canton-dev-tools teardown
npx canton-dev-tools pins          # CANTON_LOCALNET_*=... lines; --json for JSON
```

Auth defaults to **oauth2** (Keycloak). Consumer CI that signs HS256 JWTs should set `CANTON_LOCALNET_AUTH_MODE=shared-secret` (see [COMPATIBILITY.md](./COMPATIBILITY.md)).

### Scripts in this repo

```bash
npm run localnet:start
npm run localnet:readiness
npm run localnet:diagnostics
npm run localnet:teardown
npm run localnet:cip56-transfer   # Splice TestTokenV2 CIP-56 / CIP-112 smoke
```

### Wire up a consumer package

Expose `localnet:*` scripts that delegate to the binary. Shared-secret auth is typical for CI:

```json
{
  "scripts": {
    "localnet": "CANTON_LOCALNET_AUTH_MODE=shared-secret canton-dev-tools",
    "localnet:start": "npm run -s localnet -- start",
    "localnet:readiness": "npm run -s localnet -- readiness",
    "localnet:teardown": "npm run -s localnet -- teardown"
  }
}
```

Prefer Dev Tools pin defaults; only set `CANTON_LOCALNET_*` overrides for intentional experiments.

### Read the pins instead of duplicating them

Consumers that need the Splice version, protocol version, or cn-quickstart ref (for cache keys,
DAR fetches, logs, or a matching `libs/splice` checkout) should read them from this package rather
than keep their own copy:

```bash
# GitHub Actions: export the pins dev-tools will use for this job
npx canton-dev-tools pins >> "$GITHUB_ENV"

# Single value
npx canton-dev-tools pins --json | jq -r .spliceVersion
```

```ts
import { LOCALNET_PINS, localnetPinsToEnv } from '@fairmint/canton-dev-tools/localnet';

LOCALNET_PINS.spliceVersion; // e.g. "0.10.3"
```

`pins` reports the effective values, so caller `CANTON_LOCALNET_*` overrides are reflected.
`@fairmint/canton-dev-tools/localnet` has no peer dependencies.

### Ready endpoints

After `start` / `readiness`:

| Service         | URL                                                   |
| --------------- | ----------------------------------------------------- |
| Ledger JSON API | `http://localhost:3975/v2/version`                    |
| Scan            | `http://scan.localhost:4000/api/scan/v0/dso-party-id` |
| Validator       | `http://localhost:3903/` (200/401)                    |

See `npx canton-dev-tools diagnostics` and [`.github/workflows/localnet-smoke.yml`](./.github/workflows/localnet-smoke.yml) for the CI smoke path.

## DAML package CLI

Run from a DAML multi-package repo root (`multi-package.yaml` + per-package `daml.yaml`). Packages are discovered automatically — no repo-local `packages.ts` required for these commands. Keep consumer-specific PACKAGE_DEFS / generated npm metadata in the consumer when needed.

```bash
npx canton-dev-tools install-dpm-sdks
npx canton-dev-tools prepare-build
npx canton-dev-tools verify-dars
npx canton-dev-tools backup-dar --package PermissionedAssets-v01 --version 0.0.1
npx canton-dev-tools check-dar-version-policy --all
npx canton-dev-tools check-dar-version-policy --extra-policy-paths scripts/codegen,libs/splice
npx canton-dev-tools check-upgrade-compat
npx canton-dev-tools sync-splice-dars
npx canton-dev-tools codegen-js
npx canton-dev-tools bundle-dependencies
npx canton-dev-tools create-root-index
npx canton-dev-tools fix-splice-refs --target lib
npx canton-dev-tools prepare-release --changelog-repo Fairmint/canton-assets
```

#### DAR versions

`backup-dar` and `check-dar-version-policy` accept these candidate versions in `daml.yaml`, where "deployed" is the latest DevNet deployment tag (or a legacy `dars.lock` network marker if there is none):

| Deployed       | Accepted candidate         |
| -------------- | -------------------------- |
| `X.Y.Z`        | `X.Y.(Z+1)` or `X.(Y+1).0` |
| never deployed | `0.0.1` or `0.1.0`         |

The deployed version itself passes only with unchanged bytes. Backed-up versions that were never deployed stay in `dars.lock`; after a DevNet tag they do not move the accepted versions.

Without a DevNet tag, a backed-up, never-deployed version that the base branch's `daml.yaml` already names (above any legacy marker) takes the place of the patch or `0.0.1`: keep that version, or take the minor. `check-upgrade-compat` compares with the highest older backup, so a minor bump must also upgrade an abandoned patch.

A package that is published but never deployed follows [its own rule](#packages-that-are-never-deployed).

`backup-dar` / version-policy / upgrade-compat skip `Test` packages by default. Pass `--package` with the daml.yaml name, source dir, or a fuzzy alias (e.g. `permissionedAssets`).

### `codegen-js` (Phase 1)

Generic DAML → JS bindings steps for packages that declare `codegen.js` in `daml.yaml`:

1. `dpm codegen-js` in each `generated/build/<pkg>` (expects `prepare-build` already done)
2. Stamp generated `package.json` name/version from the repo root
3. Write per-package `index.js` / `index.d.ts`
4. Fix Splice namespace refs on generated `lib/` trees (optional `@fairmint/*` → `__bundled__` rewrite when present)

### Phase 2: `bundle-dependencies` + `create-root-index`

Config-driven stdlib/Splice bundling and merged published `lib/` creation. Driven by
`daml-js-bundle.json` (or `--config` / `package.json` → `cantonDevTools.damlJsBundle`).
**No product package names are hardcoded** in canton-dev-tools — consumers select presets and
describe their root index in JSON.

```bash
npx canton-dev-tools bundle-dependencies [--root <dir>] [--config <path>]
npx canton-dev-tools create-root-index [--root <dir>] [--config <path>]
npx canton-dev-tools fix-splice-refs --target lib
```

Built-in presets (stdlib / Splice only):

| Preset id                     | Bundles                                                                |
| ----------------------------- | ---------------------------------------------------------------------- |
| `da-internal-template`        | `ghc-stdlib-DA-Internal-Template` (always applied)                     |
| `featured-app-v1`             | `splice-api-featured-app-v1`                                           |
| `featured-app-v2`             | `splice-api-featured-app-v2` (only when amulet needs it)               |
| `amulet`                      | `splice-amulet-<pin>`                                                  |
| `da-time-types`               | `daml-stdlib-DA-Time-Types`                                            |
| `da-types`                    | `daml-prim-DA-Types`                                                   |
| `da-set-types`                | `daml-stdlib-DA-Set-Types`                                             |
| `splice-token-v1`             | token burn/mint, metadata, holding, allocation\*, transfer-instruction |
| `splice-token-v2`             | V2 holding, allocation\*, transfer-instruction, transfer-events        |
| `splice-token-standard-utils` | `splice-token-standard-utils-<pin>`                                    |

Pins (optional): `pins.amulet` (default `0.1.19`), `pins.tokenStandardUtils` (default `2.0.0`).

Example `daml-js-bundle.json` (assets-like shape; product names belong in the **consumer** config):

```json
{
  "generatedJsDir": "generated/js",
  "presets": [
    "da-internal-template",
    "featured-app-v1",
    "featured-app-v2",
    "amulet",
    "da-time-types",
    "da-types",
    "da-set-types",
    "splice-token-v1",
    "splice-token-standard-utils"
  ],
  "pins": {
    "amulet": "0.1.19",
    "tokenStandardUtils": "2.0.0"
  },
  "rootIndex": {
    "outputDir": "lib",
    "sourcePackage": { "namePrefix": "PermissionedAssets" },
    "copy": ["DA", "Splice", "__bundled__", "PermissionedAssets"],
    "namespaces": ["PermissionedAssets", "DA", "Splice"],
    "templateConstants": {
      "PERMISSIONED_ASSETS_TEMPLATES": {
        "burnMintFactory": {
          "from": "./PermissionedAssets/BurnMint/module",
          "binding": "PermissionedAssetsBurnMintFactory"
        },
        "burnOffer": {
          "from": "./PermissionedAssets/BurnOffer/module",
          "binding": "BurnOffer"
        },
        "permissionedAsset": {
          "from": "./PermissionedAssets/Holding/module",
          "binding": "PermissionedAsset"
        },
        "frozenPermissionedAsset": {
          "from": "./PermissionedAssets/Holding/module",
          "binding": "FrozenPermissionedAsset"
        }
      }
    },
    "postBundlePresets": [
      "da-time-types",
      "da-types",
      "splice-token-v1",
      "splice-token-standard-utils",
      "da-set-types"
    ]
  }
}
```

Or point at the file from `package.json`:

```json
{
  "cantonDevTools": {
    "damlJsBundle": "./daml-js-bundle.json"
  }
}
```

Library imports:

```ts
import {
  runCodegenJs,
  bundleDependencies,
  createRootIndex,
  fixSpliceRefs,
  resolveDamlJsBundleConfig,
  BUNDLE_PRESET_IDS,
} from '@fairmint/canton-dev-tools/daml';
```

Example consumer scripts:

```json
{
  "scripts": {
    "prepare-build": "canton-dev-tools prepare-build",
    "codegen": "npm run build && canton-dev-tools codegen-js && canton-dev-tools bundle-dependencies && canton-dev-tools create-root-index && canton-dev-tools fix-splice-refs --target lib",
    "prepare-release": "canton-dev-tools prepare-release"
  }
}
```

NFT / CapTable merge hooks stay consumer-local (out of scope for Phase 2).

Optional publish suffixes in root `package.json` (multi-package repos):

```json
{
  "cantonDevTools": {
    "codegenPublishSuffixes": {
      "OpenCapTableReports-v01": "reports",
      "PermissionedAssets-v01": null
    }
  }
}
```

`null` publishes as the root package name. A single codegen package defaults to the root name.

Library imports (Phase 1 helpers):

```ts
import {
  runCodegenJs,
  createPackageIndexes,
  updateGeneratedPackagesFromRoot,
  fixSpliceRefs,
  collapseManifestLines,
  verifyPackageImports,
  applyGeneratedImportRewrites,
} from '@fairmint/canton-dev-tools/daml';
```

### `check-dar-version-policy` extra watch paths

By default, auto-selection only treats package `daml.yaml` / `daml/` sources and `dars/<package>/`
backups (plus lock-entry diffs) as package input changes. Repos such as OCP also need shared
inputs (`scripts/codegen/`, `libs/splice/`) to select packages. Configure extra relative prefixes
with this precedence (first wins):

1. CLI `--extra-policy-paths <csv>` (repeatable; overrides config entirely, including `[]`)
2. `package.json` → `cantonDevTools.darVersionPolicyWatchPaths`
3. repo-root `canton-daml-tooling.json` → `darVersionPolicyWatchPaths`
4. `[]` (no extra watches)

```json
{
  "cantonDevTools": {
    "darVersionPolicyWatchPaths": ["scripts/codegen", "libs/splice"]
  }
}
```

```json
{
  "darVersionPolicyWatchPaths": ["scripts/codegen/", "libs/splice/"]
}
```

Paths must be relative and contained (no `..` / absolute escapes). A change under any configured
prefix selects **all** managed packages for the policy check.

### Packages that are never deployed

The DAR version policy reads from deployment tags which versions are final. A package that is
published but never uploaded to a ledger, such as a Daml Script library, has no tag. Name it in
`package.json`:

```json
{
  "cantonDevTools": {
    "neverDeployedPackages": ["MyTestLibrary-v01"]
  }
}
```

Every version of it that is backed up on the base branch is then final: its DAR may not change, and
the next version is the next patch or minor. `--deployment` refuses the package, and so does the
policy if the package has a deployment tag.

### `sync-splice-dars` config

By default, sync uses the packaged pin at `config/default-splice-dars.json` (Splice
**0.6.14** / commit `398919a5b13479877fd61587003ba7a4ba00091b`, token-standard + amulet DARs).
This codegen DAR pin is independent of the LocalNet runtime pins in
[COMPATIBILITY.md](./COMPATIBILITY.md) and is bumped separately because it changes consumers'
generated code.
Optional overrides, in order:

1. `--config <path>`
2. `CANTON_SPLICE_DARS_CONFIG`
3. repo-root `splice-dars.json` (per-repo pin when it must differ from the shared default)

```json
{
  "spliceRef": "<git-sha-or-tag>",
  "requiredDars": [{ "file": "splice-amulet-0.1.16.dar", "sha256": "..." }],
  "syncAdminProtos": true
}
```

`SPLICE_REF` / `SPLICE_REPO` override the config values.

### Library import

```ts
import {
  prepareBuild,
  discoverManagedPackages,
  runCodegenJs,
} from '@fairmint/canton-dev-tools/daml';
```

## TypeScript helpers

```ts
import {
  buildLocalnetClientConfig,
  getLocalnetParticipantAdminLedgerClient,
  findCreatedContractId,
  buildTransferFactoryTransferCommand,
  SPLICE_TEST_TOKEN_V2_SHA256,
} from '@fairmint/canton-dev-tools/testing';
```

CIP-56 / CIP-112 helpers target the Splice `splice-test-token-v2` reference DAR.

## Publishing

Every push/merge to `main` runs [`.github/workflows/publish.yml`](./.github/workflows/publish.yml), which auto-publishes `@fairmint/canton-dev-tools` to npm via **OIDC Trusted Publishing**.

- **`package.json` version is a floor.** Intentional minor/major bumps: set a version higher than npm's latest before merging; CI publishes that exact version.
- **Routine patches auto-increment** from the higher of npm latest / existing tags.

## Development

```bash
npm install
npm run verify
```

`npm run verify` runs what required CI runs (format and lint in check mode, typecheck, tests, build, `pack:check`) and never autofixes source files. It is not side-effect free: `build` rewrites `dist`, and `pack:check` runs `prepack`, whose `clean` step deletes `dist` and any existing `coverage` reports. Copy `coverage` elsewhere first if you need it. Run it before leaving draft.
