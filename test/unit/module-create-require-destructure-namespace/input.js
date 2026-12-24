import * as module from 'node:module';

const { resolve } = module.createRequire(import.meta.url);
resolve('./sub/dep.js');

// This is a normal require that should still be traced
require('./dep.js');
