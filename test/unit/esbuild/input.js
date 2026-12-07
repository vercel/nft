const { buildSync } = require('esbuild');

buildSync({ entryPoints: ['input.js'], write: false });
