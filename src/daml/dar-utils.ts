import { execFileSync } from 'node:child_process';
import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { resolveContainedPath } from './sync-splice-dars';

export interface DarsLockEntry {
  sha256: string;
  size: number;
  sdkVersion: string;
  uploadedAt: string;
  networks: string[];
}

export interface DarsLock {
  version: number;
  packages: Record<string, DarsLockEntry>;
}

/** Compare lock entries by value without depending on JSON object key order. */
export function darLockEntriesEqual(left: DarsLockEntry, right: DarsLockEntry): boolean {
  const leftNetworks = [...left.networks].sort();
  const rightNetworks = [...right.networks].sort();
  return (
    left.sha256 === right.sha256 &&
    left.size === right.size &&
    left.sdkVersion === right.sdkVersion &&
    left.uploadedAt === right.uploadedAt &&
    leftNetworks.length === rightNetworks.length &&
    leftNetworks.every((network, index) => network === rightNetworks[index])
  );
}

/** Thrown when a DAR does not match its dars.lock hash. */
export class DarIntegrityError extends Error {
  constructor(
    message: string,
    public readonly lockKey: string,
    public readonly expectedHash: string,
    public readonly actualHash: string
  ) {
    super(message);
    this.name = 'DarIntegrityError';
  }
}

/** @throws If `dars/` is a symlink that leaves the repo root. */
export function getDarsDir(rootDir: string): string {
  const root = path.resolve(rootDir);
  const darsDir = path.join(root, 'dars');
  if (fs.existsSync(darsDir)) {
    const realRoot = fs.realpathSync(root);
    const realDars = fs.realpathSync(darsDir);
    if (realDars !== realRoot && !realDars.startsWith(`${realRoot}${path.sep}`)) {
      throw new Error(`Unsafe dars directory escapes repo root: ${darsDir}`);
    }
  }
  return darsDir;
}

/** Parse and validate a dars.lock JSON document. */
export function parseDarsLockContent(
  content: string,
  label: string,
  options: { requireVersion1?: boolean } = {}
): DarsLock {
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    throw new Error(`Failed to parse dars.lock at ${label}: ${message}`);
  }

  if (
    typeof parsed !== 'object' ||
    parsed === null ||
    !('version' in parsed) ||
    typeof Reflect.get(parsed, 'version') !== 'number' ||
    !('packages' in parsed) ||
    typeof Reflect.get(parsed, 'packages') !== 'object' ||
    Reflect.get(parsed, 'packages') === null
  ) {
    throw new Error(`Invalid dars.lock format at ${label}`);
  }

  const lock = parsed as DarsLock;
  if (options.requireVersion1 && lock.version !== 1) {
    throw new Error(`Invalid dars.lock at ${label} (expected version 1)`);
  }
  return lock;
}

/** Load dars.lock; returns an empty lock when the file is missing. */
export function loadDarsLock(rootDir: string): DarsLock {
  const lockPath = path.join(getDarsDir(rootDir), 'dars.lock');

  if (!fs.existsSync(lockPath)) {
    return { version: 1, packages: {} };
  }

  const content = fs.readFileSync(lockPath, 'utf-8');

  try {
    return parseDarsLockContent(content, lockPath);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`❌ Failed to parse dars.lock at ${lockPath}: ${message}`);
    throw new Error('Corrupted dars.lock file. Please restore from backup or delete to reset.');
  }
}

/**
 * Assert that a git ref resolves to a commit in `rootDir`.
 * Callers must not treat an unavailable ref as empty history.
 */
export function assertGitCommitRef(rootDir: string, ref: string): void {
  if (!ref) {
    throw new Error('Git ref is required');
  }
  try {
    execFileSync('git', ['rev-parse', '--verify', `${ref}^{commit}`], {
      cwd: rootDir,
      stdio: 'ignore',
    });
  } catch {
    throw new Error(`Git ref not found or unavailable: ${ref}`);
  }
}

/** Write dars.lock atomically, creating `dars/` when missing. */
export function saveDarsLock(rootDir: string, lock: DarsLock): void {
  const lockPath = path.join(getDarsDir(rootDir), 'dars.lock');
  const lockDir = path.dirname(lockPath);
  fs.mkdirSync(lockDir, { recursive: true });
  const tempPath = path.join(lockDir, `dars.lock.tmp-${process.pid}-${Date.now()}`);
  const data = `${JSON.stringify(lock, null, 2)}\n`;

  try {
    fs.writeFileSync(tempPath, data);
    fs.renameSync(tempPath, lockPath);
  } finally {
    if (fs.existsSync(tempPath)) {
      try {
        fs.unlinkSync(tempPath);
      } catch {
        // Ignore cleanup errors
      }
    }
  }
}

