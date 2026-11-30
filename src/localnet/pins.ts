import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/** LocalNet version pins owned by this package (`package.json#config`). */
export interface LocalnetPins {
  /** cn-quickstart git ref that provides compose wiring, Keycloak, and `.env` defaults. */
  quickstartRef: string;
  /** Splice release: image tag for canton / splice-app and the LocalNet compose module tag. */
  spliceVersion: string;
  /** Participant Query Store image tag. */
  pqsVersion: string;
  /** Canton protocol version the LocalNet synchronizer is bootstrapped with. */
  protocolVersion: string;
}

interface PackageJsonWithPins {
  config?: {
    localnet_quickstart_ref?: string;
    localnet_splice_version?: string;
    localnet_pqs_version?: string;
    localnet_protocol_version?: string;
  };
}

/** Same path from `src/localnet` (ts-jest / tsx) and `dist/localnet` (published build). */
const PACKAGE_JSON_PATH = join(__dirname, '..', '..', 'package.json');

/** Read the LocalNet pins from this package's `package.json#config`. */
export function readLocalnetPins(packageJsonPath: string = PACKAGE_JSON_PATH): LocalnetPins {
  const { config } = JSON.parse(readFileSync(packageJsonPath, 'utf8')) as PackageJsonWithPins;
  const quickstartRef = config?.localnet_quickstart_ref;
  const spliceVersion = config?.localnet_splice_version;
  const pqsVersion = config?.localnet_pqs_version;
  const protocolVersion = config?.localnet_protocol_version;

  if (!quickstartRef || !spliceVersion || !pqsVersion || !protocolVersion) {
    throw new Error(
      `${packageJsonPath} config must define localnet_quickstart_ref, localnet_splice_version, ` +
        'localnet_pqs_version, and localnet_protocol_version'
    );
  }

  return { quickstartRef, spliceVersion, pqsVersion, protocolVersion };
}

/** LocalNet pins shipped with this package version. */
export const LOCALNET_PINS: Readonly<LocalnetPins> = Object.freeze(readLocalnetPins());

/** The pins as the `CANTON_LOCALNET_*` variables the `canton-dev-tools` CLI reads. */
export function localnetPinsToEnv(pins: LocalnetPins = LOCALNET_PINS): Record<string, string> {
  return {
    CANTON_LOCALNET_QUICKSTART_REF: pins.quickstartRef,
    CANTON_LOCALNET_SPLICE_VERSION: pins.spliceVersion,
    CANTON_LOCALNET_PQS_VERSION: pins.pqsVersion,
    CANTON_LOCALNET_PROTOCOL_VERSION: pins.protocolVersion,
  };
}
