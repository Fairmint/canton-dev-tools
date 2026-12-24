/**
 * Packages that are published but never uploaded to a ledger, such as a Daml Script library. They get no deployment
 * tag, so the version policy cannot tell from tags that a version is final. The consumer names them in `package.json`
 * → `cantonDevTools.neverDeployedPackages`, and the policy takes every version backed up on the base branch as final.
 */

import * as fs from 'node:fs';
import * as path from 'node:path';
import type { PackageConfig } from './packages';

const LABEL = 'package.json cantonDevTools.neverDeployedPackages';

/** The names configured in `rootDir`'s `package.json`. Fails on a name that is not a managed package. */
export function loadNeverDeployedPackages(
  rootDir: string,
  packages: readonly PackageConfig[]
): ReadonlySet<string> {
  const packageJsonPath = path.join(rootDir, 'package.json');
  if (!fs.existsSync(packageJsonPath)) return new Set();
  const parsed = JSON.parse(fs.readFileSync(packageJsonPath, 'utf8')) as {
    cantonDevTools?: { neverDeployedPackages?: unknown };
  } | null;
  const names = parsed?.cantonDevTools?.neverDeployedPackages;
  if (names === undefined) return new Set();
  if (!Array.isArray(names) || !names.every((name) => typeof name === 'string')) {
    throw new Error(`Invalid ${LABEL} (expected string[])`);
  }
  for (const name of names) {
    if (!packages.some((pkg) => pkg.name === name)) {
      throw new Error(`${LABEL} names an unknown package: ${name}`);
    }
  }
  return new Set(names);
}
