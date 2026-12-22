import {
  selectReleaseVersion,
  parseVersion,
  parseChangelogRepo,
  pickLatestSemver,
} from '../../../scripts/prepare-release';

describe('selectReleaseVersion', (): void => {
  const withTakenVersions = (...versions: string[]) => {
    const takenVersions = new Set(versions);
    return (version: string): boolean => takenVersions.has(version);
  };

  it('publishes package.json exactly on first publish (npm 404)', (): void => {
    expect(selectReleaseVersion('0.1.0', null, withTakenVersions())).toBe('0.1.0');
  });

  it('publishes an intentionally advanced manifest version unchanged', (): void => {
    expect(selectReleaseVersion('0.6.0', '0.5.23', withTakenVersions('0.5.23'))).toBe('0.6.0');
  });

  it('resumes patch increments after the manifest version has been published', (): void => {
    expect(selectReleaseVersion('0.6.0', '0.6.0', withTakenVersions('0.6.0'))).toBe('0.6.1');
  });

  it('increments from a newer NPM baseline and skips unavailable versions', (): void => {
    expect(selectReleaseVersion('0.6.0', '0.6.2', withTakenVersions('0.6.2', '0.6.3'))).toBe(
      '0.6.4'
    );
  });

  it('does not reuse an advanced manifest version that is already tagged', (): void => {
    expect(selectReleaseVersion('0.6.0', '0.5.23', withTakenVersions('0.6.0'))).toBe('0.6.1');
  });

  it('rejects a version that is not exact semver', (): void => {
    expect(() => selectReleaseVersion('1..2', null, withTakenVersions())).toThrow(
      /Invalid version format/
    );
  });
});

describe('parseVersion', (): void => {
  it('accepts only exact x.y.z', (): void => {
    for (const version of ['1e2.0.0', '01.2.3', '1..2', '1.2']) {
      expect(parseVersion(version)).toBeNull();
    }
    expect(parseVersion('1.2.3')).toEqual({ major: 1, minor: 2, patch: 3 });
  });
});

describe('parseChangelogRepo', (): void => {
  it('reads owner/repo from repository objects and https or ssh URLs', (): void => {
    expect(
      parseChangelogRepo({ type: 'git', url: 'git+https://github.com/Fairmint/canton-assets.git' })
    ).toBe('Fairmint/canton-assets');
    expect(parseChangelogRepo('https://github.com/acme/sdk.js.git')).toBe('acme/sdk.js');
    expect(parseChangelogRepo('git@github.com:acme/sdk.js.git')).toBe('acme/sdk.js');
  });
});

describe('pickLatestSemver', (): void => {
  it('uses semver compare instead of lexicographic string sort', (): void => {
    expect(pickLatestSemver(['0.9.0', '0.10.0', '0.2.0'])).toBe('0.10.0');
  });

  it('ignores non-exact versions and returns null when none parse', (): void => {
    expect(pickLatestSemver(['1.0.0-beta', '01.2.3', 'latest'])).toBeNull();
    expect(pickLatestSemver(['1.0.0-beta', '2.0.0'])).toBe('2.0.0');
  });
});
