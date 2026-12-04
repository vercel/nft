const { promisify } = require('util');
const { existsSync, statSync } = require('fs');
const { join } = require('path');
const cp = require('child_process');
const exec = promisify(cp.exec);

jest.setTimeout(15_000);

const inputjs = 'unit/wildcard/input.js';
const outputjs = 'unit/wildcard/assets/asset1.txt';

function normalizeOutput(output) {
  if (process.platform === 'win32') {
    // When using Windows, the expected output should use backslashes
    output = output.replace(/\//g, '\\');
  }
  return output;
}

it('should correctly print trace from cli', async () => {
  const { stderr, stdout } = await exec(`node ../out/cli.js print ${inputjs}`, {
    cwd: __dirname,
  });
  if (stderr) {
    throw new Error(stderr);
  }
  expect(stdout).toMatch(normalizeOutput(outputjs));
});

it('should correctly build dist from cli', async () => {
  const { stderr } = await exec(`node ../out/cli.js build ${inputjs}`, {
    cwd: __dirname,
  });
  if (stderr) {
    throw new Error(stderr);
  }
  const found = existsSync(join(__dirname, outputjs));
  expect(found).toBe(true);
});

it('should correctly show size from cli', async () => {
  const { stderr, stdout } = await exec(`node ../out/cli.js size ${inputjs}`, {
    cwd: __dirname,
  });
  if (stderr) {
    throw new Error(stderr);
  }
  expect(stdout).toMatch('bytes total');
});

it.each([
  ['input.js', ['commonjs-module.js', 'ecmascript-module.js', 'input.js']],
  ['commonjs-module.js', ['commonjs-module.js']],
])('counts each traced file once for %s', async (entry, files) => {
  const cwd = join(__dirname, 'unit/mixed-esm-cjs');
  const run = async (action) => {
    const { stdout } = await promisify(cp.execFile)(
      process.execPath,
      [join(__dirname, '../out/cli.js'), action, entry],
      { cwd },
    );
    return stdout.trim();
  };
  const bytes = files.reduce(
    (sum, file) => sum + statSync(join(cwd, file)).size,
    0,
  );
  expect(await run('size')).toBe(`${bytes} bytes total`);
  expect((await run('print')).split(/\r?\n/)).toEqual(['FILELIST:', ...files]);
});

it('should correctly show why from cli', async () => {
  const { stderr, stdout } = await exec(
    `node ../out/cli.js why ${inputjs} ${outputjs}`,
    { cwd: __dirname },
  );
  if (stderr) {
    throw new Error(stderr);
  }
  expect(stdout.replace(/\\/g, '/')).toMatch(
    'unit/wildcard/assets/asset1.txt\nunit/wildcard/input.js',
  );
});

it('should correctly print help when unknown action is used', async () => {
  const { stderr, stdout } = await exec(
    `node ../out/cli.js unknown ${inputjs}`,
    { cwd: __dirname },
  );
  if (stderr) {
    throw new Error(stderr);
  }
  expect(stdout).toMatch('$ nft [command] <file>');
});
it('[coverage] should correctly print trace from required cli', async () => {
  // This test is only here to satisfy code coverage
  const cli = require('../out/cli.js');
  const files = join(__dirname, inputjs);
  const stdout = await cli('print', files);
  expect(stdout).toMatch(normalizeOutput(outputjs));
});

it('[coverage] should correctly build dist from required cli', async () => {
  // This test is only here to satisfy code coverage
  const cli = require('../out/cli.js');
  const files = join(__dirname, inputjs);
  await cli('build', files);
  const found = existsSync(join(__dirname, outputjs));
  expect(found).toBe(true);
});

it('[coverage] should correctly show size in bytes from required cli', async () => {
  // This test is only here to satisfy code coverage
  const cli = require('../out/cli.js');
  const files = join(__dirname, inputjs);
  const stdout = await cli('size', files);
  expect(stdout).toMatch('bytes total');
});

it('[coverage] should correctly show why from required cli', async () => {
  // This test is only here to satisfy code coverage
  const cli = require('../out/cli.js');
  const entrypoint = join(__dirname, inputjs);
  const exitpoint = join(__dirname, outputjs);
  const cwd = __dirname;
  const stdout = await cli('why', entrypoint, exitpoint, 'dist', cwd);
  expect(stdout.replace(/\\/g, '/')).toMatch(
    'unit/wildcard/assets/asset1.txt\nunit/wildcard/input.js',
  );
});

it('[coverage] should correctly print help when unknown action is used', async () => {
  // This test is only here to satisfy code coverage
  const cli = require('../out/cli.js');
  const files = join(__dirname, inputjs);
  const stdout = await cli('unknown', files);
  expect(stdout).toMatch('$ nft [command] <file>');
});
