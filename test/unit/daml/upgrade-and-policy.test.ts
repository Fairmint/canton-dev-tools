import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import {
  backupDar,
  checkDarVersionPolicy,
  checkUpgradeCompatibility,
  normalizeExtraPolicyWatchPaths,
  parseExtraPolicyPathsArg,
  pathMatchesWatchPrefix,
  resolveDarVersionPolicyWatchPaths,
  saveDarsLock,
  selectChangedPackages,
  loadDarsLock,
  discoverManagedPackages,
} from '../../../src/daml';

function sha256(content: string | Buffer): string {
  return createHash('sha256').update(content).digest('hex');
}

function writePackage(rootDir: string, sourceDir: string, name: string, version: string): void {
  mkdirSync(join(rootDir, sourceDir, 'daml'), { recursive: true });
  writeFileSync(
    join(rootDir, sourceDir, 'daml.yaml'),
    `sdk-version: 3.5.2\nname: ${name}\nsource: daml\nversion: ${version}\ndependencies: []\n`
  );
  writeFileSync(join(rootDir, sourceDir, 'daml', 'Main.daml'), 'module Main where\n');
}

function git(rootDir: string, args: string[]): void {
  execFileSync('git', args, { cwd: rootDir, stdio: 'ignore' });
}

describe('checkUpgradeCompatibility', (): void => {
  let rootDir = '';

  beforeEach((): void => {
    rootDir = mkdtempSync(join(tmpdir(), 'canton-dev-tools-upgrade-'));
    writePackage(rootDir, 'PermissionedAssets-v01', 'PermissionedAssets-v01', '0.0.2');
    writeFileSync(join(rootDir, 'multi-package.yaml'), `packages:\n  - PermissionedAssets-v01\n`);
  });

  afterEach((): void => {
    rmSync(rootDir, { recursive: true, force: true });
  });

  /** Asserts that the check fails and logs `reason`. */
  function expectUpgradeFailure(reason: RegExp): void {
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const logSpy = jest.spyOn(console, 'log').mockImplementation(() => undefined);
    try {
      expect(() => checkUpgradeCompatibility({ rootDir })).toThrow(
        /Upgrade compatibility check failed/
      );
      expect(errorSpy.mock.calls.flat().join('\n')).toMatch(reason);
    } finally {
      errorSpy.mockRestore();
      logSpy.mockRestore();
    }
  }

  it('fails when every managed package is skipped for missing built DARs', (): void => {
    expectUpgradeFailure(/no built DAR found/);
  });

  it('fails when only some managed packages are missing built DARs', (): void => {
    writePackage(rootDir, 'Other-v01', 'Other-v01', '0.0.1');
    writeFileSync(
      join(rootDir, 'multi-package.yaml'),
      `packages:\n  - PermissionedAssets-v01\n  - Other-v01\n`
    );
    const built = Buffer.from('other-dar');
    const distDir = join(rootDir, 'generated', 'build', 'Other-v01', '.daml', 'dist');
    mkdirSync(distDir, { recursive: true });
    writeFileSync(join(distDir, 'Other-v01-0.0.1.dar'), built);
    mkdirSync(join(rootDir, 'dars', 'Other-v01', '0.0.1'), { recursive: true });
    writeFileSync(join(rootDir, 'dars', 'Other-v01', '0.0.1', 'Other-v01.dar'), built);
    saveDarsLock(rootDir, {
      version: 1,
      packages: {
        'Other-v01/0.0.1/Other-v01.dar': {
          sha256: sha256(built),
          size: built.length,
          sdkVersion: '3.5.2',
          uploadedAt: '2026-01-01T00:00:00.000Z',
          networks: [],
        },
      },
    });

    expectUpgradeFailure(/PermissionedAssets-v01: no built DAR found/);
  });

  it('rejects non-semver versions in dars.lock when selecting upgrade baselines', (): void => {
    const currentBytes = Buffer.from('current-dar');
    const distDir = join(rootDir, 'generated', 'build', 'PermissionedAssets-v01', '.daml', 'dist');
    mkdirSync(distDir, { recursive: true });
    writeFileSync(join(distDir, 'PermissionedAssets-v01-0.0.2.dar'), currentBytes);
    mkdirSync(join(rootDir, 'dars', 'PermissionedAssets-v01', '0.0.2'), { recursive: true });
    writeFileSync(
      join(rootDir, 'dars', 'PermissionedAssets-v01', '0.0.2', 'PermissionedAssets-v01.dar'),
      currentBytes
    );
    saveDarsLock(rootDir, {
      version: 1,
      packages: {
        'PermissionedAssets-v01/not-a-version/PermissionedAssets-v01.dar': {
          sha256: sha256('x'),
          size: 1,
          sdkVersion: '3.5.2',
          uploadedAt: '2026-01-01T00:00:00.000Z',
          networks: [],
        },
        'PermissionedAssets-v01/0.0.2/PermissionedAssets-v01.dar': {
          sha256: sha256(currentBytes),
          size: currentBytes.length,
          sdkVersion: '3.5.2',
          uploadedAt: '2026-02-01T00:00:00.000Z',
          networks: [],
        },
      },
    });

    expect(() => checkUpgradeCompatibility({ rootDir })).toThrow(/Invalid semver in dars.lock key/);
  });

  it('fails when an older lock baseline is missing on disk instead of treating as first release', (): void => {
    const currentBytes = Buffer.from('current-dar');
    const distDir = join(rootDir, 'generated', 'build', 'PermissionedAssets-v01', '.daml', 'dist');
    mkdirSync(distDir, { recursive: true });
    writeFileSync(join(distDir, 'PermissionedAssets-v01-0.0.2.dar'), currentBytes);

    mkdirSync(join(rootDir, 'dars', 'PermissionedAssets-v01', '0.0.2'), { recursive: true });
    writeFileSync(
      join(rootDir, 'dars', 'PermissionedAssets-v01', '0.0.2', 'PermissionedAssets-v01.dar'),
      currentBytes
    );
    // 0.0.1 is in the lock but absent from dars/.
    saveDarsLock(rootDir, {
      version: 1,
      packages: {
        'PermissionedAssets-v01/0.0.1/PermissionedAssets-v01.dar': {
          sha256: sha256('older-dar'),
          size: 9,
          sdkVersion: '3.5.2',
          uploadedAt: '2026-01-01T00:00:00.000Z',
          networks: [],
        },
        'PermissionedAssets-v01/0.0.2/PermissionedAssets-v01.dar': {
          sha256: sha256(currentBytes),
          size: currentBytes.length,
          sdkVersion: '3.5.2',
          uploadedAt: '2026-02-01T00:00:00.000Z',
          networks: [],
        },
      },
    });

    expectUpgradeFailure(
      /Baseline backup missing on disk: PermissionedAssets-v01\/0\.0\.1\/PermissionedAssets-v01\.dar/
    );
  });

  it('fails when the committed current backup exists but does not match dars.lock', (): void => {
    const buildBytes = Buffer.from('build-dar');
    const corruptBackup = Buffer.from('corrupt-backup-bytes');
    const distDir = join(rootDir, 'generated', 'build', 'PermissionedAssets-v01', '.daml', 'dist');
    mkdirSync(distDir, { recursive: true });
    writeFileSync(join(distDir, 'PermissionedAssets-v01-0.0.2.dar'), buildBytes);
    mkdirSync(join(rootDir, 'dars', 'PermissionedAssets-v01', '0.0.2'), { recursive: true });
    writeFileSync(
      join(rootDir, 'dars', 'PermissionedAssets-v01', '0.0.2', 'PermissionedAssets-v01.dar'),
      corruptBackup
    );
    saveDarsLock(rootDir, {
      version: 1,
      packages: {
        'PermissionedAssets-v01/0.0.2/PermissionedAssets-v01.dar': {
          sha256: sha256(buildBytes),
          size: buildBytes.length,
          sdkVersion: '3.5.2',
          uploadedAt: '2026-02-01T00:00:00.000Z',
          networks: [],
        },
      },
    });

    expectUpgradeFailure(/Baseline backup failed integrity check/);
  });
});

