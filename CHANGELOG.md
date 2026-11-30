# Changelog

Release notes are prepended here by `npm run prepare-release` on each publish to npm.

## v0.2.1

- LocalNet `start` and `teardown` load cn-quickstart's `resource-constraints.yaml` by default
  (canton 4g, splice 3g, postgres 2g, JVM `-Xmx2560m`), matching upstream `RESOURCE_CONSTRAINTS_ENABLED`.
  Opt out with `CANTON_LOCALNET_RESOURCE_CONSTRAINTS=false`.
- Optional `CANTON_LOCALNET_COMPOSE_OVERRIDE` appends a final compose file for consumer-specific
  tightening without a new release.

## v0.2.0 upgrade notes (breaking LocalNet pins)

LocalNet now matches Canton Network MainNet after the December 2026 upgrades:

| Pin                     | Before (0.1.x)                             | v0.2.0                                     |
| ----------------------- | ------------------------------------------ | ------------------------------------------ |
| Splice images           | `0.6.14`                                   | `0.10.3`                                   |
| Canton protocol version | `35`                                       | `37`                                       |
| cn-quickstart ref       | `2f4edfc17621a7dfb6d44357050c22f4b3914c89` | `2cf01ceff42ce32d26c692170e3253a2bfd48f12` |
| PQS image               | `localnet_scribe_version` = `0.6.14`       | `localnet_pqs_version` = `3.7.4`           |

- `start` installs Splice's own LocalNet compose module for the pinned Splice tag; see
  [COMPATIBILITY.md](./COMPATIBILITY.md#localnet-compose-module). Opt out with
  `CANTON_LOCALNET_MODULE_SOURCE=quickstart`.
- Splice `0.10` enforces Token Standard rules MainNet enforces, e.g. transfers and allocations
  whose `requestedAt` is more than 24h old are rejected. Tests that backdate `requestedAt` fail.
- Protocol version `35` is not supported by Canton `3.7`; remove any
  `CANTON_LOCALNET_PROTOCOL_VERSION=35` override.
- Remove `CANTON_LOCALNET_SPLICE_VERSION` / `CANTON_LOCALNET_SCRIBE_VERSION` overrides in
  consumer CI; read the pins with `canton-dev-tools pins` or
  `@fairmint/canton-dev-tools/localnet` instead.
- `package.json#config.localnet_scribe_version` is replaced by `localnet_pqs_version`;
  `CANTON_LOCALNET_SCRIBE_VERSION` still works as an alias for `CANTON_LOCALNET_PQS_VERSION`.
- Local machines: run `teardown` and remove the `localnet_postgres` and
  `localnet_domain-upgrade-dump` volumes before the first start (Postgres moves to 18).
