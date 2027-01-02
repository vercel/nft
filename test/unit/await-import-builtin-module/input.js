async function main() {
  const { createRequire } = await import('node:module');
  const req = createRequire(__filename);
  req('./dep.js');
}

main();
