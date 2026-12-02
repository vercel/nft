import { spawnSync } from 'node:child_process';

const version = process.argv[2];
const args = [
  '--rm',
  '--platform',
  'linux/amd64',
  '--user',
  'node',
  '--env',
  'CI=true',
  '--env',
  'COREPACK_DEFAULT_TO_LATEST=0',
  '--mount',
  `type=bind,source=${process.cwd()},target=/source,readonly`,
  `node:${version}-bookworm`,
  'bash',
  '-euo',
  'pipefail',
  '-c',
  `
    workdir=$(mktemp -d)
    cd "$workdir"
    git -c safe.directory=/source -C /source ls-files -z --cached --others --exclude-standard |
      tar -C /source --null --files-from=- -cf - |
      tar -xf -

    node --version
    npm install --global --prefix "$HOME/.local" corepack@0.34.5
    export PATH="$HOME/.local/bin:$PATH"
    corepack enable pnpm
    pnpm install --frozen-lockfile
    pnpm build
    pnpm test
  `,
];

const options = { stdio: 'inherit' };
let result = spawnSync('vercel-ci-docker-run', args, options);
if (result.error?.code === 'ENOENT') {
  result = spawnSync('docker', ['run', ...args], options);
}
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
