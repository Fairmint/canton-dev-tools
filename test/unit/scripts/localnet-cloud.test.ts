import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';

const REPO_ROOT = resolve(__dirname, '../../..');

function runSourcedLocalnetScript(body: string, args: readonly string[] = []): string {
  return execFileSync(
    'bash',
    ['-c', `source scripts/localnet-cloud.sh\n${body}`, 'localnet-cloud-test', ...args],
    {
      cwd: REPO_ROOT,
      encoding: 'utf8',
    }
  );
}

describe('localnet-cloud configuration lifecycle', (): void => {
  it('persists a pending forced-snapshot restart across setup and start processes', (): void => {
    const quickstart = mkdtempSync(resolve(tmpdir(), 'canton-localnet-config-'));
    const localnet = resolve(quickstart, 'docker/modules/localnet');
    const cantonConfig = resolve(localnet, 'conf/canton/app.conf');
    const spliceConfig = resolve(localnet, 'conf/splice/sv/app.conf');
    const cantonHealthcheck = resolve(localnet, 'docker/canton/health-check.sh');
    const spliceHealthcheck = resolve(localnet, 'docker/splice/health-check.sh');

    mkdirSync(resolve(localnet, 'conf/canton'), { recursive: true });
    mkdirSync(resolve(localnet, 'conf/splice/sv'), { recursive: true });
    mkdirSync(resolve(localnet, 'docker/canton'), { recursive: true });
    mkdirSync(resolve(localnet, 'docker/splice'), { recursive: true });
    writeFileSync(cantonConfig, 'canton {}\n');
    writeFileSync(spliceConfig, 'canton {}\n');
    writeFileSync(cantonHealthcheck, '#!/bin/bash\n');
    writeFileSync(spliceHealthcheck, '#!/bin/bash\n');
    writeFileSync(resolve(quickstart, '.env.local'), 'AUTH_MODE=oauth2\n');

    try {
      const setupOutput = runSourcedLocalnetScript(
        'QUICKSTART_DIR="$1"\n' +
          'configure_quickstart_localnet\n' +
          'printf "%s\\n" "${SPLICE_CONFIG_CHANGED}"',
        [quickstart]
      );
      const startOutput = runSourcedLocalnetScript(
        'QUICKSTART_DIR="$1"\n' +
          'configure_quickstart_localnet\n' +
          'printf "pending:%s\\n" "${SPLICE_CONFIG_CHANGED}"\n' +
          'quickstart_force_full_start() { return 1; }\n' +
          'quickstart_infra_only_enabled() { return 0; }\n' +
          'splice_container_running() { return 0; }\n' +
          "start_infra_only_localnet() { printf 'start-infra\\n'; }\n" +
          'run_infra_compose() { printf \'recreate:%s\\n\' "$1"; }\n' +
          "wait_for_services() { printf 'wait\\n'; }\n" +
          'start_localnet\n' +
          'printf "applied:%s:%s\\n" "${SPLICE_CONFIG_CHANGED}" "$(quickstart_env_value "${SPLICE_CONFIG_PENDING_KEY}")"',
        [quickstart]
      );

      expect(setupOutput.trim()).toBe('true');
      expect(startOutput.trim().split('\n')).toEqual([
        'pending:true',
        'start-infra',
        '[localnet] Recreating the running Splice service to apply updated LocalNet configuration.',
        'recreate:up -d --no-deps --force-recreate splice',
        'wait',
        'applied:false:false',
      ]);
      const configured = readFileSync(spliceConfig, 'utf8');
      expect(
        configured.match(/canton\.scan-apps\.scan-app\.enable-forced-acs-snapshots = true/g)
      ).toHaveLength(1);
    } finally {
      rmSync(quickstart, { recursive: true, force: true });
    }
  });

  it('recreates a previously running Splice service after infra-only startup and before readiness', (): void => {
    const output = runSourcedLocalnetScript(`
quickstart_force_full_start() { return 1; }
quickstart_infra_only_enabled() { return 0; }
splice_container_running() { return 0; }
start_infra_only_localnet() { printf 'start-infra\\n'; }
run_infra_compose() { printf 'recreate:%s\\n' "$1"; }
wait_for_services() { printf 'wait\\n'; }
set_quickstart_env_value() { :; }
SPLICE_CONFIG_CHANGED=true
start_localnet
`);

    expect(output.trim().split('\n')).toEqual([
      'start-infra',
      '[localnet] Recreating the running Splice service to apply updated LocalNet configuration.',
      'recreate:up -d --no-deps --force-recreate splice',
      'wait',
    ]);
  });

  it('recreates a previously running Splice service after fast startup and before readiness', (): void => {
    const output = runSourcedLocalnetScript(`
quickstart_force_full_start() { return 1; }
quickstart_infra_only_enabled() { return 1; }
quickstart_fast_start_enabled() { return 0; }
quickstart_build_artifacts_ready() { return 0; }
try_fast_start_localnet() { printf 'start-fast\\n'; }
splice_container_running() { return 0; }
run_infra_compose() { printf 'recreate:%s\\n' "$1"; }
wait_for_services() { printf 'wait\\n'; }
set_quickstart_env_value() { :; }
SPLICE_CONFIG_CHANGED=true
start_localnet
`);

    expect(output.trim().split('\n')).toEqual([
      'start-fast',
      '[localnet] Recreating the running Splice service to apply updated LocalNet configuration.',
      'recreate:up -d --no-deps --force-recreate splice',
      'wait',
    ]);
  });

  it('writes Canton/Splice healthchecks with valid errexit/nounset/pipefail flags', (): void => {
    const quickstart = mkdtempSync(resolve(tmpdir(), 'canton-localnet-healthcheck-'));
    const localnet = resolve(quickstart, 'docker/modules/localnet');
    const cantonHealthcheck = resolve(localnet, 'docker/canton/health-check.sh');
    const spliceHealthcheck = resolve(localnet, 'docker/splice/health-check.sh');

    mkdirSync(resolve(localnet, 'conf/canton'), { recursive: true });
    mkdirSync(resolve(localnet, 'conf/splice/sv'), { recursive: true });
    mkdirSync(resolve(localnet, 'docker/canton'), { recursive: true });
    mkdirSync(resolve(localnet, 'docker/splice'), { recursive: true });
    writeFileSync(resolve(localnet, 'conf/canton/app.conf'), 'canton {}\n');
    writeFileSync(resolve(localnet, 'conf/splice/sv/app.conf'), 'canton {}\n');
    writeFileSync(cantonHealthcheck, '#!/bin/bash\n');
    writeFileSync(spliceHealthcheck, '#!/bin/bash\n');
    writeFileSync(resolve(quickstart, '.env.local'), 'AUTH_MODE=oauth2\n');

    try {
      runSourcedLocalnetScript('QUICKSTART_DIR="$1"\nconfigure_quickstart_localnet\n', [
        quickstart,
      ]);

      for (const healthcheck of [cantonHealthcheck, spliceHealthcheck]) {
        const body = readFileSync(healthcheck, 'utf8');
        expect(body).toMatch(/^set -euo pipefail$/m);
        expect(body).not.toMatch(/set -eou pipefail/);
      }
    } finally {
      rmSync(quickstart, { recursive: true, force: true });
    }
  });

  it('does not recreate Splice for a fresh stack or unchanged configuration', (): void => {
    const output = runSourcedLocalnetScript(`
quickstart_force_full_start() { return 1; }
quickstart_infra_only_enabled() { return 0; }
start_infra_only_localnet() { printf 'start-infra\\n'; }
run_infra_compose() { printf 'unexpected-recreate:%s\\n' "$1"; }
wait_for_services() { printf 'wait\\n'; }
set_quickstart_env_value() { :; }

splice_container_running() { return 1; }
SPLICE_CONFIG_CHANGED=true
start_localnet

splice_container_running() { return 0; }
SPLICE_CONFIG_CHANGED=false
start_localnet
`);

    expect(output.trim().split('\n')).toEqual(['start-infra', 'wait', 'start-infra', 'wait']);
  });
});

