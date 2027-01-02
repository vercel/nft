const { createRequire } = process.getBuiltinModule('module');
const req = createRequire(__filename);
req('./dep.js');
