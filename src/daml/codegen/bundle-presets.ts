/**
 * Built-in stdlib / Splice dependency presets for DAML→JS bundling.
 * Never name product packages here; consumers select presets in `daml-js-bundle.json`.
 */

import * as fs from 'node:fs';
import * as path from 'node:path';
import type { GeneratedImportRewriteRule } from './generated-output-helpers';
import { writeGeneratedOutputPair } from './generated-output-helpers';
import { copyDirectory, createDirectoryIfNotExists, createNamespaceIndexDts } from './bundle-fs';

export const BUNDLE_PRESET_IDS = [
  'da-internal-template',
  'featured-app-v1',
  'featured-app-v2',
  'amulet',
  'da-time-types',
  'da-types',
  'da-set-types',
  'splice-token-v1',
  'splice-token-v2',
  'splice-token-standard-utils',
] as const;

export type BundlePresetId = (typeof BUNDLE_PRESET_IDS)[number];

export interface BundlePins {
  amulet: string;
  tokenStandardUtils: string;
}

export interface BundleApplyContext {
  targetDir: string;
  generatedJsDir: string;
  pins: BundlePins;
  /** Whether amulet will be / was requested for this package (affects featured-app-v2). */
  willBundleAmulet: boolean;
}

function importVariants(packageNameWithVersion: string): string[] {
  return [
    `daml.js/${packageNameWithVersion}`,
    `@daml.js/${packageNameWithVersion}`,
    `@fairmint/${packageNameWithVersion}`,
  ];
}

function packageDir(generatedJsDir: string, nameWithVersion: string): string {
  return path.join(generatedJsDir, nameWithVersion);
}

function ensureWrapper(targetDir: string, wrapperName: string, js: string, dts: string): void {
  const wrapperDir = path.join(targetDir, 'lib', '__bundled__', wrapperName);
  writeGeneratedOutputPair(wrapperDir, 'index', { js, dts });
}

function writeModuleIndexPair(dirPath: string): void {
  writeGeneratedOutputPair(dirPath, 'index', {
    js: `"use strict";
/* eslint-disable-next-line no-unused-vars */
function __export(m) {
/* eslint-disable-next-line no-prototype-builtins */
    for (var p in m) if (!exports.hasOwnProperty(p)) exports[p] = m[p];
}
Object.defineProperty(exports, "__esModule", { value: true });
__export(require('./module'));
`,
    dts: `export * from './module';
`,
  });
}

function writeNamespaceChildPair(dirPath: string, childName: string): void {
  writeGeneratedOutputPair(dirPath, 'index', {
    js: `"use strict";
/* eslint-disable-next-line no-unused-vars */
function __export(m) {
/* eslint-disable-next-line no-prototype-builtins */
    for (var p in m) if (!exports.hasOwnProperty(p)) exports[p] = m[p];
}
Object.defineProperty(exports, "__esModule", { value: true });
var ${childName} = require('./${childName}');
exports.${childName} = ${childName};
`,
    dts: createNamespaceIndexDts([childName]),
  });
}

/**
 * Declare a module under a dotted name, as namespaces rather than as a typed constant: generated
 * code uses the name for types too. A constant has none, so every nested record would be `any` for
 * a consumer with `skipLibCheck`.
 */
function moduleAsNamespaceDts(names: readonly string[], modulePath: string): string {
  return `import * as mod from '${modulePath}';
export declare namespace ${names.slice(0, -1).join('.')} {
  export import ${names.slice(-1).join('')} = mod;
}`;
}

function copyModuleTreeOrWarn(sourceDir: string, destDir: string, label: string): boolean {
  if (!fs.existsSync(sourceDir)) {
    console.log(`⚠️  ${label} not found at ${sourceDir}`);
    return false;
  }
  copyDirectory(sourceDir, destDir);
  return true;
}

export interface BundlePresetDefinition {
  id: BundlePresetId;
  /** Import strings used for detection. */
  importSpecs: (pins: BundlePins) => string[];
  /** Absolute paths under targetDir that count as "already bundled" for detection. */
  detectionTargets: (targetDir: string) => string[];
  /** Artifact dirs cleared before detection (subset of getBundledArtifactDirs). */
  clearDirs?: (targetDir: string) => string[];
  /** Overrides whether this preset applies. Default: `detected`. */
  shouldApply?: (ctx: BundleApplyContext, detected: boolean) => boolean;
  /**
   * Copy bundled sources into the target package. Return `false` when required generated
   * sources are missing, so callers leave the original imports and dependencies intact.
   */
  apply: (ctx: BundleApplyContext) => boolean;
  rewriteRules: (targetDir: string, pins: BundlePins) => GeneratedImportRewriteRule[];
}