describe('localnet-cloud Splice LocalNet module', (): void => {
  const MODULE_MARKER = '.canton-dev-tools-splice-version';

  function runWithEnv(body: string, env: Record<string, string>, args: readonly string[]): string {
    return execFileSync(
      'bash',
      ['-c', `source scripts/localnet-cloud.sh\n${body}`, 'localnet-cloud-test', ...args],
      {
        cwd: REPO_ROOT,
        encoding: 'utf8',
        env: { PATH: process.env['PATH'] ?? '', HOME: process.env['HOME'] ?? '', ...env },
      }
    );
  }

  function git(cwd: string, args: readonly string[]): void {
    execFileSync('git', ['-c', 'user.name=test', '-c', 'user.email=test@example.com', ...args], {
      cwd,
      stdio: 'ignore',
    });
  }

  /** A git repo shaped like Splice with `cluster/compose/localnet` tagged at `version`. */
  function createSpliceRepo(root: string, version: string): string {
    const repo = resolve(root, 'splice');
    mkdirSync(resolve(repo, 'cluster/compose/localnet/conf/canton'), { recursive: true });
    mkdirSync(resolve(repo, 'cluster/compose/localnet/conf/splice/sv'), { recursive: true });
    mkdirSync(resolve(repo, 'apps'), { recursive: true });
    writeFileSync(resolve(repo, 'cluster/compose/localnet/compose.yaml'), `# splice ${version}\n`);
    writeFileSync(resolve(repo, 'cluster/compose/localnet/conf/canton/app.conf'), 'canton {}\n');
    writeFileSync(resolve(repo, 'cluster/compose/localnet/conf/splice/sv/app.conf'), 'canton {}\n');
    writeFileSync(resolve(repo, 'apps/unrelated.txt'), 'not part of the module\n');
    git(repo, ['init', '-q']);
    git(repo, ['add', '.']);
    git(repo, ['commit', '-q', '-m', 'init']);
    git(repo, ['tag', version]);
    return repo;
  }

  function createQuickstart(root: string): string {
    const quickstart = resolve(root, 'quickstart');
    const localnet = resolve(quickstart, 'docker/modules/localnet');
    const keycloak = resolve(quickstart, 'docker/modules/keycloak');
    mkdirSync(resolve(localnet, 'conf/canton'), { recursive: true });
    mkdirSync(resolve(keycloak, 'conf/splice'), { recursive: true });
    writeFileSync(resolve(localnet, 'compose.yaml'), '# quickstart module\n');
    writeFileSync(resolve(localnet, 'conf/canton/app.conf'), 'initial-protocol-version = 34\n');
    writeFileSync(
      resolve(keycloak, 'compose.yaml'),
      'services:\n  nginx-keycloak:\n    image: "nginx:${NGINX_VERSION}"\n'
    );
    for (const app of ['app-provider', 'app-user']) {
      writeFileSync(
        resolve(keycloak, `conf/splice/${app}.conf`),
        `canton.validator-apps.${app}-validator_backend {\n}\n`
      );
    }
    writeFileSync(resolve(quickstart, '.env'), 'SPLICE_VERSION=0.9.4\nPQS_VERSION=3.6.2\n');
    writeFileSync(resolve(quickstart, '.env.local'), 'AUTH_MODE=oauth2\n');
    return quickstart;
  }

  it('replaces the cn-quickstart LocalNet module with the Splice module for the pinned version', (): void => {
    const root = mkdtempSync(resolve(tmpdir(), 'canton-localnet-module-'));
    try {
      const repo = createSpliceRepo(root, '0.10.3');
      const quickstart = createQuickstart(root);
      const localnet = resolve(quickstart, 'docker/modules/localnet');
      const env = {
        CANTON_LOCALNET_SPLICE_VERSION: '0.10.3',
        CANTON_LOCALNET_SPLICE_REPO: `file://${repo}`,
      };

      runWithEnv('QUICKSTART_DIR="$1"\nensure_splice_localnet_module', env, [quickstart]);

      expect(readFileSync(resolve(localnet, 'compose.yaml'), 'utf8')).toBe('# splice 0.10.3\n');
      expect(readFileSync(resolve(localnet, MODULE_MARKER), 'utf8')).toBe('0.10.3\n');
      expect(readdirSync(quickstart).filter((name) => name.startsWith('.splice-localnet'))).toEqual(
        []
      );

      // Already installed: no fetch, so an unreachable repo is fine.
      const output = runWithEnv(
        'QUICKSTART_DIR="$1"\nensure_splice_localnet_module\nlocalnet_module_from_splice && echo splice',
        { ...env, CANTON_LOCALNET_SPLICE_REPO: `file://${root}/missing` },
        [quickstart]
      );
      expect(output.trim()).toBe('splice');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('keeps the cn-quickstart LocalNet module when CANTON_LOCALNET_MODULE_SOURCE=quickstart', (): void => {
    const root = mkdtempSync(resolve(tmpdir(), 'canton-localnet-module-'));
    try {
      const quickstart = createQuickstart(root);
      runWithEnv(
        'QUICKSTART_DIR="$1"\nensure_splice_localnet_module',
        {
          CANTON_LOCALNET_SPLICE_VERSION: '0.10.3',
          CANTON_LOCALNET_MODULE_SOURCE: 'quickstart',
          CANTON_LOCALNET_SPLICE_REPO: `file://${root}/missing`,
        },
        [quickstart]
      );
      expect(
        readFileSync(resolve(quickstart, 'docker/modules/localnet/compose.yaml'), 'utf8')
      ).toBe('# quickstart module\n');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('refuses the quickstart module source once the Splice module is installed', (): void => {
    const root = mkdtempSync(resolve(tmpdir(), 'canton-localnet-module-'));
    try {
      const repo = createSpliceRepo(root, '0.10.3');
      const quickstart = createQuickstart(root);
      const env = {
        CANTON_LOCALNET_SPLICE_VERSION: '0.10.3',
        CANTON_LOCALNET_SPLICE_REPO: `file://${repo}`,
      };
      runWithEnv('QUICKSTART_DIR="$1"\nensure_splice_localnet_module', env, [quickstart]);

      expect(() =>
        runWithEnv(
          'QUICKSTART_DIR="$1"\nensure_splice_localnet_module 2>/dev/null',
          { ...env, CANTON_LOCALNET_MODULE_SOURCE: 'quickstart' },
          [quickstart]
        )
      ).toThrow();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('fails when the pinned Splice version cannot be fetched', (): void => {
    const root = mkdtempSync(resolve(tmpdir(), 'canton-localnet-module-'));
    try {
      const repo = createSpliceRepo(root, '0.10.3');
      const quickstart = createQuickstart(root);
      expect(() =>
        runWithEnv(
          'QUICKSTART_DIR="$1"\nensure_splice_localnet_module 2>/dev/null',
          {
            CANTON_LOCALNET_SPLICE_VERSION: '0.10.99',
            CANTON_LOCALNET_SPLICE_REPO: `file://${repo}`,
          },
          [quickstart]
        )
      ).toThrow();
      expect(
        readFileSync(resolve(quickstart, 'docker/modules/localnet/compose.yaml'), 'utf8')
      ).toBe('# quickstart module\n');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('configures protocol version, PQS, and Keycloak for the Splice module idempotently', (): void => {
    const root = mkdtempSync(resolve(tmpdir(), 'canton-localnet-module-'));
    try {
      const repo = createSpliceRepo(root, '0.10.3');
      const quickstart = createQuickstart(root);
      const keycloak = resolve(quickstart, 'docker/modules/keycloak');
      const env = {
        CANTON_LOCALNET_SPLICE_VERSION: '0.10.3',
        CANTON_LOCALNET_PQS_VERSION: '3.7.4',
        CANTON_LOCALNET_PROTOCOL_VERSION: '37',
        CANTON_LOCALNET_SPLICE_REPO: `file://${repo}`,
      };
      const body =
        'QUICKSTART_DIR="$1"\nensure_splice_localnet_module\nconfigure_quickstart_localnet\n';

      runWithEnv(body, env, [quickstart]);
      runWithEnv(body, env, [quickstart]);

      const envLocal = readFileSync(resolve(quickstart, '.env.local'), 'utf8');
      expect(envLocal).toMatch(/^CANTON_PROTOCOL_VERSION=37$/m);
      expect(envLocal).toMatch(/^ALPHA_PROTOCOL_VERSION_ENV=$/m);
      expect(envLocal).toMatch(/^SPLICE_VERSION=0\.10\.3$/m);
      expect(envLocal).toMatch(/^PQS_VERSION=3\.7\.4$/m);
      expect(readFileSync(resolve(quickstart, '.env'), 'utf8')).toBe(
        'SPLICE_VERSION=0.10.3\nPQS_VERSION=3.7.4\n'
      );

      expect(readFileSync(resolve(keycloak, 'compose.yaml'), 'utf8')).toContain(
        'image: "nginx:${KEYCLOAK_NGINX_VERSION:-1.27.0}"'
      );
      for (const app of ['app-provider', 'app-user']) {
        const conf = readFileSync(resolve(keycloak, `conf/splice/${app}.conf`), 'utf8');
        expect(conf.match(/admin-api\.auth-config\.type = "none"/g)).toHaveLength(1);
        expect(conf).toContain(`canton.validator-apps.${app}-validator_backend.participant-client`);
      }

      // Splice's own Canton config is left alone; the SV app gets CANTON_PROTOCOL_VERSION instead.
      expect(
        readFileSync(resolve(quickstart, 'docker/modules/localnet/conf/canton/app.conf'), 'utf8')
      ).toBe('canton {}\n');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('localnet-cloud compose resource constraints', (): void => {
  function runComposeTest(
    quickstart: string,
    env: Record<string, string>,
    extraBody = ''
  ): { command: string; logs: string } {
    const output = execFileSync(
      'bash',
      [
        '-c',
        'source scripts/localnet-cloud.sh\n' +
          'QUICKSTART_DIR="$1"\n' +
          'run_quickstart_command() { printf "COMPOSE_CMD:%s\\n" "$1"; }\n' +
          extraBody +
          'run_infra_compose "up -d"\n',
        'localnet-cloud-test',
        quickstart,
      ],
      {
        cwd: REPO_ROOT,
        encoding: 'utf8',
        env: { PATH: process.env['PATH'] ?? '', HOME: process.env['HOME'] ?? '', ...env },
      }
    );
    const lines = output.trim().split('\n');
    const composeLine = lines.find((line) => line.startsWith('COMPOSE_CMD:'));
    const command = composeLine?.slice('COMPOSE_CMD:'.length) ?? '';
    const logs = lines.filter((line) => !line.startsWith('COMPOSE_CMD:')).join('\n');
    return { command, logs };
  }

  function createQuickstartWithConstraints(root: string, options: { keycloak?: boolean }): string {
    const quickstart = resolve(root, 'quickstart');
    const localnet = resolve(quickstart, 'docker/modules/localnet');
    mkdirSync(localnet, { recursive: true });
    writeFileSync(resolve(localnet, 'compose.yaml'), 'services: {}\n');
    writeFileSync(
      resolve(localnet, 'resource-constraints.yaml'),
      'services:\n  canton:\n    mem_limit: 4g\n'
    );
    if (options.keycloak) {
      const keycloak = resolve(quickstart, 'docker/modules/keycloak');
      mkdirSync(keycloak, { recursive: true });
      writeFileSync(resolve(keycloak, 'compose.yaml'), 'services: {}\n');
      writeFileSync(
        resolve(keycloak, 'resource-constraints.yaml'),
        'services:\n  keycloak:\n    mem_limit: 1g\n'
      );
    }
    writeFileSync(
      resolve(quickstart, '.env.local'),
      `AUTH_MODE=${options.keycloak ? 'oauth2' : 'shared-secret'}\n`
    );
    return quickstart;
  }

  it('includes LocalNet resource-constraints.yaml by default', (): void => {
    const root = mkdtempSync(resolve(tmpdir(), 'canton-localnet-compose-'));
    try {
      const quickstart = createQuickstartWithConstraints(root, {});
      const { command } = runComposeTest(quickstart, {});
      expect(command).toContain('-f "${LOCALNET_DIR}/compose.yaml"');
      expect(command).toContain('-f "${LOCALNET_DIR}/resource-constraints.yaml"');
      expect(command).not.toContain('keycloak/resource-constraints.yaml');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('omits resource-constraints.yaml when CANTON_LOCALNET_RESOURCE_CONSTRAINTS=false', (): void => {
    const root = mkdtempSync(resolve(tmpdir(), 'canton-localnet-compose-'));
    try {
      const quickstart = createQuickstartWithConstraints(root, { keycloak: true });
      const { command } = runComposeTest(quickstart, {
        CANTON_LOCALNET_RESOURCE_CONSTRAINTS: 'false',
      });
      expect(command).not.toContain('resource-constraints.yaml');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('appends CANTON_LOCALNET_COMPOSE_OVERRIDE last', (): void => {
    const root = mkdtempSync(resolve(tmpdir(), 'canton-localnet-compose-'));
    const override = resolve(root, 'override.yaml');
    writeFileSync(override, 'services: {}\n');
    try {
      const quickstart = createQuickstartWithConstraints(root, {});
      const { command } = runComposeTest(
        quickstart,
        {
          CANTON_LOCALNET_COMPOSE_OVERRIDE: override,
        },
        `PROJECT_ROOT="${root}"\n`
      );
      const overrideIndex = command.indexOf(`-f "${override}"`);
      const upIndex = command.indexOf('up -d');
      expect(overrideIndex).toBeGreaterThan(-1);
      expect(overrideIndex).toBeLessThan(upIndex);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('resolves a relative CANTON_LOCALNET_COMPOSE_OVERRIDE against PROJECT_ROOT', (): void => {
    const consumer = mkdtempSync(resolve(tmpdir(), 'canton-localnet-consumer-'));
    const overrideRel = 'ci/localnet-memory.override.yaml';
    const overrideAbs = resolve(consumer, overrideRel);
    mkdirSync(resolve(consumer, 'ci'), { recursive: true });
    writeFileSync(overrideAbs, 'services: {}\n');
    try {
      const quickstart = createQuickstartWithConstraints(consumer, {});
      const { command } = runComposeTest(
        quickstart,
        { CANTON_LOCALNET_COMPOSE_OVERRIDE: overrideRel },
        `PROJECT_ROOT="${consumer}"\n`
      );
      expect(command).toContain(`-f "${overrideAbs}"`);
      expect(command).not.toContain(`-f "${overrideRel}"`);
    } finally {
      rmSync(consumer, { recursive: true, force: true });
    }
  });

  it('includes Keycloak resource-constraints only in oauth2 mode', (): void => {
    const root = mkdtempSync(resolve(tmpdir(), 'canton-localnet-compose-'));
    try {
      const quickstart = createQuickstartWithConstraints(root, { keycloak: true });
      const { command } = runComposeTest(quickstart, {});
      expect(command).toContain('-f "${MODULES_DIR}/keycloak/resource-constraints.yaml"');
      const sharedSecretRoot = mkdtempSync(resolve(tmpdir(), 'canton-localnet-compose-'));
      const sharedQuickstart = createQuickstartWithConstraints(sharedSecretRoot, {
        keycloak: true,
      });
      writeFileSync(resolve(sharedQuickstart, '.env.local'), 'AUTH_MODE=shared-secret\n');
      const shared = runComposeTest(sharedQuickstart, {});
      expect(shared.command).not.toContain('keycloak/resource-constraints.yaml');
      rmSync(sharedSecretRoot, { recursive: true, force: true });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('skips a missing resource-constraints file with a log line', (): void => {
    const root = mkdtempSync(resolve(tmpdir(), 'canton-localnet-compose-'));
    const quickstart = resolve(root, 'quickstart');
    const localnet = resolve(quickstart, 'docker/modules/localnet');
    mkdirSync(localnet, { recursive: true });
    writeFileSync(resolve(localnet, 'compose.yaml'), 'services: {}\n');
    writeFileSync(resolve(quickstart, '.env.local'), 'AUTH_MODE=oauth2\n');
    try {
      const { command, logs } = runComposeTest(quickstart, {});
      expect(command).not.toContain('resource-constraints.yaml');
      expect(logs).toContain('Missing');
      expect(logs).toContain('resource-constraints.yaml');
      expect(logs).toContain('skipping');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('localnet-cloud profile setup', (): void => {
  function runSetup(quickstart: string, env: Record<string, string>): string {
    return execFileSync(
      'bash',
      [
        '-c',
        'source scripts/localnet-cloud.sh\n' +
          'QUICKSTART_DIR="$1"\n' +
          // Any Gradle or make call would hit public registries; fail loudly if one happens.
          'make() { echo "unexpected make $*" >&2; return 99; }\n' +
          'run_quickstart_setup',
        'localnet-cloud-test',
        quickstart,
      ],
      { cwd: REPO_ROOT, encoding: 'utf8', env: { PATH: process.env['PATH'] ?? '', ...env } }
    );
  }

  it('writes the cn-quickstart profile keys without running make setup', (): void => {
    const quickstart = mkdtempSync(resolve(tmpdir(), 'canton-localnet-setup-'));
    try {
      runSetup(quickstart, { CANTON_LOCALNET_AUTH_MODE: 'oauth2', USER: 'runner' });
      const values = readFileSync(resolve(quickstart, '.env.local'), 'utf8')
        .split('\n')
        .filter((line) => line !== '');
      expect(values).toEqual([
        'OBSERVABILITY_ENABLED=true',
        'AUTH_MODE=oauth2',
        'PARTY_HINT=quickstart-runner-1',
        'TEST_MODE=off',
      ]);
    } finally {
      rmSync(quickstart, { recursive: true, force: true });
    }
  });

  it('updates existing keys in place and keeps unrelated ones', (): void => {
    const quickstart = mkdtempSync(resolve(tmpdir(), 'canton-localnet-setup-'));
    const envFile = resolve(quickstart, '.env.local');
    writeFileSync(envFile, 'SPLICE_VERSION=0.6.14\nAUTH_MODE=oauth2\nPARTY_HINT=old-hint-1\n');
    try {
      runSetup(quickstart, { CANTON_LOCALNET_AUTH_MODE: 'shared-secret', USER: 'ci-user.42' });
      const values = readFileSync(envFile, 'utf8')
        .split('\n')
        .filter((line) => line !== '');
      expect(values).toEqual([
        'SPLICE_VERSION=0.6.14',
        'AUTH_MODE=shared-secret',
        'PARTY_HINT=quickstart-ciuser-1',
        'OBSERVABILITY_ENABLED=true',
        'TEST_MODE=off',
      ]);
    } finally {
      rmSync(quickstart, { recursive: true, force: true });
    }
  });

  it('falls back to a valid party hint when no user name is set', (): void => {
    const quickstart = mkdtempSync(resolve(tmpdir(), 'canton-localnet-setup-'));
    try {
      runSetup(quickstart, { CANTON_LOCALNET_AUTH_MODE: 'oauth2' });
      expect(readFileSync(resolve(quickstart, '.env.local'), 'utf8')).toContain(
        'PARTY_HINT=quickstart-localnet-1'
      );
    } finally {
      rmSync(quickstart, { recursive: true, force: true });
    }
  });

  it('rejects an unsupported auth mode', (): void => {
    const quickstart = mkdtempSync(resolve(tmpdir(), 'canton-localnet-setup-'));
    try {
      expect(() =>
        runSetup(quickstart, { CANTON_LOCALNET_AUTH_MODE: 'none', USER: 'runner' })
      ).toThrow();
    } finally {
      rmSync(quickstart, { recursive: true, force: true });
    }
  });
});