describe('checkDarVersionPolicy --package', (): void => {
  let rootDir = '';

  beforeEach((): void => {
    rootDir = mkdtempSync(join(tmpdir(), 'canton-dev-tools-policy-'));
    writePackage(rootDir, 'PermissionedAssets-v01', 'PermissionedAssets-v01', '0.0.1');
    writeFileSync(join(rootDir, 'multi-package.yaml'), `packages:\n  - PermissionedAssets-v01\n`);
    mkdirSync(join(rootDir, 'dars'), { recursive: true });
    saveDarsLock(rootDir, { version: 1, packages: {} });

    git(rootDir, ['init']);
    git(rootDir, ['config', 'user.email', 'test@example.com']);
    git(rootDir, ['config', 'user.name', 'Test']);
    git(rootDir, ['add', '.']);
    git(rootDir, ['commit', '-m', 'init']);
  });

  afterEach((): void => {
    rmSync(rootDir, { recursive: true, force: true });
  });

  it('honors --package outside deployment mode instead of silently using changed detection', (): void => {
    // Nothing changed, so without --package no package is selected.
    expect(() => checkDarVersionPolicy({ rootDir, base: 'HEAD' })).not.toThrow();

    expect(() =>
      checkDarVersionPolicy({ rootDir, base: 'HEAD', packageKey: 'PermissionedAssets-v01' })
    ).toThrow(/Current package is not backed up/);
  });

  it('rejects unknown --package values', (): void => {
    expect(() =>
      checkDarVersionPolicy({ rootDir, base: 'HEAD', packageKey: 'does-not-exist' })
    ).toThrow(/Unknown package/);
  });

  it('rejects daml.yaml versions that are not strict semver before building lock paths', (): void => {
    writeFileSync(
      join(rootDir, 'PermissionedAssets-v01', 'daml.yaml'),
      `sdk-version: 3.5.2\nname: PermissionedAssets-v01\nsource: daml\nversion: ../escape\ndependencies: []\n`
    );
    expect(() =>
      checkDarVersionPolicy({ rootDir, base: 'HEAD', packageKey: 'PermissionedAssets-v01' })
    ).toThrow(/invalid version/);
  });
});

