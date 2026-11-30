# LocalNet Compatibility Pins

`@fairmint/canton-dev-tools` is the **central owner** of the shared Canton LocalNet pin set.

For CLI usage, prerequisites, consumer wiring, and ready endpoints, see the [README LocalNet section](./README.md#localnet).

Consumers should prefer this package's CLI defaults in `bin/canton-dev-tools` (kept in sync with
`package.json#config` by `pack:check`) instead of maintaining divergent pins in individual SDKs.
`npm run localnet*` delegates to the binary, which applies the four pins and oauth2 auth as
defaults while preserving caller environment overrides.

| Pin                     | Config key                  | Current value                              |
| ----------------------- | --------------------------- | ------------------------------------------ |
| cn-quickstart git ref   | `localnet_quickstart_ref`   | `2cf01ceff42ce32d26c692170e3253a2bfd48f12` |
| Splice release          | `localnet_splice_version`   | `0.10.3`                                   |
| PQS image tag           | `localnet_pqs_version`      | `3.7.4`                                    |
| Canton protocol version | `localnet_protocol_version` | `37`                                       |

These target Canton Network MainNet from mid-December 2026: Splice `0.10.3` (bundles Canton
`3.7.4`; MainNet rollout scheduled for 2026-12-07) and protocol version `37` (adopted at the
network upgrade scheduled for 2026-12-12). PQS `3.7.4` is the Participant Query Store release for
Canton `3.7.4`. Splice `0.10.4` is released but not yet on MainNet; it removes Scan endpoints
MainNet still serves and adds a Scan migration that cannot be downgraded, so bump to it when
MainNet does.

## Reading the pins from a consumer

Do not copy these values into consumer repos. Read them from the installed package instead:

- CLI: `npx canton-dev-tools pins` prints `CANTON_LOCALNET_*=<value>` lines (append to
  `$GITHUB_ENV`, or `source` them); `npx canton-dev-tools pins --json` prints
  `{"quickstartRef","spliceVersion","pqsVersion","protocolVersion"}`.
- TypeScript: `import { LOCALNET_PINS } from '@fairmint/canton-dev-tools/localnet'`.

`pins` reports effective values, so it reflects any `CANTON_LOCALNET_*` override the caller set.

## What each pin owns

| Pin                         | Owns                                                                                                        |
| --------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `localnet_quickstart_ref`   | cn-quickstart tree: Keycloak module, `.env` defaults, Makefile, and the app modules used by full starts.    |
| `localnet_splice_version`   | `canton` / `splice-app` / web UI image tags **and** the Splice LocalNet compose module (same git tag).      |
| `localnet_pqs_version`      | `PQS_VERSION` written into cn-quickstart's `.env` (PQS only runs in full, non-infra-only starts).           |
| `localnet_protocol_version` | `CANTON_PROTOCOL_VERSION` passed to the SV app, which bootstraps the LocalNet synchronizer at that version. |

cn-quickstart's checked-in `.env` may still say an older `SPLICE_VERSION` (`0.9.4` at the pinned
ref); the CLI **overrides** it with `localnet_splice_version`.

## LocalNet compose module

cn-quickstart's `docker/modules/localnet` is a copy of Splice's `cluster/compose/localnet` and
lags Splice releases. Splice validates its config strictly at startup, so a module written for an
older release fails on newer images (on `0.10.x`, for example, `participant-client.admin-api`
must use `client-config` / `auth-config` and the SV app requires `onboarding-snapshots.directory`).

`start` therefore installs Splice's own module for the pinned Splice tag:

1. Sparse-fetches `cluster/compose/localnet` from `CANTON_LOCALNET_SPLICE_REPO`
   (default `https://github.com/canton-network/splice.git`) at tag `localnet_splice_version`.
2. Replaces `<quickstart>/docker/modules/localnet` with it and records the version in
   `.canton-dev-tools-splice-version` (re-fetched only when the Splice version changes).
3. Adapts cn-quickstart's Keycloak overlay: adds the participant admin API `auth-config` the
   Splice validator config requires, and pins `nginx-keycloak` to `nginx:1.27.0` (Splice pins
   `NGINX_VERSION` to an `nginx-unprivileged` digest).

Set `CANTON_LOCALNET_MODULE_SOURCE=quickstart` to keep cn-quickstart's own module (for example,
when pinning an older Splice release that cn-quickstart's module still supports). This must be set
on the first start of a checkout: once the Splice module is installed, `start` fails with
`CANTON_LOCALNET_MODULE_SOURCE=quickstart` rather than mixing modules, so point
`CANTON_LOCALNET_CACHE_DIR` at an empty directory to switch.

## Upgrading an existing LocalNet

Data from a LocalNet started on another Splice release is not reusable, and Splice `0.10.x`
moves Postgres to 18 (different data directory layout). Before the first start on new pins:

```bash
npx canton-dev-tools teardown
docker volume rm localnet_postgres localnet_domain-upgrade-dump
```

CI runners start from a clean Docker state and need no action.

## Auth mode

| Mode            | When to use                                                                  |
| --------------- | ---------------------------------------------------------------------------- |
| `oauth2`        | **Package default** for `npm run localnet*` and bare CLI / `npx` invocations |
| `shared-secret` | **Consumer CI** that signs HS256 JWTs (e.g. `@fairmint/canton-fairmint-sdk`) |

Override with `CANTON_LOCALNET_AUTH_MODE=shared-secret` in consumer packages. Do not change the
package default to shared-secret without coordinating Keycloak / OAuth2 LocalNet smoke coverage.

## Override env vars

These remain supported for one-off local experiments:

- `CANTON_LOCALNET_QUICKSTART_REF`
- `CANTON_LOCALNET_SPLICE_VERSION`
- `CANTON_LOCALNET_PQS_VERSION` (`CANTON_LOCALNET_SCRIBE_VERSION` is accepted as a deprecated alias)
- `CANTON_LOCALNET_PROTOCOL_VERSION`
- `CANTON_LOCALNET_MODULE_SOURCE` (`splice` or `quickstart`)
- `CANTON_LOCALNET_SPLICE_REPO`
- `CANTON_LOCALNET_QUICKSTART_DIR`
- `CANTON_LOCALNET_CACHE_DIR`
- `CANTON_LOCALNET_AUTH_MODE`
- `CANTON_LOCALNET_INFRA_ONLY`
- `CANTON_LOCALNET_RESOURCE_CONSTRAINTS` (default `true`; loads cn-quickstart `resource-constraints.yaml` for LocalNet and Keycloak in oauth2 mode)
- `CANTON_LOCALNET_COMPOSE_OVERRIDE` (optional path appended last to the compose command)

Changing the default pins is a breaking compatibility change for shared LocalNet CI and should be reviewed with downstream consumers.

SDK package-boundary ownership (what ships in publish tarballs vs CI-only fixtures) is tracked via consumer package updates.
