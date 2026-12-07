const fs = require('fs');
const os = require('os');
const path = require('path');
const { nodeFileTrace } = require('../out/node-file-trace');

const fixtureDir = path.join(__dirname, 'fixtures', 'sharp-pnpm');

// The isolated pnpm layout of `sharp@0.33.2` installed with `pnpm@8.14.3`.
// The symlinks are created at runtime rather than committed as fixtures.
const symlinks = [
  ['node_modules/sharp', 'node_modules/.pnpm/sharp@0.33.2/node_modules/sharp'],
  [
    'node_modules/.pnpm/sharp@0.33.2/node_modules/@img/sharp-linux-x64',
    'node_modules/.pnpm/@img+sharp-linux-x64@0.33.2/node_modules/@img/sharp-linux-x64',
  ],
  [
    'node_modules/.pnpm/sharp@0.33.2/node_modules/@img/sharp-libvips-linux-x64',
    'node_modules/.pnpm/@img+sharp-libvips-linux-x64@1.0.1/node_modules/@img/sharp-libvips-linux-x64',
  ],
  [
    'node_modules/.pnpm/sharp@0.33.2/node_modules/detect-libc',
    'node_modules/.pnpm/detect-libc@2.1.2/node_modules/detect-libc',
  ],
  [
    'node_modules/.pnpm/@img+sharp-linux-x64@0.33.2/node_modules/@img/sharp-libvips-linux-x64',
    'node_modules/.pnpm/@img+sharp-libvips-linux-x64@1.0.1/node_modules/@img/sharp-libvips-linux-x64',
  ],
];

async function setupWorkspace() {
  const base = await fs.promises.mkdtemp(
    path.join(await fs.promises.realpath(os.tmpdir()), 'nft-sharp-pnpm-'),
  );
  await fs.promises.cp(fixtureDir, base, { recursive: true });
  for (const [link, target] of symlinks) {
    const linkPath = path.join(base, link);
    await fs.promises.mkdir(path.dirname(linkPath), { recursive: true });
    await fs.promises.symlink(
      path.relative(path.dirname(linkPath), path.join(base, target)),
      linkPath,
    );
  }
  return base;
}

// Windows needs elevated privileges to create these relative symlinks.
const itUnlessWindows = process.platform === 'win32' ? it.skip : it;

describe('sharp installed with pnpm', () => {
  let base;

  beforeAll(async () => {
    base = await setupWorkspace();
  });

  afterAll(async () => {
    if (base) await fs.promises.rm(base, { recursive: true, force: true });
  });

  itUnlessWindows('traces the optional dependencies of sharp', async () => {
    const expected = JSON.parse(
      await fs.promises.readFile(path.join(fixtureDir, 'output.js'), 'utf8'),
    );
    const cache = {};
    const trace = async () => {
      const { fileList } = await nodeFileTrace([path.join(base, 'input.js')], {
        base,
        processCwd: base,
        cache,
      });
      return [...fileList].sort();
    };
    expect(await trace()).toEqual(expected);
    expect(await trace()).toEqual(expected);
  });
});