describe('dar version policy minor bump', (): void => {
  const name = 'PermissionedAssets-v01';
  let rootDir = '';

  function buildAndBackUp(version: string): void {
    writePackage(rootDir, name, name, version);
    const distDir = join(rootDir, 'generated', 'build', name, '.daml', 'dist');
    mkdirSync(distDir, { recursive: true });
    writeFileSync(join(distDir, `${name}-${version}.dar`), `dar-${version}`);
    backupDar({ rootDir, packageArg: name, version, baseRef: 'main' });
  }

  function commit(message: string): void {
    git(rootDir, ['add', '.']);
    git(rootDir, ['commit', '-m', message]);
  }

  beforeEach((): void => {
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    rootDir = mkdtempSync(join(tmpdir(), 'canton-dev-tools-policy-minor-'));
    writeFileSync(join(rootDir, 'multi-package.yaml'), `packages:\n  - ${name}\n`);
    mkdirSync(join(rootDir, 'dars'), { recursive: true });
    saveDarsLock(rootDir, { version: 1, packages: {} });
    writePackage(rootDir, name, name, '0.0.1');
    git(rootDir, ['init']);
    git(rootDir, ['config', 'user.email', 'test@example.com']);
    git(rootDir, ['config', 'user.name', 'Test']);
    commit('init');
    git(rootDir, ['branch', '-M', 'main']);
  });

  afterEach((): void => {
    jest.restoreAllMocks();
    rmSync(rootDir, { recursive: true, force: true });
  });

  it('accepts a minor bump past a backed-up version that was never deployed', (): void => {
    for (const version of ['0.0.1', '0.0.2']) {
      buildAndBackUp(version);
      commit(version);
      git(rootDir, ['tag', '-a', `dar-deploy/devnet/${name}/v${version}`, '-m', version]);
    }
    buildAndBackUp('0.0.3');
    commit('0.0.3, not deployed');

    git(rootDir, ['checkout', '-b', 'minor']);
    buildAndBackUp('0.1.0');
    commit('0.1.0');

    expect(() => checkDarVersionPolicy({ rootDir, base: 'main' })).not.toThrow();
    expect(() => checkDarVersionPolicy({ rootDir, base: 'main', all: true })).not.toThrow();
    git(rootDir, ['update-ref', 'refs/remotes/origin/main', 'main']);
    expect(() =>
      checkDarVersionPolicy({ rootDir, deployment: 'devnet', packageKey: name })
    ).not.toThrow();
    expect(Object.keys(loadDarsLock(rootDir).packages)).toContain(`${name}/0.0.3/${name}.dar`);
    expect((): void => buildAndBackUp('0.2.0')).toThrow(/Expected 0\.0\.3 or 0\.1\.0/);
  });

  it('accepts 0.1.0 as the first version of a package', (): void => {
    buildAndBackUp('0.1.0');
    commit('0.1.0');
    expect(() => checkDarVersionPolicy({ rootDir, base: 'HEAD~1' })).not.toThrow();
  });
});