/** Hex SHA-256 of a file. */
export function computeSha256(filePath: string): string {
  const fileBuffer = fs.readFileSync(filePath);
  const hash = crypto.createHash('sha256');
  hash.update(fileBuffer);
  return hash.digest('hex');
}

/** Lock key `<package>/<version>/<dar>.dar`, with forward slashes on every platform. */
export function getDarLockKey(packageName: string, version: string, darName: string): string {
  for (const [label, value] of [
    ['packageName', packageName],
    ['version', version],
    ['darName', darName],
  ] as const) {
    if (!value || value.includes('/') || value.includes('\\') || value === '.' || value === '..') {
      throw new Error(`Unsafe ${label} for DAR lock key: ${value}`);
    }
  }
  return `${packageName}/${version}/${darName}.dar`;
}

/** Find DAR files recursively. Throws on any symlink. */
export function findDarFiles(darsDir: string): string[] {
  const files: string[] = [];

  function scanDir(dir: string): void {
    if (!fs.existsSync(dir)) return;

    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isSymbolicLink()) {
        throw new Error(`Refusing to treat symlink as DAR path: ${fullPath}`);
      }
      if (entry.isDirectory()) {
        scanDir(fullPath);
      } else if (entry.isFile() && entry.name.endsWith('.dar')) {
        files.push(fullPath);
      }
    }
  }

  scanDir(darsDir);
  return files;
}

/**
 * Path of a backed-up DAR, or null when it is not in dars.lock or the file is missing.
 *
 * @throws DarIntegrityError If the file does not match its dars.lock hash.
 */
export function getBackedUpDarPath(
  rootDir: string,
  packageName: string,
  version: string,
  darName: string
): string | null {
  const lockKey = getDarLockKey(packageName, version, darName);
  const lock = loadDarsLock(rootDir);

  if (!(lockKey in lock.packages)) {
    return null;
  }

  const darPath = resolveContainedPath(getDarsDir(rootDir), lockKey, 'dars.lock key');
  if (!fs.existsSync(darPath)) {
    console.warn(`⚠️ DAR recorded in dars.lock but file missing: ${lockKey}`);
    return null;
  }

  const actualHash = computeSha256(darPath);
  const expectedHash = lock.packages[lockKey]?.sha256;
  if (!expectedHash || actualHash !== expectedHash) {
    throw new DarIntegrityError(
      `Hash mismatch for backed-up DAR: ${lockKey}. ` +
        `Expected ${expectedHash ?? '(missing)'}, got ${actualHash}. ` +
        `The DAR file may have been tampered with.`,
      lockKey,
      expectedHash ?? '',
      actualHash
    );
  }

  return darPath;
}

/**
 * Path of a freshly built DAR, or null when it does not exist.
 *
 * @param sourcePackageDir Repo-relative folder that contains `.daml/dist/`
 *   (typically `generated/build/<packageName>`).
 */
export function getFreshDarPath(
  rootDir: string,
  sourcePackageDir: string,
  version: string,
  darName: string
): string | null {
  const freshPath = path.join(
    rootDir,
    sourcePackageDir,
    '.daml',
    'dist',
    `${darName}-${version}.dar`
  );
  return fs.existsSync(freshPath) ? freshPath : null;
}

/**
 * Path of a verified backed-up DAR. Never falls back to a fresh build.
 *
 * @throws DarIntegrityError If the file does not match its dars.lock hash.
 * @throws Error If the DAR is not backed up.
 */
export function requireBackedUpDar(
  rootDir: string,
  packageName: string,
  version: string,
  darName: string
): string {
  try {
    const backedUpPath = getBackedUpDarPath(rootDir, packageName, version, darName);
    if (backedUpPath) {
      console.log(`📦 Using backed-up DAR: ${path.relative(rootDir, backedUpPath)}`);
      return backedUpPath;
    }
  } catch (error) {
    if (error instanceof DarIntegrityError) {
      console.error(`❌ ${error.message}`);
      console.error('   This is a security concern. Please investigate before proceeding.');
      throw error;
    }
    throw error;
  }

  throw new Error(
    `DAR not backed up: ${packageName} v${version}. ` +
      'Backups are required before upload to ensure reproducibility. ' +
      `Run first: canton-dev-tools backup-dar --package ${packageName} --version ${version}`
  );
}
