const { basename, join } = require('path');
const { setImmediate } = require('timers/promises');
const { nodeFileTrace } = require('../out/node-file-trace');

it('traces children when a shorter path reaches a dependency later', async () => {
  const files = {
    'entry.cjs': "require('./via.cjs'); require('./shared.cjs');",
    'via.cjs': "require('./shared.cjs');",
    'shared.cjs': "require('./leaf.cjs');",
    'leaf.cjs': "require('./beyond.cjs');",
    'beyond.cjs': '',
  };
  const entry = join(__dirname, 'entry.cjs');
  const { fileList, reasons } = await nodeFileTrace([entry], {
    base: __dirname,
    depth: 2,
    readlink: async () => null,
    readFile: async (file) => files[basename(file)],
    resolve: async (id, parent) => {
      // Let the in-memory trace through via.cjs reach the depth limit first.
      if (parent === entry && id === './shared.cjs') await setImmediate();
      return join(__dirname, id);
    },
  });

  expect(fileList.has('leaf.cjs')).toBe(true);
  expect(fileList.has('beyond.cjs')).toBe(false);
  expect(reasons.get('shared.cjs').parents).toEqual(
    new Set(['entry.cjs', 'via.cjs']),
  );
});

it('warns once for a missing dependency when revisiting a file', async () => {
  const files = {
    'entry.mjs': "import 'pkg';",
    'wrapper.mjs': "import './main.cjs';",
    'main.cjs': "require('missing-peer'); require('./child.cjs');",
    'child.cjs': "require('./leaf.cjs');",
    'leaf.cjs': '',
  };
  const entry = join(__dirname, 'entry.mjs');
  const { fileList, warnings } = await nodeFileTrace([entry], {
    base: __dirname,
    depth: 3,
    readlink: async () => null,
    readFile: async (file) => files[basename(file)],
    resolve: async (id) => {
      // Trace the package export before its legacy main.
      if (id === 'pkg')
        return [join(__dirname, 'wrapper.mjs'), join(__dirname, 'main.cjs')];
      if (id === 'missing-peer') throw new Error('Cannot find module');
      return join(__dirname, id);
    },
  });

  expect(fileList.has('leaf.cjs')).toBe(true);
  expect([...warnings].map((warning) => warning.message)).toEqual([
    expect.stringContaining('Failed to resolve dependency "missing-peer"'),
  ]);
});

it('keeps warnings for different importers and resolution modes', async () => {
  const entries = ['a.cjs', 'b.cjs'].map((name) => join(__dirname, name));
  const { warnings } = await nodeFileTrace(entries, {
    base: __dirname,
    depth: 1,
    readlink: async () => null,
    readFile: async () => "require('missing-peer'); import('missing-peer');",
    resolve: async () => {
      throw new Error('Cannot find module');
    },
  });

  expect(warnings.size).toBe(4);
});