describe('dar version policy for packages that are never deployed', (): void => {
  const name = 'TestLibrary-v01';
  let rootDir = '';

  function configure(neverDeployedPackages: unknown): void {
    writeFileSync(
      join(rootDir, 'package.json'),
      JSON.stringify({ cantonDevTools: { neverDeployedPackages } })
    );
  }

  function buildAndBackUp(version: string, contents = `dar-${version}`): void {
    writePackage(rootDir, name, name, version);
    const distDir = join(rootDir, 'generated', 'build', name, '.daml', 'dist');
    mkdirSync(distDir, { recursive: true });
    writeFileSync(join(distDir, `${name}-${version}.dar`), contents);
    backupDar({ rootDir, packageArg: name, version, baseRef: 'main' });
  }

  function commit(message: string): void {
    git(rootDir, ['add', '.']);
    git(rootDir, ['commit', '-m', message]);
  }

  const check = (): void => checkDarVersionPolicy({ rootDir, base: 'main', packageKey: name });

  beforeEach((): void => {
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    rootDir = mkdtempSync(join(tmpdir(), 'canton-dev-tools-policy-never-'));
    writeFileSync(join(rootDir, 'multi-package.yaml'), `packages:\n  - ${name}\n`);
    mkdirSync(join(rootDir, 'dars'), { recursive: true });
    saveDarsLock(rootDir, { version: 1, packages: {} });
    writePackage(rootDir, name, name, '0.1.0');
    configure([name]);
    git(rootDir, ['init']);
    git(rootDir, ['config', 'user.email', 'test@example.com']);
    git(rootDir, ['config', 'user.name', 'Test']);
    commit('init');
    git(rootDir, ['branch', '-M', 'main']);
    buildAndBackUp('0.1.0');
    commit('0.1.0');
    git(rootDir, ['checkout', '-b', 'next']);
  });

  afterEach((): void => {
    jest.restoreAllMocks();
    rmSync(rootDir, { recursive: true, force: true });
  });

  it.each(['0.1.1', '0.2.0'])('accepts %s after 0.1.0 on the base branch', (version): void => {
    buildAndBackUp(version);
    expect(check).not.toThrow();
  });

  it('lets a version that is not on the base branch change its bytes', (): void => {
    buildAndBackUp('0.2.0');
    buildAndBackUp('0.2.0', 'rebuilt');
    expect(check).not.toThrow();
  });

  it('accepts an unchanged version and refuses a skipped one', (): void => {
    expect(() => buildAndBackUp('0.1.0')).not.toThrow();
    expect(check).not.toThrow();
    expect(() => buildAndBackUp('0.3.0')).toThrow(/next patch or minor above released 0\.1\.0/);
  });

  it('refuses to change a version that is on the base branch', (): void => {
    expect(() => buildAndBackUp('0.1.0', 'changed')).toThrow(/0\.1\.0 is final on the base branch/);

    // The same change made without backup-dar, first in place and then under a new version.
    const key = `${name}/0.1.0/${name}.dar`;
    const lock = loadDarsLock(rootDir);
    const entry = lock.packages[key];
    if (!entry) throw new Error('missing 0.1.0');
    writeFileSync(join(rootDir, 'dars', key), 'changed');
    lock.packages[key] = { ...entry, sha256: sha256('changed'), size: 'changed'.length };
    saveDarsLock(rootDir, lock);
    expect(check).toThrow(/0\.1\.0/);
    buildAndBackUp('0.2.0');
    expect(check).toThrow(/0\.1\.0/);
  });

  it('refuses the package in a deployment, and a package with a deployment tag', (): void => {
    expect(() =>
      checkDarVersionPolicy({ rootDir, deployment: 'devnet', packageKey: name })
    ).toThrow(/configured as never deployed/);
    git(rootDir, ['tag', '-a', `dar-deploy/devnet/${name}/v0.1.0`, '-m', '0.1.0']);
    expect(check).toThrow(/has a deployment tag/);
  });

  it('refuses 0.2.0 when the package is not configured', (): void => {
    configure([]);
    expect(() => buildAndBackUp('0.2.0')).toThrow(
      /expected candidate version 0\.1\.0, got 0\.2\.0/
    );
  });

  it('refuses a config that is not a list of managed packages', (): void => {
    configure(name);
    expect(check).toThrow(/expected string\[\]/);
    configure(['Unknown-v01']);
    expect(check).toThrow(/unknown package: Unknown-v01/);
  });
});

