const { createRequire } = process.getBuiltinModule('node:module');
const req = createRequire(import.meta.url);
req('./dep.js');
