import { execFileSync } from 'node:child_process';
import {
  chmodSync,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';

const REPO_ROOT = resolve(__dirname, '../../..');
const PACKAGE_JSON = JSON.parse(readFileSync(resolve(REPO_ROOT, 'package.json'), 'utf8')) as {
  config: {
    localnet_quickstart_ref: string;
    localnet_splice_version: string;
    localnet_pqs_version: string;
    localnet_protocol_version: string;
  };
};

const DEFAULT_QUICKSTART_REF = PACKAGE_JSON.config.localnet_quickstart_ref;
const DEFAULT_SPLICE_VERSION = PACKAGE_JSON.config.localnet_splice_version;
const DEFAULT_PQS_VERSION = PACKAGE_JSON.config.localnet_pqs_version;
const DEFAULT_PROTOCOL_VERSION = PACKAGE_JSON.config.localnet_protocol_version;

const PIN_ENV_VARS = [
  'CANTON_LOCALNET_QUICKSTART_REF',
  'CANTON_LOCALNET_SPLICE_VERSION',
  'CANTON_LOCALNET_PQS_VERSION',
  'CANTON_LOCALNET_SCRIBE_VERSION',
  'CANTON_LOCALNET_PROTOCOL_VERSION',
] as const;

function envWithoutPins(overrides: Record<string, string> = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const name of PIN_ENV_VARS) {
    delete env[name];
  }
  return { ...env, ...overrides };
}

function withPackagedBin(
  localnetScriptBody: string,
  run: (localnetBin: string, packageRoot: string) => string,
  options: { spliceVersionFile?: string } = {}
): string {
  const packageRoot = mkdtempSync(resolve(tmpdir(), 'canton-dev-tools-bin-'));
  const localnetBin = resolve(packageRoot, 'bin/canton-dev-tools');

  mkdirSync(resolve(packageRoot, 'bin'), { recursive: true });
  mkdirSync(resolve(packageRoot, 'scripts'), { recursive: true });
  copyFileSync(resolve(REPO_ROOT, 'bin/canton-dev-tools'), localnetBin);
  chmodSync(localnetBin, 0o755);
  writeFileSync(resolve(packageRoot, 'scripts/localnet-cloud.sh'), localnetScriptBody);

  if (options.spliceVersionFile !== undefined) {
    mkdirSync(resolve(packageRoot, 'libs/splice'), { recursive: true });
    writeFileSync(resolve(packageRoot, 'libs/splice/VERSION'), options.spliceVersionFile);
  }

  try {
    return run(localnetBin, packageRoot);
  } finally {
    rmSync(packageRoot, { recursive: true, force: true });
  }
}

function runPackagedLocalnetWithVersion(version: string): string {
  return withPackagedBin(
    'printf "%s" "${CANTON_LOCALNET_SPLICE_VERSION}"\n',
    (localnetBin) =>
      execFileSync(localnetBin, ['diagnostics'], {
        encoding: 'utf8',
        env: {
          ...process.env,
          CANTON_LOCALNET_SPLICE_VERSION: '',
        },
      }),
    { spliceVersionFile: version }
  );
}

describe('canton-dev-tools pin ownership', (): void => {
  it('exports all four LocalNet pins for npx / direct binary invocations', (): void => {
    const output = withPackagedBin(
      [
        'printf "ref=%s\\n" "${CANTON_LOCALNET_QUICKSTART_REF}"',
        'printf "splice=%s\\n" "${CANTON_LOCALNET_SPLICE_VERSION}"',
        'printf "pqs=%s\\n" "${CANTON_LOCALNET_PQS_VERSION}"',
        'printf "protocol=%s\\n" "${CANTON_LOCALNET_PROTOCOL_VERSION}"',
      ].join('\n'),
      (localnetBin, packageRoot) =>
        execFileSync(localnetBin, ['diagnostics'], {
          encoding: 'utf8',
          env: envWithoutPins({
            CANTON_LOCALNET_CACHE_DIR: resolve(packageRoot, 'cache'),
            HOME: resolve(packageRoot, 'home'),
            CANTON_LOCALNET_SPLICE_VERSION: '',
            CANTON_LOCALNET_PQS_VERSION: '',
            CANTON_LOCALNET_PROTOCOL_VERSION: '',
          }),
        })
    );

    expect(output.trim().split('\n')).toEqual([
      `ref=${DEFAULT_QUICKSTART_REF}`,
      `splice=${DEFAULT_SPLICE_VERSION}`,
      `pqs=${DEFAULT_PQS_VERSION}`,
      `protocol=${DEFAULT_PROTOCOL_VERSION}`,
    ]);
  });

  it('accepts the deprecated Scribe override as the PQS version', (): void => {
    const output = withPackagedBin(
      'printf "%s" "${CANTON_LOCALNET_PQS_VERSION}"\n',
      (localnetBin, packageRoot) =>
        execFileSync(localnetBin, ['diagnostics'], {
          encoding: 'utf8',
          env: envWithoutPins({
            CANTON_LOCALNET_CACHE_DIR: resolve(packageRoot, 'cache'),
            HOME: resolve(packageRoot, 'home'),
            CANTON_LOCALNET_SCRIBE_VERSION: '9.9.9',
          }),
        })
    );

    expect(output).toBe('9.9.9');
  });

  it('uses a non-empty trimmed packaged Splice version', (): void => {
    expect(runPackagedLocalnetWithVersion('  1.2.3 \n')).toBe('1.2.3');
  });

  it('falls back to the built-in Splice version when the packaged version is blank', (): void => {
    expect(runPackagedLocalnetWithVersion(' \n\t')).toBe(DEFAULT_SPLICE_VERSION);
  });
});

