const cp = require('child_process');
const net = require('net');
const os = require('os');
const path = require('path');

jest.mock('graceful-fs', () => {
  const original = jest.requireActual('graceful-fs');
  return {
    ...original,
    promises: {
      ...original.promises,
      open: jest.fn(original.promises.open),
      readFile: jest.fn(original.promises.readFile),
    },
  };
});

const fs = require('graceful-fs');
const { nodeFileTrace } = require('../out/node-file-trace');
const { BINARY_FILE, CachedFileSystem } = require('../out/fs');

function canSymlinkFiles() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nft-bin-probe-'));
  try {
    fs.symlinkSync('target', path.join(dir, 'link'), 'file');
    return true;
  } catch {
    return false;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

const itWithFileSymlinks = canSymlinkFiles() ? it : it.skip;
const itOnPosix = process.platform !== 'win32' ? it : it.skip;
const itOnLinux = process.platform === 'linux' ? it : it.skip;

describe('binary file probing during nodeFileTrace', () => {
  let base;

  beforeAll(async () => {
    base = await fs.promises.mkdtemp(
      path.join(await fs.promises.realpath(os.tmpdir()), 'nft-binary-read-'),
    );

    await fs.promises.writeFile(
      path.join(base, 'dep.js'),
      'module.exports = "dep";\n',
    );
    await fs.promises.writeFile(
      path.join(base, 'after-boundary.js'),
      'module.exports = "after-boundary";\n',
    );
    await fs.promises.writeFile(
      path.join(base, 'exact-dep.js'),
      'module.exports = "exact";\n',
    );

    const elf = Buffer.alloc(64 * 1024, 0x41);
    elf.write('\x7fELF\x02\x01\x01\x00', 0, 'binary');
    await fs.promises.writeFile(path.join(base, 'native-bin'), elf);

    await fs.promises.writeFile(
      path.join(base, 'mod.wasm'),
      Buffer.from([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]),
    );

    await fs.promises.writeFile(path.join(base, 'libvips.so.8.17.3'), elf);

    await fs.promises.writeFile(
      path.join(base, 'cli-node'),
      '#!/usr/bin/env node\nrequire("./dep");\n',
    );

    await fs.promises.writeFile(
      path.join(base, 'cli-plain'),
      'module.exports = require("./dep");\n',
    );

    await fs.promises.writeFile(
      path.join(base, 'cli-polyglot'),
      '#!/bin/sh\n// 2>/dev/null; exec node "$0" "$@"\nrequire("./dep");\n',
    );

    await fs.promises.writeFile(
      path.join(base, 'worker.bin'),
      'module.exports = require("./dep");\n',
    );

    const utf8Prefix = '// ';
    const utf8Mid = '\nconst ';
    const utf8Pad =
      4095 - Buffer.byteLength(utf8Prefix) - Buffer.byteLength(utf8Mid);
    const utf8BoundaryScript = `${utf8Prefix}${'a'.repeat(utf8Pad)}${utf8Mid}あ = require("./after-boundary");\nmodule.exports = あ;\n`;
    await fs.promises.writeFile(
      path.join(base, 'cli-utf8-boundary'),
      utf8BoundaryScript,
      'utf8',
    );

    const exactTrailer = '\nrequire("./exact-dep");\n';
    const exact4096 =
      '// ' + 'x'.repeat(4096 - 3 - exactTrailer.length) + exactTrailer;
    await fs.promises.writeFile(
      path.join(base, 'cli-exact-4096'),
      exact4096,
      'utf8',
    );

    await fs.promises.writeFile(path.join(base, 'empty-file'), '');

    await fs.promises.writeFile(
      path.join(base, 'entry-elf.js'),
      'const fs = require("fs");\nconst path = require("path");\nfs.readFileSync(path.join(__dirname, "native-bin"));\n',
    );

    await fs.promises.writeFile(
      path.join(base, 'entry-wasm.js'),
      'require("./mod.wasm");\n',
    );
  });

  afterAll(async () => {
    if (base) await fs.promises.rm(base, { recursive: true, force: true });
  });

  beforeEach(() => {
    fs.promises.open.mockClear();
    fs.promises.readFile.mockClear();
  });

  const normalize = (fileList) =>
    [...fileList].map((f) => f.split(path.sep).join('/')).sort();

  it('emits extensionless binary assets without reading past the 4 KB probe', async () => {
    const nativeBin = path.join(base, 'native-bin');
    let bytesRead = 0;
    let readRemainder;
    fs.promises.open.mockImplementationOnce(async (...args) => {
      const handle = await jest
        .requireActual('graceful-fs')
        .promises.open(...args);
      const read = handle.read.bind(handle);
      jest.spyOn(handle, 'read').mockImplementation(async (...readArgs) => {
        const result = await read(...readArgs);
        bytesRead += result.bytesRead;
        return result;
      });
      readRemainder = jest.spyOn(handle, 'readFile');
      return handle;
    });

    const res = await nodeFileTrace([path.join(base, 'entry-elf.js')], {
      base,
      processCwd: base,
    });

    expect(normalize(res.fileList)).toEqual(['entry-elf.js', 'native-bin']);
    expect(res.reasons.get('native-bin')?.type).toEqual(['dependency']);
    expect([...res.warnings]).toEqual([]);
    expect(fs.promises.readFile).not.toHaveBeenCalledWith(nativeBin);
    expect(fs.promises.open).toHaveBeenCalledTimes(1);
    expect(fs.promises.open).toHaveBeenCalledWith(
      nativeBin,
      expect.any(Number),
    );
    expect(bytesRead).toBe(4096);
    expect(readRemainder).not.toHaveBeenCalled();
  });

  it('emits required binary files like .wasm without parsing them', async () => {
    const wasmFile = path.join(base, 'mod.wasm');
    const res = await nodeFileTrace([path.join(base, 'entry-wasm.js')], {
      base,
      processCwd: base,
    });

    expect(normalize(res.fileList)).toEqual(['entry-wasm.js', 'mod.wasm']);
    expect([...res.warnings]).toEqual([]);
    expect(fs.promises.readFile).not.toHaveBeenCalledWith(wasmFile);
  });

  itWithFileSymlinks(
    'emits an extensionless symlink to a shared library without reading the target as JS',
    async () => {
      const linkPath = path.join(base, 'libvips');
      const targetPath = path.join(base, 'libvips.so.8.17.3');
      await fs.promises.symlink('libvips.so.8.17.3', linkPath, 'file');
      const entry = path.join(base, 'entry-symlink-so.js');
      await fs.promises.writeFile(
        entry,
        'const fs = require("fs");\nconst path = require("path");\nfs.readFileSync(path.join(__dirname, "libvips"));\n',
      );

      const res = await nodeFileTrace([entry], { base, processCwd: base });

      expect(normalize(res.fileList)).toEqual([
        'entry-symlink-so.js',
        'libvips',
        'libvips.so.8.17.3',
      ]);
      expect([...res.warnings]).toEqual([]);
      expect(fs.promises.readFile).not.toHaveBeenCalledWith(targetPath);
    },
  );

  it.each([
    ['cli-node', ['cli-node', 'dep.js']],
    ['cli-plain', ['cli-plain', 'dep.js']],
    ['cli-polyglot', ['cli-polyglot', 'dep.js']],
    ['worker.bin', ['dep.js', 'worker.bin']],
    ['cli-utf8-boundary', ['after-boundary.js', 'cli-utf8-boundary']],
    ['cli-exact-4096', ['cli-exact-4096', 'exact-dep.js']],
    ['empty-file', ['empty-file']],
  ])('traces non-JS text script %s independently', async (file, expected) => {
    const res = await nodeFileTrace([path.join(base, file)], {
      base,
      processCwd: base,
    });

    expect(normalize(res.fileList)).toEqual(expected);
    expect([...res.warnings]).toEqual([]);
  });

  it('preserves multi-byte UTF-8 characters straddling the 4 KB probe boundary', async () => {
    const cachedFs = new CachedFileSystem({ fileIOConcurrency: 4 });
    const content = await cachedFs.readTextFile(
      path.join(base, 'cli-utf8-boundary'),
    );
    expect(typeof content).toBe('string');
    expect(content).toContain('const あ = require("./after-boundary");');
    expect(content).not.toContain('\uFFFD');
  });

  it.each(['.js', '.mjs', '.cjs', '.ts', '.mts', '.cts', '.jsx', '.tsx'])(
    'uses the fast readFile path for %s while probing non-JS dependencies',
    async (extension) => {
      const entry = path.join(base, 'fast-path' + extension);
      await fs.promises.writeFile(
        entry,
        'require("./dep.js"); require("./native-bin");\n',
      );

      const res = await nodeFileTrace([entry], {
        base,
        processCwd: base,
      });

      expect(normalize(res.fileList)).toEqual(
        ['dep.js', path.basename(entry), 'native-bin'].sort(),
      );
      expect([...res.warnings]).toEqual([]);
      expect(fs.promises.open).toHaveBeenCalledTimes(1);
      expect(fs.promises.open).toHaveBeenCalledWith(
        path.join(base, 'native-bin'),
        expect.any(Number),
      );
      expect(fs.promises.readFile).not.toHaveBeenCalledWith(
        path.join(base, 'native-bin'),
      );
      expect(fs.promises.readFile).toHaveBeenCalledWith(entry);
      expect(fs.promises.readFile).toHaveBeenCalledWith(
        path.join(base, 'dep.js'),
      );
    },
  );

  it.each(['buffer', 'string'])(
    'uses a 4 KB byte probe consistently for custom %s readers',
    async (representation) => {
      const entry = path.join(base, 'virtual-multibyte-cli');
      const source = '// ' + 'é'.repeat(2047) + '\0\nrequire("./dep.js");\n';
      const res = await nodeFileTrace([entry], {
        base,
        processCwd: base,
        readlink: async () => null,
        readFile: async (file) => {
          if (file === entry) {
            return representation === 'buffer' ? Buffer.from(source) : source;
          }
          return fs.promises.readFile(file, 'utf8');
        },
      });

      expect(normalize(res.fileList)).toEqual([
        'dep.js',
        'virtual-multibyte-cli',
      ]);
      expect([...res.warnings]).toEqual([]);
    },
  );

  it('respects custom opts.readFile overrides and skips Buffer UTF-8 decode on binary data', async () => {
    const binaryBuf = Buffer.from([0x7f, 0x45, 0x4c, 0x46, 0x00, 0x01]);
    const toStringSpy = jest.spyOn(binaryBuf, 'toString');
    const customReadFile = jest.fn(async (file) => {
      if (file === path.join(base, 'native-bin')) return binaryBuf;
      return fs.promises.readFile(file, 'utf8');
    });

    const res = await nodeFileTrace([path.join(base, 'entry-elf.js')], {
      base,
      processCwd: base,
      readFile: customReadFile,
    });

    expect(normalize(res.fileList)).toEqual(['entry-elf.js', 'native-bin']);
    expect([...res.warnings]).toEqual([]);
    expect(customReadFile).toHaveBeenCalledWith(path.join(base, 'native-bin'));
    expect(toStringSpy).not.toHaveBeenCalled();
    expect(fs.promises.open).not.toHaveBeenCalled();
  });

  it('respects custom opts.readFile returning a virtual text file or binary string', async () => {
    const virtualEntry = path.join(base, 'virtual-cli');
    const virtualBin = path.join(base, 'virtual-bin');
    const res = await nodeFileTrace([virtualEntry], {
      base,
      processCwd: base,
      readFile: async (file) => {
        if (file === virtualEntry) {
          return 'require("./dep.js");\nrequire("./virtual-bin");\n';
        }
        if (file === virtualBin) {
          return '\x00asm\x01\x00\x00\x00';
        }
        return fs.promises.readFile(file, 'utf8');
      },
      stat: async (file) => {
        if (file === virtualEntry || file === virtualBin) {
          return { isFile: () => true, isDirectory: () => false };
        }
        return fs.promises.stat(file).catch(() => null);
      },
      readlink: async () => null,
    });

    expect(normalize(res.fileList)).toEqual([
      'dep.js',
      'virtual-bin',
      'virtual-cli',
    ]);
    expect([...res.warnings]).toEqual([]);
  });

  it('caches binary skips in analysisCache without polluting fileCache', async () => {
    const cache = {};
    const entry = path.join(base, 'entry-elf.js');
    const nativeBin = path.join(base, 'native-bin');

    await nodeFileTrace([entry], { base, processCwd: base, cache });
    expect(cache.fileCache.has(nativeBin)).toBe(false);
    expect(cache.analysisCache.has(nativeBin)).toBe(true);

    fs.promises.open.mockClear();
    fs.promises.readFile.mockClear();

    const res2 = await nodeFileTrace([entry], {
      base,
      processCwd: base,
      cache,
    });
    expect(normalize(res2.fileList)).toEqual(['entry-elf.js', 'native-bin']);
    expect(fs.promises.open).not.toHaveBeenCalled();
    expect(fs.promises.readFile).not.toHaveBeenCalled();
  });

  it('handles ENOENT, EISDIR, pre-cached entries, and concurrent readTextFile calls', async () => {
    const cachedFs = new CachedFileSystem({ fileIOConcurrency: 4 });

    expect(await cachedFs.readTextFile(path.join(base, 'does-not-exist'))).toBe(
      null,
    );
    expect(await cachedFs.readTextFile(base)).toBe(null);

    const nativeBin = path.join(base, 'native-bin');
    const [r1, r2] = await Promise.all([
      cachedFs.readTextFile(nativeBin),
      cachedFs.readTextFile(nativeBin),
    ]);
    expect(r1).toBe(BINARY_FILE);
    expect(r2).toBe(BINARY_FILE);
    expect(
      fs.promises.open.mock.calls.filter((call) => call[0] === nativeBin),
    ).toHaveLength(1);

    const preCached = new CachedFileSystem({
      fileIOConcurrency: 4,
      cache: {
        fileCache: new Map([
          ['/virtual/bin', Promise.resolve('\x7fELF\x00')],
          ['/virtual/txt', Promise.resolve('module.exports = 1;')],
        ]),
      },
    });
    expect(await preCached.readTextFile('/virtual/bin')).toBe(BINARY_FILE);
    expect(await preCached.readTextFile('/virtual/txt')).toBe(
      'module.exports = 1;',
    );

    fs.promises.open.mockRejectedValueOnce(
      Object.assign(new Error('not found'), { code: 'ENOENT' }),
    );
    expect(await cachedFs.readTextFile(path.join(base, 'empty-file'))).toBe(
      null,
    );

    const errorFs = new CachedFileSystem({ fileIOConcurrency: 4 });
    fs.promises.open.mockRejectedValueOnce(
      Object.assign(new Error('permission denied'), { code: 'EACCES' }),
    );
    await expect(
      errorFs.readTextFile(path.join(base, 'empty-file')),
    ).rejects.toMatchObject({ code: 'EACCES' });
  });

  it('throws when custom opts.readFile returns null for a non-JS dependency', async () => {
    const missing = path.join(base, 'missing-noext');
    await expect(
      nodeFileTrace([missing], {
        base,
        processCwd: base,
        readFile: async () => null,
        readlink: async () => null,
      }),
    ).rejects.toThrow(`File ${missing} does not exist.`);
  });

  itOnPosix(
    'skips non-regular files (FIFO and Unix socket) without blocking or throwing',
    async () => {
      const fifoPath = path.join(base, 'test-pipe');
      const sockPath = path.join(base, 'test-sock');
      cp.execFileSync('mkfifo', [fifoPath]);
      const server = net.createServer();
      await new Promise((resolve) => server.listen(sockPath, resolve));

      try {
        const cachedFs = new CachedFileSystem({ fileIOConcurrency: 4 });
        expect(await cachedFs.readTextFile(fifoPath)).toBe(BINARY_FILE);
        expect(await cachedFs.readTextFile(sockPath)).toBe(BINARY_FILE);
        expect(fs.promises.open).not.toHaveBeenCalled();
      } finally {
        await new Promise((resolve) => server.close(resolve));
      }
    },
  );

  itOnLinux(
    'skips reading process.execPath when tracing /proc/self/exe with base "/"',
    async () => {
      const entry = path.join(base, 'entry-proc-exe.js');
      await fs.promises.writeFile(
        entry,
        'const fs = require("fs");\nconst SELF_PATH = "/proc/self/exe";\nfs.readFileSync(SELF_PATH);\n',
      );
      const realExecPath = await fs.promises.realpath(process.execPath);

      const res = await nodeFileTrace([entry], {
        base: '/',
        processCwd: base,
      });

      expect(res.fileList.has(realExecPath.slice(1))).toBe(true);
      expect([...res.warnings]).toEqual([]);
      expect(fs.promises.readFile).not.toHaveBeenCalledWith(realExecPath);
    },
  );
});