function amuletPackageName(pins: BundlePins): string {
  return `splice-amulet-${pins.amulet}`;
}

function tokenStandardUtilsPackageName(pins: BundlePins): string {
  return `splice-token-standard-utils-${pins.tokenStandardUtils}`;
}

function amuletModuleReferencesFeaturedAppV2(content: string): boolean {
  return (
    content.includes('daml.js/splice-api-featured-app-v2-1.0.0') ||
    content.includes('@daml.js/splice-api-featured-app-v2-1.0.0') ||
    content.includes('@fairmint/splice-api-featured-app-v2-1.0.0')
  );
}

function packageNeedsFeaturedAppV2(ctx: BundleApplyContext): boolean {
  const embeddedAmulet = path.join(ctx.targetDir, 'lib/Splice/Amulet/module.js');
  if (fs.existsSync(embeddedAmulet)) {
    return amuletModuleReferencesFeaturedAppV2(fs.readFileSync(embeddedAmulet, 'utf8'));
  }
  if (ctx.willBundleAmulet) {
    const templateAmulet = path.join(
      packageDir(ctx.generatedJsDir, amuletPackageName(ctx.pins)),
      'lib/Splice/Amulet/module.js'
    );
    return (
      fs.existsSync(templateAmulet) &&
      amuletModuleReferencesFeaturedAppV2(fs.readFileSync(templateAmulet, 'utf8'))
    );
  }
  return false;
}

interface TokenApiPackage {
  dirName: string;
  relModule: string;
  wrapperKey: string;
  wrapperName: string;
}

const TOKEN_V1_PACKAGES: TokenApiPackage[] = [
  {
    dirName: 'splice-api-token-burn-mint-v1-1.0.0',
    relModule: 'lib/Splice/Api/Token/BurnMintV1',
    wrapperKey: 'BurnMintV1',
    wrapperName: 'splice-api-token-burn-mint-v1',
  },
  {
    dirName: 'splice-api-token-metadata-v1-1.0.0',
    relModule: 'lib/Splice/Api/Token/MetadataV1',
    wrapperKey: 'MetadataV1',
    wrapperName: 'splice-api-token-metadata-v1',
  },
  {
    dirName: 'splice-api-token-holding-v1-1.0.0',
    relModule: 'lib/Splice/Api/Token/HoldingV1',
    wrapperKey: 'HoldingV1',
    wrapperName: 'splice-api-token-holding-v1',
  },
  {
    dirName: 'splice-api-token-allocation-instruction-v1-1.0.0',
    relModule: 'lib/Splice/Api/Token/AllocationInstructionV1',
    wrapperKey: 'AllocationInstructionV1',
    wrapperName: 'splice-api-token-allocation-instruction-v1',
  },
  {
    dirName: 'splice-api-token-transfer-instruction-v1-1.0.0',
    relModule: 'lib/Splice/Api/Token/TransferInstructionV1',
    wrapperKey: 'TransferInstructionV1',
    wrapperName: 'splice-api-token-transfer-instruction-v1',
  },
  {
    dirName: 'splice-api-token-allocation-v1-1.0.0',
    relModule: 'lib/Splice/Api/Token/AllocationV1',
    wrapperKey: 'AllocationV1',
    wrapperName: 'splice-api-token-allocation-v1',
  },
];