describe('canton-dev-tools pins', (): void => {
  function runPins(args: readonly string[], env: Record<string, string> = {}): string {
    return execFileSync(resolve(REPO_ROOT, 'bin/canton-dev-tools'), ['pins', ...args], {
      encoding: 'utf8',
      env: envWithoutPins(env),
    });
  }

  it('prints the package pins as CANTON_LOCALNET_* lines', (): void => {
    expect(runPins([]).trim().split('\n')).toEqual([
      `CANTON_LOCALNET_QUICKSTART_REF=${DEFAULT_QUICKSTART_REF}`,
      `CANTON_LOCALNET_SPLICE_VERSION=${DEFAULT_SPLICE_VERSION}`,
      `CANTON_LOCALNET_PQS_VERSION=${DEFAULT_PQS_VERSION}`,
      `CANTON_LOCALNET_PROTOCOL_VERSION=${DEFAULT_PROTOCOL_VERSION}`,
    ]);
  });

  it('prints the package pins as JSON', (): void => {
    expect(JSON.parse(runPins(['--json']))).toEqual({
      quickstartRef: DEFAULT_QUICKSTART_REF,
      spliceVersion: DEFAULT_SPLICE_VERSION,
      pqsVersion: DEFAULT_PQS_VERSION,
      protocolVersion: DEFAULT_PROTOCOL_VERSION,
    });
  });

  it('reports caller overrides as the effective pins', (): void => {
    expect(
      JSON.parse(
        runPins(['--json'], {
          CANTON_LOCALNET_SPLICE_VERSION: '1.2.3',
          CANTON_LOCALNET_PROTOCOL_VERSION: '99',
        })
      )
    ).toMatchObject({ spliceVersion: '1.2.3', protocolVersion: '99' });
  });

  it('rejects unknown options', (): void => {
    expect(() => runPins(['--yaml'])).toThrow();
  });
});

describe('canton-dev-tools command surface', (): void => {
  it('passes LocalNet command names through', (): void => {
    for (const command of ['readiness', 'diagnostics', 'teardown'] as const) {
      const output = withPackagedBin('printf "%s" "$1"\n', (localnetBin, packageRoot) =>
        execFileSync(localnetBin, [command], {
          encoding: 'utf8',
          env: {
            ...process.env,
            CANTON_LOCALNET_CACHE_DIR: resolve(packageRoot, 'cache'),
            HOME: resolve(packageRoot, 'home'),
          },
        })
      );
      expect(output).toBe(command);
    }
  });

  it('passes start through after ensuring quickstart checkout', (): void => {
    const output = withPackagedBin('printf "%s" "$1"\n', (localnetBin, packageRoot) =>
      execFileSync(localnetBin, ['start'], {
        encoding: 'utf8',
        env: {
          ...process.env,
          CANTON_LOCALNET_CACHE_DIR: resolve(packageRoot, 'cache'),
          HOME: resolve(packageRoot, 'home'),
        },
      })
    );
    expect(output.trim().split('\n').at(-1)).toBe('start');
  });

  it('rejects unknown commands', (): void => {
    // The stub script succeeds, so a command that reaches it is not rejected.
    expect(() =>
      withPackagedBin('exit 0\n', (localnetBin) =>
        execFileSync(localnetBin, ['smoke'], { encoding: 'utf8' })
      )
    ).toThrow(expect.objectContaining({ status: 1 }));
  });
});

describe('canton-dev-tools DAML command dispatch', (): void => {
  it('dispatches DAML commands and their arguments to dist/cli.js', (): void => {
    const packageRoot = mkdtempSync(resolve(tmpdir(), 'canton-dev-tools-daml-cli-'));
    const localnetBin = resolve(packageRoot, 'bin/canton-dev-tools');

    mkdirSync(resolve(packageRoot, 'bin'), { recursive: true });
    mkdirSync(resolve(packageRoot, 'dist'), { recursive: true });
    mkdirSync(resolve(packageRoot, 'scripts'), { recursive: true });
    copyFileSync(resolve(REPO_ROOT, 'bin/canton-dev-tools'), localnetBin);
    chmodSync(localnetBin, 0o755);
    writeFileSync(
      resolve(packageRoot, 'dist/cli.js'),
      '#!/usr/bin/env node\nprocess.stdout.write(process.argv.slice(2).join(" "));\n'
    );
    writeFileSync(resolve(packageRoot, 'scripts/localnet-cloud.sh'), 'true\n');
    writeFileSync(
      resolve(packageRoot, 'scripts/install-dpm-sdks.sh'),
      '#!/usr/bin/env bash\ntrue\n'
    );

    try {
      const output = execFileSync(localnetBin, ['prepare-build', '--root', '/tmp'], {
        encoding: 'utf8',
      });
      expect(output).toBe('prepare-build --root /tmp');

      const codegen = execFileSync(localnetBin, ['codegen-js', '--root', '/tmp'], {
        encoding: 'utf8',
      });
      expect(codegen).toBe('codegen-js --root /tmp');

      const release = execFileSync(
        localnetBin,
        ['prepare-release', '--changelog-repo', 'Fairmint/canton-assets'],
        {
          encoding: 'utf8',
        }
      );
      expect(release).toBe('prepare-release --changelog-repo Fairmint/canton-assets');
    } finally {
      rmSync(packageRoot, { recursive: true, force: true });
    }
  });
});
