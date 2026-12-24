import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
require.resolve('./file.cjs');
require.resolve(process.env.LOCALE === 'de' ? './de.cjs' : './en.cjs');
readFileSync(require.resolve('./data.json'));

// Node.js looks up the package from the /sub directory upwards
const req = createRequire(new URL('./sub/', import.meta.url));
req.resolve('dep');

// These should NOT be detected as dependencies
req.resolve();
req.resolve(process.env.UNKNOWN);
req.resolve(...['./unused.cjs']);
export function shadowed(req) {
  return req.resolve('./unused.cjs');
}