const TOKEN_V2_PACKAGES: TokenApiPackage[] = [
  {
    dirName: 'splice-api-token-holding-v2-1.0.0',
    relModule: 'lib/Splice/Api/Token/HoldingV2',
    wrapperKey: 'HoldingV2',
    wrapperName: 'splice-api-token-holding-v2',
  },
  {
    dirName: 'splice-api-token-transfer-instruction-v2-1.0.0',
    relModule: 'lib/Splice/Api/Token/TransferInstructionV2',
    wrapperKey: 'TransferInstructionV2',
    wrapperName: 'splice-api-token-transfer-instruction-v2',
  },
  {
    dirName: 'splice-api-token-transfer-events-v2-1.0.0',
    relModule: 'lib/Splice/Api/Token/TransferEventsV2',
    wrapperKey: 'TransferEventsV2',
    wrapperName: 'splice-api-token-transfer-events-v2',
  },
  {
    dirName: 'splice-api-token-allocation-v2-1.0.0',
    relModule: 'lib/Splice/Api/Token/AllocationV2',
    wrapperKey: 'AllocationV2',
    wrapperName: 'splice-api-token-allocation-v2',
  },
  {
    dirName: 'splice-api-token-allocation-instruction-v2-1.0.0',
    relModule: 'lib/Splice/Api/Token/AllocationInstructionV2',
    wrapperKey: 'AllocationInstructionV2',
    wrapperName: 'splice-api-token-allocation-instruction-v2',
  },
  {
    dirName: 'splice-api-token-allocation-request-v2-1.0.0',
    relModule: 'lib/Splice/Api/Token/AllocationRequestV2',
    wrapperKey: 'AllocationRequestV2',
    wrapperName: 'splice-api-token-allocation-request-v2',
  },
];

/**
 * A preset that bundles Splice token interface packages, one module each. Any of `detectPackages`
 * in the generated code selects it.
 */
function tokenApiPreset(
  id: BundlePresetId,
  packages: TokenApiPackage[],
  detectPackages: TokenApiPackage[] = packages
): BundlePresetDefinition {
  return {
    id,
    importSpecs: () => detectPackages.flatMap((pkg) => importVariants(pkg.dirName)),
    detectionTargets: (targetDir) => [
      ...packages.map((pkg) => path.join(targetDir, pkg.relModule)),
      ...packages.map((pkg) => path.join(targetDir, 'lib', '__bundled__', pkg.wrapperName)),
    ],
    apply: (ctx) => {
      console.log(`📦 Bundling ${id} dependencies...`);
      const copied: TokenApiPackage[] = [];
      for (const pkg of packages) {
        const sourceDir = path.join(packageDir(ctx.generatedJsDir, pkg.dirName), pkg.relModule);
        const destDir = path.join(ctx.targetDir, pkg.relModule);
        if (fs.existsSync(sourceDir)) {
          copyDirectory(sourceDir, destDir);
          console.log(`✅ Copied ${pkg.wrapperName}`);
          copied.push(pkg);
        } else {
          console.log(`⚠️  ${pkg.wrapperName} not found at ${sourceDir}`);
        }
      }

      if (copied.length === 0) {
        console.log(`⚠️  No ${id} source packages found`);
        return false;
      }

      if (copied.length < packages.length) {
        console.log(
          `⚠️  Partial ${id} bundle: ${copied.length}/${packages.length} packages copied`
        );
      }

      // Wrap only the copied packages; rewriteRules filters the same way.
      for (const pkg of copied) {
        const relPath = `../../Splice/Api/Token/${pkg.wrapperKey}`;
        ensureWrapper(
          ctx.targetDir,
          pkg.wrapperName,
          `"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
var mod = require('${relPath}');
Object.assign(exports, mod);
exports.Splice = { Api: { Token: { ${pkg.wrapperKey}: mod } } };
`,
          `export * from '${relPath}';
${moduleAsNamespaceDts(['Splice', 'Api', 'Token', pkg.wrapperKey], relPath)}
`
        );
      }
      return true;
    },
    rewriteRules: (targetDir) =>
      packages
        .filter((pkg) => fs.existsSync(path.join(targetDir, pkg.relModule)))
        .map((pkg) => ({
          importPaths: importVariants(pkg.dirName),
          resolveTarget: () => path.join(targetDir, 'lib/__bundled__', pkg.wrapperName),
        })),
  };
}

