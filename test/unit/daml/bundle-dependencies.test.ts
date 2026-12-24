import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  bundleDependenciesForTarget,
  createRootIndex,
  parseDamlJsBundleConfig,
  resolveDamlJsBundleConfig,
  BUNDLE_PRESET_IDS,
} from '../../../src/daml/codegen';

function writePair(dir: string, base: string, js: string, dts = 'export {};\n'): void {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `${base}.js`), js);
  writeFileSync(join(dir, `${base}.d.ts`), dts);
}

function scaffoldRepo(): string {
  const root = mkdtempSync(join(tmpdir(), 'daml-js-bundle-'));
  writeFileSync(join(root, 'multi-package.yaml'), `packages:\n- DemoPkg\n`);
  mkdirSync(join(root, 'DemoPkg'), { recursive: true });
  writeFileSync(
    join(root, 'DemoPkg', 'daml.yaml'),
    `name: DemoPkg
version: 0.0.1
source: daml
dependencies:
- daml-prim
- daml-stdlib
codegen:
  js:
    output-directory: ../generated/js/DemoPkg-0.0.1
`
  );
  writeFileSync(
    join(root, 'package.json'),
    JSON.stringify({ name: '@fairmint/demo-daml-js', version: '0.0.1' }, null, 2)
  );
  return root;
}

function scaffoldGeneratedPackage(root: string): string {
  const pkgDir = join(root, 'generated', 'js', 'DemoPkg-0.0.1');
  const libDir = join(pkgDir, 'lib');
  writePair(
    join(libDir, 'Demo'),
    'module',
    `"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
var template = require('daml.js/ghc-stdlib-DA-Internal-Template-1.0.0');
var time = require('daml.js/daml-stdlib-DA-Time-Types-1.0.0');
exports.Demo = { template: template, time: time };
`
  );
  writePair(
    libDir,
    'index',
    `"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
var Demo = require('./Demo');
exports.Demo = Demo;
`,
    `import * as Demo from './Demo';
export { Demo } ;
`
  );
  writeFileSync(
    join(pkgDir, 'package.json'),
    JSON.stringify(
      {
        name: '@fairmint/demo-daml-js',
        version: '0.0.1',
        dependencies: {
          'daml.js/ghc-stdlib-DA-Internal-Template-1.0.0':
            'file:../ghc-stdlib-DA-Internal-Template-1.0.0',
          'daml.js/daml-stdlib-DA-Time-Types-1.0.0': 'file:../daml-stdlib-DA-Time-Types-1.0.0',
        },
      },
      null,
      4
    )
  );
  return pkgDir;
}

function scaffoldDependencyTemplates(root: string): void {
  const jsRoot = join(root, 'generated', 'js');

  writePair(
    join(jsRoot, 'ghc-stdlib-DA-Internal-Template-1.0.0', 'lib', 'DA', 'Internal', 'Template'),
    'module',
    `"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.Archive = { encode: function () { return {}; } };
`,
    `export declare const Archive: { encode: () => object };\n`
  );

  writePair(
    join(jsRoot, 'daml-stdlib-DA-Time-Types-1.0.0', 'lib', 'DA', 'Time', 'Types'),
    'module',
    `"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.RelTime = {};
`,
    `export declare const RelTime: object;\n`
  );
  writePair(
    join(jsRoot, 'daml-stdlib-DA-Time-Types-1.0.0', 'lib', 'DA', 'Time', 'Types'),
    'index',
    `"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
function __export(m) { for (var p in m) exports[p] = m[p]; }
__export(require('./module'));
`,
    `export * from './module';\n`
  );
}

