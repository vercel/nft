const fs = require('fs');
const os = require('os');
const path = require('path');
const { nodeFileTrace } = require('../out/node-file-trace');
const { supportsModuleSync } = require('../out/utils/node-version');

async function withNodeVersion(version, fn) {
  const original = Object.getOwnPropertyDescriptor(process.versions, 'node');
  Object.defineProperty(process.versions, 'node', {
    value: version,
    configurable: true,
    enumerable: true,
  });
  try {
    return await fn();
  } finally {
    if (original) {
      Object.defineProperty(process.versions, 'node', original);
    }
  }
}

describe('supportsModuleSync', () => {
  it.each([
    ['18.20.8', false],
    ['20.0.0', false],
    ['20.18.3', false],
    ['20.19.0', true],
    ['20.20.2', true],
    ['21.7.3', false],
    ['22.0.0', false],
    ['22.11.0', false],
    ['22.12.0', true],
    ['22.24.0', true],
    ['23.0.0', true],
    ['24.0.0', true],
    ['26.15.1', true],
    ['v20.19.0', true],
    ['22.12.0-rc.1', true],
    ['', false],
    ['invalid', false],
  ])('returns %s -> %s', (version, expected) => {
    expect(supportsModuleSync(version)).toBe(expected);
  });
});

describe('module-sync exports resolution', () => {
  let base;

  beforeAll(async () => {
    base = await fs.promises.mkdtemp(
      path.join(await fs.promises.realpath(os.tmpdir()), 'nft-module-sync-'),
    );

    const write = async (rel, content) => {
      const fullPath = path.join(base, rel);
      await fs.promises.mkdir(path.dirname(fullPath), { recursive: true });
      await fs.promises.writeFile(fullPath, content);
    };

    // Exact subpath package with module-sync + require/import/default
    await write(
      'node_modules/pkg-exact/package.json',
      JSON.stringify({
        name: 'pkg-exact',
        type: 'module',
        exports: {
          '.': {
            'module-sync': './sync.js',
            require: './cjs.cjs',
            import: './esm.js',
            default: './default.js',
          },
          './default-only': {
            'module-sync': './sync-default.js',
            default: './fallback-default.js',
          },
        },
      }),
    );
    await write('node_modules/pkg-exact/sync.js', 'export const v = "sync";\n');
    await write(
      'node_modules/pkg-exact/cjs.cjs',
      'module.exports = { v: "cjs" };\n',
    );
    await write('node_modules/pkg-exact/esm.js', 'export const v = "esm";\n');
    await write(
      'node_modules/pkg-exact/default.js',
      'export const v = "default";\n',
    );
    await write(
      'node_modules/pkg-exact/sync-default.js',
      'export const v = "sync";\n',
    );
    await write(
      'node_modules/pkg-exact/fallback-default.js',
      'export const v = "fallback";\n',
    );

    // Wildcard exports package with module-sync + require/import/default
    await write(
      'node_modules/pkg-wild/package.json',
      JSON.stringify({
        name: 'pkg-wild',
        type: 'module',
        exports: {
          './*': {
            'module-sync': './sync/*.js',
            require: './cjs/*.cjs',
            import: './esm/*.js',
            default: './fallback/*.js',
          },
          './def/*': {
            'module-sync': './sync/*.js',
            default: './fallback/*.js',
          },
          './trailer/*.js': {
            'module-sync': './sync/*.js',
            default: './fallback/*.js',
          },
        },
      }),
    );
    await write(
      'node_modules/pkg-wild/sync/feature.js',
      'export const v = "sync";\n',
    );
    await write(
      'node_modules/pkg-wild/cjs/feature.cjs',
      'module.exports = { v: "cjs" };\n',
    );
    await write(
      'node_modules/pkg-wild/esm/feature.js',
      'export const v = "esm";\n',
    );
    await write(
      'node_modules/pkg-wild/fallback/feature.js',
      'export const v = "fallback";\n',
    );

    await write('exact-cjs.cjs', "require('pkg-exact');\n");
    await write('exact-esm.mjs', "import 'pkg-exact';\n");
    await write(
      'exact-default-cjs.cjs',
      "require('pkg-exact/default-only');\n",
    );
    await write('wild-cjs.cjs', "require('pkg-wild/feature');\n");
    await write('wild-esm.mjs', "import 'pkg-wild/feature';\n");
    await write('wild-default-cjs.cjs', "require('pkg-wild/def/feature');\n");
    await write(
      'wild-trailer-cjs.cjs',
      "require('pkg-wild/trailer/feature.js');\n",
    );
    await write(
      'node_modules/pkg-wild/sync/sync-only.js',
      'export const v = "sync-only";\n',
    );
    await write(
      'node_modules/pkg-wild/cjs/cjs-only.cjs',
      'module.exports = { v: "cjs-only" };\n',
    );
    await write('wild-sync-only-cjs.cjs', "require('pkg-wild/sync-only');\n");
    await write('wild-sync-only-esm.mjs', "import 'pkg-wild/sync-only';\n");
    await write('wild-cjs-only-cjs.cjs', "require('pkg-wild/cjs-only');\n");
  });

  afterAll(async () => {
    if (base) await fs.promises.rm(base, { recursive: true, force: true });
  });

  async function trace(entry, opts = {}) {
    const { fileList } = await nodeFileTrace([path.join(base, entry)], {
      base,
      processCwd: base,
      ...opts,
    });
    return [...fileList].map((file) => file.split(path.sep).join('/')).sort();
  }

  describe('exact subpaths', () => {
    it.each(['20.19.0', '20.20.2', '22.12.0', '24.0.0'])(
      'traces module-sync and require/import/default fallback on Node %s',
      async (version) => {
        await withNodeVersion(version, async () => {
          expect(await trace('exact-cjs.cjs')).toEqual([
            'exact-cjs.cjs',
            'node_modules/pkg-exact/cjs.cjs',
            'node_modules/pkg-exact/package.json',
            'node_modules/pkg-exact/sync.js',
          ]);
          expect(await trace('exact-esm.mjs')).toEqual([
            'exact-esm.mjs',
            'node_modules/pkg-exact/esm.js',
            'node_modules/pkg-exact/package.json',
            'node_modules/pkg-exact/sync.js',
          ]);
          expect(await trace('exact-default-cjs.cjs')).toEqual([
            'exact-default-cjs.cjs',
            'node_modules/pkg-exact/fallback-default.js',
            'node_modules/pkg-exact/package.json',
            'node_modules/pkg-exact/sync-default.js',
          ]);
        });
      },
    );

    it.each(['20.18.3', '22.11.0'])(
      'omits module-sync by default on Node %s and includes it with moduleSyncCatchall',
      async (version) => {
        await withNodeVersion(version, async () => {
          expect(await trace('exact-cjs.cjs')).toEqual([
            'exact-cjs.cjs',
            'node_modules/pkg-exact/cjs.cjs',
            'node_modules/pkg-exact/package.json',
          ]);
          expect(await trace('exact-esm.mjs')).toEqual([
            'exact-esm.mjs',
            'node_modules/pkg-exact/esm.js',
            'node_modules/pkg-exact/package.json',
          ]);
          expect(
            await trace('exact-cjs.cjs', { moduleSyncCatchall: true }),
          ).toEqual([
            'exact-cjs.cjs',
            'node_modules/pkg-exact/cjs.cjs',
            'node_modules/pkg-exact/package.json',
            'node_modules/pkg-exact/sync.js',
          ]);
          expect(
            await trace('exact-esm.mjs', { moduleSyncCatchall: true }),
          ).toEqual([
            'exact-esm.mjs',
            'node_modules/pkg-exact/esm.js',
            'node_modules/pkg-exact/package.json',
            'node_modules/pkg-exact/sync.js',
          ]);
        });
      },
    );
  });

  describe('wildcard subpaths', () => {
    it.each(['20.19.0', '20.20.2', '22.12.0', '24.0.0'])(
      'traces module-sync and require/import/default fallback without moduleSyncCatchall on Node %s',
      async (version) => {
        await withNodeVersion(version, async () => {
          expect(await trace('wild-cjs.cjs')).toEqual([
            'node_modules/pkg-wild/cjs/feature.cjs',
            'node_modules/pkg-wild/package.json',
            'node_modules/pkg-wild/sync/feature.js',
            'wild-cjs.cjs',
          ]);
          expect(await trace('wild-esm.mjs')).toEqual([
            'node_modules/pkg-wild/esm/feature.js',
            'node_modules/pkg-wild/package.json',
            'node_modules/pkg-wild/sync/feature.js',
            'wild-esm.mjs',
          ]);
          expect(await trace('wild-default-cjs.cjs')).toEqual([
            'node_modules/pkg-wild/fallback/feature.js',
            'node_modules/pkg-wild/package.json',
            'node_modules/pkg-wild/sync/feature.js',
            'wild-default-cjs.cjs',
          ]);
          expect(await trace('wild-trailer-cjs.cjs')).toEqual([
            'node_modules/pkg-wild/fallback/feature.js',
            'node_modules/pkg-wild/package.json',
            'node_modules/pkg-wild/sync/feature.js',
            'wild-trailer-cjs.cjs',
          ]);
        });
      },
    );

    it.each(['20.18.3', '22.11.0'])(
      'omits module-sync by default on Node %s and includes it with moduleSyncCatchall',
      async (version) => {
        await withNodeVersion(version, async () => {
          expect(await trace('wild-cjs.cjs')).toEqual([
            'node_modules/pkg-wild/cjs/feature.cjs',
            'node_modules/pkg-wild/package.json',
            'wild-cjs.cjs',
          ]);
          expect(await trace('wild-esm.mjs')).toEqual([
            'node_modules/pkg-wild/esm/feature.js',
            'node_modules/pkg-wild/package.json',
            'wild-esm.mjs',
          ]);
          expect(
            await trace('wild-cjs.cjs', { moduleSyncCatchall: true }),
          ).toEqual([
            'node_modules/pkg-wild/cjs/feature.cjs',
            'node_modules/pkg-wild/package.json',
            'node_modules/pkg-wild/sync/feature.js',
            'wild-cjs.cjs',
          ]);
          expect(
            await trace('wild-esm.mjs', { moduleSyncCatchall: true }),
          ).toEqual([
            'node_modules/pkg-wild/esm/feature.js',
            'node_modules/pkg-wild/package.json',
            'node_modules/pkg-wild/sync/feature.js',
            'wild-esm.mjs',
          ]);
        });
      },
    );

    it('keeps valid module-sync target when wildcard fallback file is absent', async () => {
      await withNodeVersion('20.20.2', async () => {
        expect(await trace('wild-sync-only-cjs.cjs')).toEqual([
          'node_modules/pkg-wild/package.json',
          'node_modules/pkg-wild/sync/sync-only.js',
          'wild-sync-only-cjs.cjs',
        ]);
        expect(await trace('wild-sync-only-esm.mjs')).toEqual([
          'node_modules/pkg-wild/package.json',
          'node_modules/pkg-wild/sync/sync-only.js',
          'wild-sync-only-esm.mjs',
        ]);
      });
    });

    it('keeps valid fallback target when wildcard module-sync file is absent under moduleSyncCatchall', async () => {
      await withNodeVersion('20.18.3', async () => {
        expect(
          await trace('wild-cjs-only-cjs.cjs', { moduleSyncCatchall: true }),
        ).toEqual([
          'node_modules/pkg-wild/cjs/cjs-only.cjs',
          'node_modules/pkg-wild/package.json',
          'wild-cjs-only-cjs.cjs',
        ]);
      });
    });
  });
});
