/**
 * Checks whether a Node.js version enables the `module-sync` export condition
 * by default (unflagged `require(esm)` in Node.js >=20.19.0 <21, >=22.12.0 <23,
 * and >=23.0.0).
 */
export function supportsModuleSync(
  nodeVersion: string = process.versions.node,
): boolean {
  const match = /^v?(\d+)\.(\d+)/.exec(nodeVersion);
  if (!match) {
    return false;
  }
  const major = Number(match[1]);
  const minor = Number(match[2]);
  return (
    major >= 23 ||
    (major === 22 && minor >= 12) ||
    (major === 20 && minor >= 19)
  );
}
