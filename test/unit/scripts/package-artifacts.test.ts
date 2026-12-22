import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const REPO_ROOT = resolve(__dirname, '../../..');

describe('package artifact policy', (): void => {
  it('publishes bin, LocalNet + DAML scripts, and dist/**', (): void => {
    const pkg = JSON.parse(readFileSync(resolve(REPO_ROOT, 'package.json'), 'utf8')) as {
      files: string[];
    };

    expect(pkg.files).toEqual([
      'bin/canton-dev-tools',
      'config/default-splice-dars.json',
      'scripts/localnet-cloud.sh',
      'scripts/install-dpm-sdks.sh',
      'dist/**',
    ]);
  });
});
