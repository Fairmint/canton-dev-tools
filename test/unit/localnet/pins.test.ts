import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';

import { LOCALNET_PINS, localnetPinsToEnv, readLocalnetPins } from '../../../src/localnet';

const PACKAGE_JSON = JSON.parse(
  readFileSync(resolve(__dirname, '../../../package.json'), 'utf8')
) as { config: Record<string, string> };

describe('LocalNet pins', (): void => {
  it('exposes package.json#config as LOCALNET_PINS', (): void => {
    expect(LOCALNET_PINS).toEqual({
      quickstartRef: PACKAGE_JSON.config['localnet_quickstart_ref'],
      spliceVersion: PACKAGE_JSON.config['localnet_splice_version'],
      pqsVersion: PACKAGE_JSON.config['localnet_pqs_version'],
      protocolVersion: PACKAGE_JSON.config['localnet_protocol_version'],
    });
    expect(Object.isFrozen(LOCALNET_PINS)).toBe(true);
  });

  it('maps pins to the CLI environment variables', (): void => {
    expect(
      localnetPinsToEnv({
        quickstartRef: 'abc',
        spliceVersion: '1.2.3',
        pqsVersion: '4.5.6',
        protocolVersion: '99',
      })
    ).toEqual({
      CANTON_LOCALNET_QUICKSTART_REF: 'abc',
      CANTON_LOCALNET_SPLICE_VERSION: '1.2.3',
      CANTON_LOCALNET_PQS_VERSION: '4.5.6',
      CANTON_LOCALNET_PROTOCOL_VERSION: '99',
    });
  });

  it('rejects a package.json without the full pin set', (): void => {
    const dir = mkdtempSync(resolve(tmpdir(), 'canton-dev-tools-pins-'));
    const packageJsonPath = resolve(dir, 'package.json');
    writeFileSync(
      packageJsonPath,
      JSON.stringify({ config: { localnet_splice_version: '1.0.0' } })
    );
    try {
      expect(() => readLocalnetPins(packageJsonPath)).toThrow(/localnet_pqs_version/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