export const BUNDLE_PRESETS: Record<BundlePresetId, BundlePresetDefinition> = {
  'da-internal-template': {
    id: 'da-internal-template',
    importSpecs: () => importVariants('ghc-stdlib-DA-Internal-Template-1.0.0'),
    detectionTargets: (targetDir) => [
      path.join(targetDir, 'lib', 'DA', 'Internal', 'Template'),
      path.join(targetDir, 'lib', '__bundled__', 'ghc-stdlib-DA-Internal-Template'),
    ],
    shouldApply: () => true,
    apply: (ctx) => {
      console.log('📦 Bundling DA.Internal.Template dependency...');
      const templateDir = path.join(ctx.targetDir, 'lib/DA/Internal/Template');
      createDirectoryIfNotExists(templateDir);
      const depRoot = packageDir(ctx.generatedJsDir, 'ghc-stdlib-DA-Internal-Template-1.0.0');
      const moduleSrc = path.join(depRoot, 'lib/DA/Internal/Template/module.js');
      const moduleDtsSrc = path.join(depRoot, 'lib/DA/Internal/Template/module.d.ts');

      if (fs.existsSync(moduleSrc)) {
        fs.copyFileSync(moduleSrc, path.join(templateDir, 'module.js'));
      } else {
        console.log('⚠️  module.js not found in dependency, creating minimal version');
        fs.writeFileSync(
          path.join(templateDir, 'module.js'),
          `"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
var jtv = require('@mojotech/json-type-validation');
var damlTypes = require('@daml/types');
exports.Archive = {
  decoder: damlTypes.lazyMemo(function () { return jtv.object({}); }),
  encode: function (__typed__) { return {}; },
};
`
        );
      }

      if (fs.existsSync(moduleDtsSrc)) {
        fs.copyFileSync(moduleDtsSrc, path.join(templateDir, 'module.d.ts'));
      } else {
        console.log('⚠️  module.d.ts not found in dependency, creating minimal version');
        fs.writeFileSync(
          path.join(templateDir, 'module.d.ts'),
          `import * as damlTypes from '@daml/types';
export declare type Archive = {};
export declare const Archive: damlTypes.Serializable<Archive>;
`
        );
      }

      writeModuleIndexPair(templateDir);
      writeNamespaceChildPair(path.join(ctx.targetDir, 'lib/DA/Internal'), 'Template');
      writeNamespaceChildPair(path.join(ctx.targetDir, 'lib/DA'), 'Internal');

      ensureWrapper(
        ctx.targetDir,
        'ghc-stdlib-DA-Internal-Template',
        `"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
var Template = require('../../DA/Internal/Template');
exports.DA = { Internal: { Template: Template } };
`,
        `${moduleAsNamespaceDts(['DA', 'Internal', 'Template'], '../../DA/Internal/Template')}
`
      );
      console.log('✅ Created bundled DA.Internal.Template structure');
      return true;
    },
    rewriteRules: (targetDir) => [
      {
        importPaths: importVariants('ghc-stdlib-DA-Internal-Template-1.0.0'),
        resolveTarget: () =>
          path.join(targetDir, 'lib/__bundled__/ghc-stdlib-DA-Internal-Template'),
        logLabel: 'DA',
      },
    ],
  },

  'featured-app-v1': {
    id: 'featured-app-v1',
    importSpecs: () => importVariants('splice-api-featured-app-v1-1.0.0'),
    detectionTargets: (targetDir) => [
      path.join(targetDir, 'lib', 'Splice', 'Api', 'FeaturedAppRightV1'),
      path.join(targetDir, 'lib', '__bundled__', 'splice-api-featured-app-v1'),
    ],
    apply: (ctx) => {
      console.log('📦 Bundling splice-api-featured-app-v1 dependency...');
      const spliceDir = path.join(ctx.targetDir, 'lib/Splice/Api/FeaturedAppRightV1');
      createDirectoryIfNotExists(spliceDir);
      const depRoot = packageDir(ctx.generatedJsDir, 'splice-api-featured-app-v1-1.0.0');
      const moduleSrc = path.join(depRoot, 'lib/Splice/Api/FeaturedAppRightV1/module.js');
      const moduleDtsSrc = path.join(depRoot, 'lib/Splice/Api/FeaturedAppRightV1/module.d.ts');

      if (fs.existsSync(moduleSrc)) {
        fs.copyFileSync(moduleSrc, path.join(spliceDir, 'module.js'));
      } else {
        console.log('⚠️  Splice module.js not found in dependency, creating minimal version');
        fs.writeFileSync(
          path.join(spliceDir, 'module.js'),
          `"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
var damlTypes = require('@daml/types');
var jtv = require('@mojotech/json-type-validation');
exports.FeaturedAppRight = {
  decoder: damlTypes.lazyMemo(function () { return jtv.object({}); }),
  encode: function (__typed__) { return {}; },
};
`
        );
      }

      if (fs.existsSync(moduleDtsSrc)) {
        fs.copyFileSync(moduleDtsSrc, path.join(spliceDir, 'module.d.ts'));
      } else {
        fs.writeFileSync(
          path.join(spliceDir, 'module.d.ts'),
          `import * as damlTypes from '@daml/types';
export declare type FeaturedAppRight = {};
export declare const FeaturedAppRight: damlTypes.Serializable<FeaturedAppRight>;
`
        );
      }

      writeModuleIndexPair(spliceDir);
      writeNamespaceChildPair(path.join(ctx.targetDir, 'lib/Splice/Api'), 'FeaturedAppRightV1');
      writeNamespaceChildPair(path.join(ctx.targetDir, 'lib/Splice'), 'Api');

      ensureWrapper(
        ctx.targetDir,
        'splice-api-featured-app-v1',
        `"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
var FeaturedAppRightV1 = require('../../Splice/Api/FeaturedAppRightV1');
exports.Splice = { Api: { FeaturedAppRightV1: FeaturedAppRightV1 } };
`,
        `${moduleAsNamespaceDts(['Splice', 'Api', 'FeaturedAppRightV1'], '../../Splice/Api/FeaturedAppRightV1')}
`
      );
      console.log('✅ Created bundled splice-api-featured-app-v1 structure');
      return true;
    },
    rewriteRules: (targetDir) => [
      {
        importPaths: importVariants('splice-api-featured-app-v1-1.0.0'),
        resolveTarget: () => path.join(targetDir, 'lib/__bundled__/splice-api-featured-app-v1'),
        logLabel: 'Splice',
      },
    ],
  },

  'featured-app-v2': {
    id: 'featured-app-v2',
    importSpecs: () => importVariants('splice-api-featured-app-v2-1.0.0'),
    detectionTargets: (targetDir) => [
      path.join(targetDir, 'lib', 'Splice', 'Api', 'FeaturedAppRightV2'),
      path.join(targetDir, 'lib', '__bundled__', 'splice-api-featured-app-v2'),
    ],
    shouldApply: (ctx) => packageNeedsFeaturedAppV2(ctx),
    apply: (ctx) => {
      console.log('📦 Bundling splice-api-featured-app-v2 dependency...');
      const sourceDir = path.join(
        packageDir(ctx.generatedJsDir, 'splice-api-featured-app-v2-1.0.0'),
        'lib/Splice/Api/FeaturedAppRightV2'
      );
      if (!fs.existsSync(sourceDir)) {
        console.log('⚠️  splice-api-featured-app-v2 FeaturedAppRightV2 directory not found');
        return false;
      }
      createDirectoryIfNotExists(path.join(ctx.targetDir, 'lib/Splice/Api'));
      copyDirectory(sourceDir, path.join(ctx.targetDir, 'lib/Splice/Api/FeaturedAppRightV2'));
      ensureWrapper(
        ctx.targetDir,
        'splice-api-featured-app-v2',
        `"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
var FeaturedAppRightV2 = require('../../Splice/Api/FeaturedAppRightV2');
exports.Splice = { Api: { FeaturedAppRightV2: FeaturedAppRightV2 } };
`,
        `${moduleAsNamespaceDts(['Splice', 'Api', 'FeaturedAppRightV2'], '../../Splice/Api/FeaturedAppRightV2')}
`
      );
      console.log('✅ Copied splice-api-featured-app-v2 FeaturedAppRightV2 modules');
      return true;
    },
    rewriteRules: (targetDir) => [
      {
        importPaths: importVariants('splice-api-featured-app-v2-1.0.0'),
        resolveTarget: () => path.join(targetDir, 'lib/__bundled__/splice-api-featured-app-v2'),
        logLabel: 'Splice v2',
      },
    ],
  },

  amulet: {
    id: 'amulet',
    importSpecs: (pins) => importVariants(amuletPackageName(pins)),
    detectionTargets: (targetDir) => [path.join(targetDir, 'lib')],
    apply: (ctx) => {
      console.log('📦 Bundling splice-amulet dependency...');
      const spliceSourceDir = path.join(
        packageDir(ctx.generatedJsDir, amuletPackageName(ctx.pins)),
        'lib/Splice'
      );
      if (
        !copyModuleTreeOrWarn(
          spliceSourceDir,
          path.join(ctx.targetDir, 'lib/Splice'),
          'splice-amulet Splice directory'
        )
      ) {
        return false;
      }
      console.log('✅ Copied splice-amulet Splice modules');
      return true;
    },
    rewriteRules: (targetDir, pins) => [
      {
        importPaths: importVariants(amuletPackageName(pins)),
        resolveTarget: () => path.join(targetDir, 'lib'),
        logLabel: 'splice-amulet',
      },
    ],
  },

  'da-time-types': {
    id: 'da-time-types',
    importSpecs: () => importVariants('daml-stdlib-DA-Time-Types-1.0.0'),
    detectionTargets: (targetDir) => [
      path.join(targetDir, 'lib', 'DA', 'Time', 'Types'),
      path.join(targetDir, 'lib', '__bundled__', 'daml-stdlib-DA-Time-Types'),
    ],
    apply: (ctx) => {
      console.log('📦 Bundling DA Time Types dependency...');
      const sourceDir = path.join(
        packageDir(ctx.generatedJsDir, 'daml-stdlib-DA-Time-Types-1.0.0'),
        'lib/DA/Time'
      );
      if (
        !copyModuleTreeOrWarn(sourceDir, path.join(ctx.targetDir, 'lib/DA/Time'), 'DA Time Types')
      ) {
        return false;
      }
      ensureWrapper(
        ctx.targetDir,
        'daml-stdlib-DA-Time-Types',
        `"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
var Types = require('../../DA/Time/Types');
exports.DA = { Time: { Types: Types } };
`,
        `${moduleAsNamespaceDts(['DA', 'Time', 'Types'], '../../DA/Time/Types')}
`
      );
      console.log('✅ Copied DA Time Types modules');
      return true;
    },
    rewriteRules: (targetDir) => [
      {
        importPaths: importVariants('daml-stdlib-DA-Time-Types-1.0.0'),
        resolveTarget: () => path.join(targetDir, 'lib/__bundled__/daml-stdlib-DA-Time-Types'),
        logLabel: 'DA Time Types',
      },
    ],
  },

  'da-types': {
    id: 'da-types',
    importSpecs: () => importVariants('daml-prim-DA-Types-1.0.0'),
    detectionTargets: (targetDir) => [
      path.join(targetDir, 'lib', 'DA', 'Types'),
      path.join(targetDir, 'lib', '__bundled__', 'daml-prim-DA-Types'),
    ],
    apply: (ctx) => {
      console.log('📦 Bundling DA Types dependency...');
      const sourceDir = path.join(
        packageDir(ctx.generatedJsDir, 'daml-prim-DA-Types-1.0.0'),
        'lib/DA/Types'
      );
      if (!copyModuleTreeOrWarn(sourceDir, path.join(ctx.targetDir, 'lib/DA/Types'), 'DA Types')) {
        return false;
      }
      ensureWrapper(
        ctx.targetDir,
        'daml-prim-DA-Types',
        `"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
var Types = require('../../DA/Types');
exports.DA = { Types: Types };
`,
        `${moduleAsNamespaceDts(['DA', 'Types'], '../../DA/Types')}
`
      );
      console.log('✅ Copied DA Types modules');
      return true;
    },
    rewriteRules: (targetDir) => [
      {
        importPaths: importVariants('daml-prim-DA-Types-1.0.0'),
        resolveTarget: () => path.join(targetDir, 'lib/__bundled__/daml-prim-DA-Types'),
        logLabel: 'DA Types',
      },
    ],
  },

  'da-set-types': {
    id: 'da-set-types',
    importSpecs: () => importVariants('daml-stdlib-DA-Set-Types-1.0.0'),
    detectionTargets: (targetDir) => [
      path.join(targetDir, 'lib', 'DA', 'Set', 'Types'),
      path.join(targetDir, 'lib', '__bundled__', 'daml-stdlib-DA-Set-Types'),
    ],
    apply: (ctx) => {
      console.log('📦 Bundling DA Set Types dependency...');
      const sourceDir = path.join(
        packageDir(ctx.generatedJsDir, 'daml-stdlib-DA-Set-Types-1.0.0'),
        'lib/DA/Set'
      );
      if (
        !copyModuleTreeOrWarn(sourceDir, path.join(ctx.targetDir, 'lib/DA/Set'), 'DA Set Types')
      ) {
        return false;
      }
      ensureWrapper(
        ctx.targetDir,
        'daml-stdlib-DA-Set-Types',
        `"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
var Types = require('../../DA/Set/Types');
exports.DA = { Set: { Types: Types } };
`,
        `${moduleAsNamespaceDts(['DA', 'Set', 'Types'], '../../DA/Set/Types')}
`
      );
      console.log('✅ Copied DA Set Types modules');
      return true;
    },
    rewriteRules: (targetDir) => [
      {
        importPaths: importVariants('daml-stdlib-DA-Set-Types-1.0.0'),
        resolveTarget: () => path.join(targetDir, 'lib/__bundled__/daml-stdlib-DA-Set-Types'),
        logLabel: 'DA Set Types',
      },
    ],
  },

  // The V2 modules import V1 ones, so a package that names only V2 needs these too.
  'splice-token-v1': tokenApiPreset('splice-token-v1', TOKEN_V1_PACKAGES, [
    ...TOKEN_V1_PACKAGES,
    ...TOKEN_V2_PACKAGES,
  ]),

  'splice-token-v2': tokenApiPreset('splice-token-v2', TOKEN_V2_PACKAGES),

  'splice-token-standard-utils': {
    id: 'splice-token-standard-utils',
    importSpecs: (pins) => importVariants(tokenStandardUtilsPackageName(pins)),
    detectionTargets: (targetDir) => [
      path.join(targetDir, 'lib', 'Splice', 'TokenStandard'),
      path.join(targetDir, 'lib', '__bundled__', 'splice-token-standard-utils'),
    ],
    apply: (ctx) => {
      console.log('📦 Bundling splice-token-standard-utils dependency...');
      const depRoot = packageDir(ctx.generatedJsDir, tokenStandardUtilsPackageName(ctx.pins));
      const sourceDir = path.join(depRoot, 'lib/Splice/TokenStandard');
      if (fs.existsSync(sourceDir)) {
        copyDirectory(sourceDir, path.join(ctx.targetDir, 'lib/Splice/TokenStandard'));
      } else {
        const alt = path.join(depRoot, 'lib/Splice');
        if (
          !copyModuleTreeOrWarn(
            alt,
            path.join(ctx.targetDir, 'lib/Splice'),
            'splice-token-standard-utils'
          )
        ) {
          return false;
        }
      }
      ensureWrapper(
        ctx.targetDir,
        'splice-token-standard-utils',
        `"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
var TokenStandard = require('../../Splice/TokenStandard');
exports.Splice = { TokenStandard: TokenStandard };
`,
        `${moduleAsNamespaceDts(['Splice', 'TokenStandard'], '../../Splice/TokenStandard')}
`
      );
      console.log('✅ Copied splice-token-standard-utils modules');
      return true;
    },
    rewriteRules: (targetDir, pins) => [
      {
        importPaths: importVariants(tokenStandardUtilsPackageName(pins)),
        resolveTarget: () => path.join(targetDir, 'lib/__bundled__/splice-token-standard-utils'),
      },
    ],
  },
};

/** Presets are applied in this order, whatever order the config lists them in. */
export const BUNDLE_PRESET_APPLY_ORDER: BundlePresetId[] = [
  'da-internal-template',
  'featured-app-v1',
  'amulet',
  'featured-app-v2',
  'da-time-types',
  'da-types',
  'splice-token-v1',
  'splice-token-v2',
  'splice-token-standard-utils',
  'da-set-types',
];

export function getBundledArtifactDirs(targetDir: string): string[] {
  return [
    path.join(targetDir, 'lib', 'Splice'),
    path.join(targetDir, 'lib', '__bundled__'),
    path.join(targetDir, 'lib', 'DA', 'Time'),
    path.join(targetDir, 'lib', 'DA', 'Types'),
    path.join(targetDir, 'lib', 'DA', 'Set'),
  ];
}

export function resolvePresetIds(selected: BundlePresetId[]): BundlePresetDefinition[] {
  const selectedSet = new Set(selected);
  return BUNDLE_PRESET_APPLY_ORDER.filter((id) => selectedSet.has(id)).map(
    (id) => BUNDLE_PRESETS[id]
  );
}
