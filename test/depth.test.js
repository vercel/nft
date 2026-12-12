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
