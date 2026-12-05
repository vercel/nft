const fs = require('fs');
const os = require('os');
const path = require('path');
const { nodeFileTrace } = require('../out/node-file-trace');
const dictionaryFile = path.join('node_modules', 'lmdb', 'dict', 'dict.txt');

const source = String.raw`
const fs = require('fs');
module.exports = () => fs.readFileSync(new URL('./dict/dict.txt',
  (typeof document === 'undefined'
    ? new (require('u' + 'rl').URL)('file:' + __filename).href
    : (document.currentScript && document.currentScript.src || new URL('index.cjs', document.baseURI).href)
  ).replace(/dist[\\\/]index.cjs$/, '')));
`;

describe('LMDB CommonJS compression dictionary', () => {
  let base;

  beforeEach(async () => {
    base = await fs.promises.mkdtemp(
      path.join(await fs.promises.realpath(os.tmpdir()), 'nft-lmdb-'),
    );
  });

  afterEach(async () => {
    if (base) await fs.promises.rm(base, { recursive: true, force: true });
  });

  async function setup({
    name = 'lmdb',
    entryName = 'index.cjs',
    dictionary = 'file',
  } = {}) {
    const root = path.join(base, 'node_modules', name);
    const entry = path.join(root, 'dist', entryName);
    const dictionaryPath = path.join(root, 'dict', 'dict.txt');
    await fs.promises.mkdir(path.dirname(entry), { recursive: true });
    await fs.promises.mkdir(path.dirname(dictionaryPath), { recursive: true });
    await fs.promises.writeFile(entry, source);
    if (dictionary === 'file')
      await fs.promises.writeFile(dictionaryPath, 'compression dictionary');
    if (dictionary === 'directory') await fs.promises.mkdir(dictionaryPath);
    return { entry, dictionaryPath };
  }

  function trace(entry, options = {}) {
    return nodeFileTrace([entry], { base, processCwd: base, ...options });
  }

  it('emits the dictionary as an asset on cold and cached traces', async () => {
    const { entry } = await setup();
    const cache = {};
    for (let run = 0; run < 2; run++) {
      const { fileList, reasons, warnings } = await trace(entry, { cache });
      expect(fileList).toContain(dictionaryFile);
      expect(reasons.get(dictionaryFile)).toEqual({
        type: ['asset'],
        ignored: false,
        parents: new Set([
          path.join('node_modules', 'lmdb', 'dist', 'index.cjs'),
        ]),
      });
      expect(warnings.size).toBe(0);
    }
  });

  it.each(['missing', 'directory'])(
    'does not emit a %s dictionary file',
    async (dictionary) => {
      const { entry } = await setup({ dictionary });
      const { fileList } = await trace(entry);
      expect(fileList).not.toContain(dictionaryFile);
    },
  );

  it('uses the configured stat hook', async () => {
    const { entry, dictionaryPath } = await setup();
    const { fileList } = await trace(entry, {
      stat: async (file) =>
        file === dictionaryPath
          ? null
          : fs.promises.stat(file).catch(() => null),
    });
    expect(fileList).not.toContain(dictionaryFile);
  });

  it.each([{ name: 'other-package' }, { entryName: 'other.cjs' }])(
    'does not apply outside the LMDB CommonJS entry: %j',
    async (options) => {
      const { entry } = await setup(options);
      const { fileList } = await trace(entry);
      expect(
        [...fileList].some((file) =>
          file.endsWith(path.join('dict', 'dict.txt')),
        ),
      ).toBe(false);
    },
  );
});