describe('dar version policy extra watch paths', (): void => {
  let rootDir = '';

  beforeEach((): void => {
    rootDir = mkdtempSync(join(tmpdir(), 'canton-dev-tools-policy-watch-'));
    writePackage(rootDir, 'PermissionedAssets-v01', 'PermissionedAssets-v01', '0.0.1');
    writeFileSync(join(rootDir, 'multi-package.yaml'), `packages:\n  - PermissionedAssets-v01\n`);
    mkdirSync(join(rootDir, 'dars'), { recursive: true });
    saveDarsLock(rootDir, { version: 1, packages: {} });
    writeFileSync(
      join(rootDir, 'package.json'),
      JSON.stringify({ name: 'fixture', version: '0.0.0' }, null, 2)
    );

    git(rootDir, ['init']);
    git(rootDir, ['config', 'user.email', 'test@example.com']);
    git(rootDir, ['config', 'user.name', 'Test']);
    git(rootDir, ['add', '.']);
    git(rootDir, ['commit', '-m', 'init']);
    git(rootDir, ['branch', '-M', 'main']);
  });

  afterEach((): void => {
    rmSync(rootDir, { recursive: true, force: true });
  });

  function baseSha(): string {
    return execFileSync('git', ['rev-parse', 'HEAD'], { cwd: rootDir, encoding: 'utf8' }).trim();
  }

  function commitPath(relativePath: string, contents: string): void {
    const fullPath = join(rootDir, relativePath);
    mkdirSync(dirname(fullPath), { recursive: true });
    writeFileSync(fullPath, contents);
    git(rootDir, ['add', relativePath]);
    git(rootDir, ['commit', '-m', `add ${relativePath}`]);
  }

  it('normalizes prefixes, matches nested files, and rejects escapes', (): void => {
    expect(normalizeExtraPolicyWatchPaths(['scripts/codegen/', './libs/splice'])).toEqual([
      'scripts/codegen',
      'libs/splice',
    ]);
    expect(pathMatchesWatchPrefix('scripts/codegen/generate.ts', 'scripts/codegen')).toBe(true);
    expect(pathMatchesWatchPrefix('scripts/codegen', 'scripts/codegen')).toBe(true);
    expect(pathMatchesWatchPrefix('scripts/codegen-other/x.ts', 'scripts/codegen')).toBe(false);
    expect(() => normalizeExtraPolicyWatchPaths(['../escape'])).toThrow(/Unsafe/);
    expect(() => normalizeExtraPolicyWatchPaths(['/abs/path'])).toThrow(/Unsafe/);
  });

  it('loads watch paths with CLI → package.json → canton-daml-tooling.json precedence', (): void => {
    writeFileSync(
      join(rootDir, 'canton-daml-tooling.json'),
      JSON.stringify({ darVersionPolicyWatchPaths: ['from-tooling'] })
    );
    expect(resolveDarVersionPolicyWatchPaths(rootDir)).toEqual(['from-tooling']);

    writeFileSync(
      join(rootDir, 'package.json'),
      JSON.stringify({
        name: 'fixture',
        cantonDevTools: { darVersionPolicyWatchPaths: ['from-package-json', 'libs/splice/'] },
      })
    );
    expect(resolveDarVersionPolicyWatchPaths(rootDir)).toEqual([
      'from-package-json',
      'libs/splice',
    ]);
    expect(resolveDarVersionPolicyWatchPaths(rootDir, ['scripts/codegen'])).toEqual([
      'scripts/codegen',
    ]);
    expect(resolveDarVersionPolicyWatchPaths(rootDir, [])).toEqual([]);
  });

  it('parses --extra-policy-paths as CSV and/or repeatable flags', (): void => {
    expect(parseExtraPolicyPathsArg(['--all'])).toBeUndefined();
    expect(
      parseExtraPolicyPathsArg(['--extra-policy-paths', 'scripts/codegen,libs/splice'])
    ).toEqual(['scripts/codegen', 'libs/splice']);
    expect(
      parseExtraPolicyPathsArg([
        '--extra-policy-paths',
        'scripts/codegen',
        '--extra-policy-paths',
        'libs/splice',
      ])
    ).toEqual(['scripts/codegen', 'libs/splice']);
    expect(parseExtraPolicyPathsArg(['--extra-policy-paths=a,b'])).toEqual(['a', 'b']);
  });

  it('selects every package for a diff under a watched path, from options or config', (): void => {
    const base = baseSha();
    commitPath('scripts/codegen/generate-captable.ts', 'export {};\n');

    const packages = discoverManagedPackages(rootDir);
    const lock = loadDarsLock(rootDir);
    expect(
      selectChangedPackages(rootDir, base, lock, lock, packages, []).map((pkg) => pkg.name)
    ).toEqual([]);
    expect(
      selectChangedPackages(rootDir, base, lock, lock, packages, ['scripts/codegen']).map(
        (pkg) => pkg.name
      )
    ).toEqual(['PermissionedAssets-v01']);

    expect(() => checkDarVersionPolicy({ rootDir, base })).not.toThrow();
    expect(() =>
      checkDarVersionPolicy({ rootDir, base, extraPolicyPaths: ['scripts/codegen'] })
    ).toThrow(/Current package is not backed up/);

    writeFileSync(
      join(rootDir, 'canton-daml-tooling.json'),
      JSON.stringify({ darVersionPolicyWatchPaths: ['scripts/codegen/'] })
    );
    expect(() => checkDarVersionPolicy({ rootDir, base })).toThrow(
      /Current package is not backed up/
    );
  });

  it('rejects escaping watch paths from package.json config', (): void => {
    writeFileSync(
      join(rootDir, 'package.json'),
      JSON.stringify({
        name: 'fixture',
        cantonDevTools: { darVersionPolicyWatchPaths: ['../../etc/passwd'] },
      })
    );
    expect(() => resolveDarVersionPolicyWatchPaths(rootDir)).toThrow(/Unsafe/);
  });
});
