import { createRequire } from 'node:module';

const req = createRequire(import.meta.url);

const name = 'constant';
req(`./sub/${name}.cjs`);
req(process.env.FLAG ? './sub/consequent.cjs' : './sub/alternate.cjs');
req(process.env.UNKNOWN || './sub/fallback.cjs');
for (const file of ['./sub/first.cjs', './sub/second.cjs']) {
  req(file);
}
req('./sub/extra-argument.cjs', 'ignored');
req(`./sub/locales/${process.env.LOCALE}.cjs`);

// These should NOT be detected as dependencies
req();
req(process.env.UNKNOWN);
req(...['./unused.cjs']);
export function shadowed(req) {
  return req('./unused.cjs');
}
