const { promises, readdirSync, mkdirSync } = require('fs');
const path = require('path');
const { nodeFileTrace } = require('../out/node-file-trace');
const os = require('os');
const { readFile, writeFile, readlink, symlink, rm } = promises;
const { fork } = require('child_process');

jest.setTimeout(200_000);

const integrationDir = `${__dirname}${path.sep}integration`;

const integrationTests = readdirSync(integrationDir);

for (const integrationTest of integrationTests) {
  it(`should correctly trace and correctly execute ${integrationTest}`, async () => {
    console.log('Tracing and executing ' + integrationTest);
    const nftCache = {};
    const rand = Math.random().toString().slice(2);
    const fails = integrationTest.endsWith('failure.js');
    const traceBase = path.resolve(__dirname, '..');

    const { fileList } = await nodeFileTrace(
      [`${integrationDir}/${integrationTest}`],
      {
        log: true,
        cache: nftCache,
        base: traceBase,
        processCwd: integrationDir,
        // ignore other integration tests
        ignore: ['test/integration/**'],
      },
    );
    const tmpdir = path.resolve(os.tmpdir(), `node-file-trace-${rand}`);
    await rm(tmpdir, { recursive: true, force: true });
    mkdirSync(tmpdir);

    await Promise.all(
      [...fileList].map(async (file) => {
        const inPath = path.resolve(traceBase, file);
        const outPath = path.resolve(tmpdir, file);
        try {
          var symlinkPath = await readlink(inPath);
        } catch (e) {
          if (e.code !== 'EINVAL' && e.code !== 'UNKNOWN') throw e;
        }
        mkdirSync(path.dirname(outPath), { recursive: true });
        if (symlinkPath) {
          await symlink(symlinkPath, outPath);
        } else {
          await writeFile(outPath, await readFile(inPath), { mode: 0o777 });
        }
      }),
    );
    const testFile = path.join(
      tmpdir,
      path.relative(traceBase, integrationDir),
      integrationTest,
    );

    const ps = fork(testFile, {
      stdio: fails ? 'pipe' : 'inherit',
    });
    const code = await new Promise((resolve) => ps.on('close', resolve));
    expect(code).toBe(fails ? 1 : 0);
    await rm(tmpdir, { recursive: true, force: true });

    const cachedResult = await nodeFileTrace(
      [`${integrationDir}/${integrationTest}`],
      {
        log: true,
        cache: nftCache,
        base: traceBase,
        processCwd: integrationDir,
        // ignore other integration tests
        ignore: ['test/integration/**'],
      },
    );
    expect([...cachedResult.fileList].sort()).toEqual([...fileList].sort());
  });
}