describe('daml-js-bundle config', (): void => {
  it('parses presets, pins, and rootIndex', (): void => {
    const parsed = parseDamlJsBundleConfig(
      {
        presets: ['da-internal-template', 'amulet', 'da-time-types'],
        pins: { amulet: '0.1.19' },
        rootIndex: {
          sourcePackage: { namePrefix: 'Demo' },
          copy: ['Demo', 'DA'],
          namespaces: ['Demo', 'DA'],
          templateConstants: {
            DEMO_TEMPLATES: {
              demo: {
                from: './Demo/module',
                binding: 'Demo',
              },
            },
          },
          postBundlePresets: ['da-time-types'],
        },
      },
      'test'
    );
    expect(parsed.presets).toEqual(['da-internal-template', 'amulet', 'da-time-types']);
    expect(parsed.pins?.amulet).toBe('0.1.19');
    expect(parsed.rootIndex?.namespaces).toEqual(['Demo', 'DA']);
  });

  it('rejects unknown preset ids', (): void => {
    expect(() => parseDamlJsBundleConfig({ presets: ['permissioned-assets'] }, 'test')).toThrow(
      /Invalid test.presets\[0\]/
    );
  });

  it('rejects unsafe rootIndex.outputDir and copy paths', (): void => {
    expect(() =>
      parseDamlJsBundleConfig(
        {
          rootIndex: {
            outputDir: '../outside',
            sourcePackage: { namePrefix: 'Demo' },
            copy: ['Demo'],
            namespaces: ['Demo'],
          },
        },
        'test'
      )
    ).toThrow(/Unsafe test\.rootIndex\.outputDir/);

    expect(() =>
      parseDamlJsBundleConfig(
        {
          rootIndex: {
            outputDir: 'dist',
            sourcePackage: { namePrefix: 'Demo' },
            copy: ['Demo'],
            namespaces: ['Demo'],
          },
        },
        'test'
      )
    ).toThrow(/must resolve to a directory named "lib"/);

    expect(() =>
      parseDamlJsBundleConfig(
        {
          rootIndex: {
            sourcePackage: { namePrefix: 'Demo' },
            copy: ['../escape'],
            namespaces: ['Demo'],
          },
        },
        'test'
      )
    ).toThrow(/Unsafe test\.rootIndex\.copy\[0\]/);
  });

  it('accepts nested outputDir when basename is lib', (): void => {
    const parsed = parseDamlJsBundleConfig(
      {
        rootIndex: {
          outputDir: 'packages/demo/lib',
          sourcePackage: { namePrefix: 'Demo' },
          copy: ['Demo'],
          namespaces: ['Demo'],
        },
      },
      'test'
    );
    expect(parsed.rootIndex?.outputDir).toBe('packages/demo/lib');
  });

  it('resolves daml-js-bundle.json with defaults', (): void => {
    const root = mkdtempSync(join(tmpdir(), 'bundle-config-'));
    try {
      writeFileSync(
        join(root, 'daml-js-bundle.json'),
        JSON.stringify({
          presets: ['da-internal-template', 'da-time-types'],
          pins: { amulet: '0.1.20' },
        })
      );
      const resolved = resolveDamlJsBundleConfig({ rootDir: root });
      expect(resolved.pins.amulet).toBe('0.1.20');
      expect(resolved.pins.tokenStandardUtils).toBe('2.0.0');
      expect(resolved.presets[0]).toBe('da-internal-template');
      expect(resolved.presets).toContain('da-time-types');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('defaults to all built-in presets when allowMissing', (): void => {
    const root = mkdtempSync(join(tmpdir(), 'bundle-missing-'));
    try {
      const resolved = resolveDamlJsBundleConfig({ rootDir: root, allowMissing: true });
      expect(resolved.presets).toEqual([...BUNDLE_PRESET_IDS]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('bundleDependenciesForTarget', (): void => {
  it('bundles detected stdlib deps and rewrites imports', (): void => {
    const root = scaffoldRepo();
    try {
      scaffoldDependencyTemplates(root);
      const pkgDir = scaffoldGeneratedPackage(root);

      const applied = bundleDependenciesForTarget({
        targetDir: pkgDir,
        generatedJsDir: join(root, 'generated', 'js'),
        pins: { amulet: '0.1.19', tokenStandardUtils: '2.0.0' },
        presets: ['da-internal-template', 'da-time-types'],
      });

      expect(applied).toEqual(['da-internal-template', 'da-time-types']);
      expect(existsSync(join(pkgDir, 'lib/DA/Internal/Template/module.js'))).toBe(true);
      expect(
        existsSync(join(pkgDir, 'lib/__bundled__/ghc-stdlib-DA-Internal-Template/index.js'))
      ).toBe(true);
      expect(existsSync(join(pkgDir, 'lib/DA/Time/Types/module.js'))).toBe(true);

      // A namespace, because generated code names types through it and a constant has none.
      expect(
        readFileSync(join(pkgDir, 'lib/__bundled__/daml-stdlib-DA-Time-Types/index.d.ts'), 'utf8')
      ).toBe(`import * as mod from '../../DA/Time/Types';
export declare namespace DA.Time {
  export import Types = mod;
}
`);

      const demoJs = readFileSync(join(pkgDir, 'lib/Demo/module.js'), 'utf8');
      expect(demoJs).toContain('__bundled__/ghc-stdlib-DA-Internal-Template');
      expect(demoJs).toContain('__bundled__/daml-stdlib-DA-Time-Types');
      expect(demoJs).not.toContain('daml.js/ghc-stdlib-DA-Internal-Template-1.0.0');

      const pkgJson = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8')) as {
        dependencies?: Record<string, string>;
      };
      expect(
        pkgJson.dependencies?.['daml.js/ghc-stdlib-DA-Internal-Template-1.0.0']
      ).toBeUndefined();
      expect(pkgJson.dependencies?.['daml.js/daml-stdlib-DA-Time-Types-1.0.0']).toBeUndefined();

      const mainIndex = readFileSync(join(pkgDir, 'lib/index.js'), 'utf8');
      expect(mainIndex).toContain("require('./DA')");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('does not enable featured-app-v2 without amulet', (): void => {
    const root = scaffoldRepo();
    try {
      scaffoldDependencyTemplates(root);
      const pkgDir = scaffoldGeneratedPackage(root);
      // The amulet template references v2, but the package does not use amulet.
      writePair(
        join(root, 'generated/js/splice-amulet-0.1.19/lib/Splice/Amulet'),
        'module',
        `"use strict";
require('daml.js/splice-api-featured-app-v2-1.0.0');
`
      );

      const applied = bundleDependenciesForTarget({
        targetDir: pkgDir,
        generatedJsDir: join(root, 'generated', 'js'),
        pins: { amulet: '0.1.19', tokenStandardUtils: '2.0.0' },
        presets: ['da-internal-template', 'featured-app-v2', 'amulet'],
      });

      expect(applied).toEqual(['da-internal-template']);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('does not rewrite or strip deps when preset source is missing', (): void => {
    const root = scaffoldRepo();
    try {
      scaffoldDependencyTemplates(root);
      rmSync(join(root, 'generated', 'js', 'daml-stdlib-DA-Time-Types-1.0.0'), {
        recursive: true,
        force: true,
      });
      const pkgDir = scaffoldGeneratedPackage(root);

      const applied = bundleDependenciesForTarget({
        targetDir: pkgDir,
        generatedJsDir: join(root, 'generated', 'js'),
        pins: { amulet: '0.1.19', tokenStandardUtils: '2.0.0' },
        presets: ['da-internal-template', 'da-time-types'],
        forcePresets: ['da-time-types'],
      });

      expect(applied).toEqual(['da-internal-template']);
      expect(existsSync(join(pkgDir, 'lib/__bundled__/daml-stdlib-DA-Time-Types'))).toBe(false);

      const demoJs = readFileSync(join(pkgDir, 'lib/Demo/module.js'), 'utf8');
      expect(demoJs).toContain("require('daml.js/daml-stdlib-DA-Time-Types-1.0.0')");
      expect(demoJs).not.toContain('__bundled__/daml-stdlib-DA-Time-Types');
      expect(demoJs).toContain('__bundled__/ghc-stdlib-DA-Internal-Template');

      const pkgJson = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8')) as {
        dependencies?: Record<string, string>;
      };
      expect(pkgJson.dependencies?.['daml.js/daml-stdlib-DA-Time-Types-1.0.0']).toBe(
        'file:../daml-stdlib-DA-Time-Types-1.0.0'
      );
      expect(
        pkgJson.dependencies?.['daml.js/ghc-stdlib-DA-Internal-Template-1.0.0']
      ).toBeUndefined();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('partial splice-token-v1 only rewrites packages that copied', (): void => {
    const root = scaffoldRepo();
    try {
      scaffoldDependencyTemplates(root);
      const pkgDir = scaffoldGeneratedPackage(root);

      // Create only HoldingV1; the other five token packages stay missing.
      writePair(
        join(root, 'generated/js/splice-api-token-holding-v1-1.0.0/lib/Splice/Api/Token/HoldingV1'),
        'module',
        `"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.Holding = {};
`,
        `export declare const Holding: object;\n`
      );
      writePair(
        join(root, 'generated/js/splice-api-token-holding-v1-1.0.0/lib/Splice/Api/Token/HoldingV1'),
        'index',
        `"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
function __export(m) { for (var p in m) exports[p] = m[p]; }
__export(require('./module'));
`,
        `export * from './module';\n`
      );

      writePair(
        join(pkgDir, 'lib', 'Demo'),
        'module',
        `"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
var holding = require('daml.js/splice-api-token-holding-v1-1.0.0');
var burnMint = require('daml.js/splice-api-token-burn-mint-v1-1.0.0');
exports.Demo = { holding: holding, burnMint: burnMint };
`
      );
      writeFileSync(
        join(pkgDir, 'package.json'),
        JSON.stringify(
          {
            name: '@fairmint/demo-daml-js',
            version: '0.0.1',
            dependencies: {
              'daml.js/splice-api-token-holding-v1-1.0.0':
                'file:../splice-api-token-holding-v1-1.0.0',
              'daml.js/splice-api-token-burn-mint-v1-1.0.0':
                'file:../splice-api-token-burn-mint-v1-1.0.0',
            },
          },
          null,
          4
        )
      );

      const applied = bundleDependenciesForTarget({
        targetDir: pkgDir,
        generatedJsDir: join(root, 'generated', 'js'),
        pins: { amulet: '0.1.19', tokenStandardUtils: '2.0.0' },
        presets: ['splice-token-v1'],
        forcePresets: ['splice-token-v1'],
      });

      expect(applied).toEqual(['splice-token-v1']);
      expect(existsSync(join(pkgDir, 'lib/Splice/Api/Token/HoldingV1/module.js'))).toBe(true);
      expect(existsSync(join(pkgDir, 'lib/__bundled__/splice-api-token-holding-v1'))).toBe(true);
      expect(existsSync(join(pkgDir, 'lib/__bundled__/splice-api-token-burn-mint-v1'))).toBe(false);
      expect(existsSync(join(pkgDir, 'lib/Splice/Api/Token/BurnMintV1'))).toBe(false);

      const demoJs = readFileSync(join(pkgDir, 'lib/Demo/module.js'), 'utf8');
      expect(demoJs).toContain('__bundled__/splice-api-token-holding-v1');
      expect(demoJs).toContain("require('daml.js/splice-api-token-burn-mint-v1-1.0.0')");
      expect(demoJs).not.toContain('__bundled__/splice-api-token-burn-mint-v1');

      const pkgJson = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8')) as {
        dependencies?: Record<string, string>;
      };
      expect(pkgJson.dependencies?.['daml.js/splice-api-token-holding-v1-1.0.0']).toBeUndefined();
      expect(pkgJson.dependencies?.['daml.js/splice-api-token-burn-mint-v1-1.0.0']).toBe(
        'file:../splice-api-token-burn-mint-v1-1.0.0'
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('bundles the V1 modules a package needs through splice-token-v2', (): void => {
    const root = scaffoldRepo();
    try {
      scaffoldDependencyTemplates(root);
      const pkgDir = scaffoldGeneratedPackage(root);
      const writeTokenModule = (dirName: string, moduleName: string, imports: string): void =>
        writePair(
          join(root, 'generated/js', dirName, 'lib/Splice/Api/Token', moduleName),
          'module',
          `"use strict";\n${imports}exports.loaded = true;\n`
        );
      writeTokenModule('splice-api-token-holding-v1-1.0.0', 'HoldingV1', '');
      writeTokenModule(
        'splice-api-token-holding-v2-1.0.0',
        'HoldingV2',
        "require('@fairmint/splice-api-token-holding-v1-1.0.0');\n"
      );
      writePair(
        join(pkgDir, 'lib', 'Demo'),
        'module',
        `"use strict";\nrequire('@fairmint/splice-api-token-holding-v2-1.0.0');\n`
      );

      const applied = bundleDependenciesForTarget({
        targetDir: pkgDir,
        generatedJsDir: join(root, 'generated', 'js'),
        pins: { amulet: '0.1.19', tokenStandardUtils: '2.0.0' },
        presets: ['splice-token-v2', 'splice-token-v1'],
      });

      expect(applied).toEqual(['splice-token-v1', 'splice-token-v2']);
      expect(readFileSync(join(pkgDir, 'lib/Demo/module.js'), 'utf8')).toContain(
        '__bundled__/splice-api-token-holding-v2'
      );
      expect(
        readFileSync(join(pkgDir, 'lib/Splice/Api/Token/HoldingV2/module.js'), 'utf8')
      ).toContain('__bundled__/splice-api-token-holding-v1');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('createRootIndex', (): void => {
  it('merges configured namespaces and template constants', (): void => {
    const root = scaffoldRepo();
    try {
      scaffoldDependencyTemplates(root);
      const pkgDir = scaffoldGeneratedPackage(root);
      bundleDependenciesForTarget({
        targetDir: pkgDir,
        generatedJsDir: join(root, 'generated', 'js'),
        pins: { amulet: '0.1.19', tokenStandardUtils: '2.0.0' },
        presets: ['da-internal-template', 'da-time-types'],
      });

      // Add a Demo binding with templateId for constant generation.
      writePair(
        join(pkgDir, 'lib', 'Demo'),
        'module',
        `"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.Demo = { templateId: 'Demo:Demo:Demo' };
`,
        `export declare const Demo: { templateId: string };\n`
      );

      writeFileSync(
        join(root, 'daml-js-bundle.json'),
        JSON.stringify(
          {
            presets: ['da-internal-template', 'da-time-types'],
            rootIndex: {
              sourcePackage: { namePrefix: 'Demo' },
              copy: ['Demo', 'DA', '__bundled__'],
              namespaces: ['Demo', 'DA'],
              templateConstants: {
                DEMO_TEMPLATES: {
                  demo: { from: './Demo/module', binding: 'Demo' },
                },
              },
              postBundlePresets: ['da-time-types'],
            },
          },
          null,
          2
        )
      );

      const result = createRootIndex({ rootDir: root });
      expect(result.outputDir).toBe(join(root, 'lib'));
      expect(existsSync(join(root, 'lib/Demo/module.js'))).toBe(true);
      expect(existsSync(join(root, 'lib/DA/Internal/Template/module.js'))).toBe(true);

      const indexJs = readFileSync(join(root, 'lib/index.js'), 'utf8');
      expect(indexJs).toContain("require('./Demo')");
      expect(indexJs).toContain('DEMO_TEMPLATES');
      expect(indexJs).toContain('Demo.templateId');

      const indexDts = readFileSync(join(root, 'lib/index.d.ts'), 'utf8');
      expect(indexDts).toContain('export { Demo, DA }');
      expect(indexDts).toContain('DEMO_TEMPLATES');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('does not rewrite failed postBundlePresets onto missing __bundled__ paths', (): void => {
    const root = scaffoldRepo();
    try {
      scaffoldDependencyTemplates(root);
      // Without DA Time Types, the postBundlePresets entry cannot apply.
      rmSync(join(root, 'generated', 'js', 'daml-stdlib-DA-Time-Types-1.0.0'), {
        recursive: true,
        force: true,
      });
      const pkgDir = scaffoldGeneratedPackage(root);
      bundleDependenciesForTarget({
        targetDir: pkgDir,
        generatedJsDir: join(root, 'generated', 'js'),
        pins: { amulet: '0.1.19', tokenStandardUtils: '2.0.0' },
        presets: ['da-internal-template'],
      });

      writeFileSync(
        join(root, 'daml-js-bundle.json'),
        JSON.stringify(
          {
            presets: ['da-internal-template'],
            rootIndex: {
              sourcePackage: { namePrefix: 'Demo' },
              copy: ['Demo', 'DA', '__bundled__'],
              namespaces: ['Demo', 'DA'],
              postBundlePresets: ['da-time-types'],
            },
          },
          null,
          2
        )
      );

      createRootIndex({ rootDir: root });

      expect(existsSync(join(root, 'lib/__bundled__/daml-stdlib-DA-Time-Types'))).toBe(false);
      const demoJs = readFileSync(join(root, 'lib/Demo/module.js'), 'utf8');
      expect(demoJs).toContain("require('daml.js/daml-stdlib-DA-Time-Types-1.0.0')");
      expect(demoJs).not.toContain('__bundled__/daml-stdlib-DA-Time-Types');
      expect(demoJs).toContain('__bundled__/ghc-stdlib-DA-Internal-Template');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
