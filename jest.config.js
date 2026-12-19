const nodeVersion = parseInt(process.versions.node.split('.')[0], 10);

module.exports = {
  // out/utils/pregyp is third-party code copied from node-pre-gyp
  collectCoverageFrom: ['out/**/*.js', '!out/utils/pregyp/**'],
  coverageReporters: ['html', 'lcov'],
  coverageThreshold: {
    global: {
      branches: 87.25,
      functions: nodeVersion >= 26 ? 95.75 : 96.25,
      lines: 90.5,
      statements: -249,
    },
  },
  testEnvironment: 'node',
  testMatch: ['<rootDir>/test/*(*.)@(spec|test).js?(x)'],
};
