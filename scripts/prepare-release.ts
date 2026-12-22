#!/usr/bin/env node

/** `npm run prepare-release` for this package. Consumers use `canton-dev-tools prepare-release`. */

import { prepareRelease } from '../src/prepare-release';

if (require.main === module) {
  try {
    prepareRelease({ rootDir: process.cwd() });
  } catch (error) {
    console.error('❌ Error preparing release:', (error as Error).message);
    process.exit(1);
  }
}

export {
  compareVersions,
  parseChangelogRepo,
  parseVersion,
  pickLatestSemver,
  prepareRelease,
  selectReleaseVersion,
} from '../src/prepare-release';
