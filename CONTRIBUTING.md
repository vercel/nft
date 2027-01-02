# Contributing to `@vercel/nft`

Thanks for helping improve Node File Trace.

## Setup

This repo uses [pnpm](https://pnpm.io). The version is pinned in `package.json`.

```bash
pnpm install
pnpm build
pnpm test
```

`pnpm test` runs Jest against the compiled files in `out/`, so rebuild after changing TypeScript. `pnpm prettier-check` checks formatting. CI also runs the suite on Node 20, 22, 24, and 26.

## Tests

Most tracing cases are fixtures under `test/unit/<name>/`.

- `input.js` is the default entry. Some fixtures use another entry name and are listed in `test/unit.test.js`.
- `output.js` is the expected traced file list.
- `test-opts.json` can set options such as `mixedModules` or `conditions`.

Add a new directory for a new case. You usually do not need to change `unit.test.js`. Prefer a fixture that fails before the fix and passes after it.

Unit tests and integration tests are both useful. Integration tests live in `test/integration.test.js`.

## Pull requests

`main` requires a signed commit and a pull request. Sign each commit.

PR titles do not have to follow a convention, but the release workflow uses these prefixes:

- `fix:` publishes a patch release
- `feat:` publishes a minor release
- `chore:` skips the changelog and release

The description should say why the change is needed and how you tested it.

Special cases in the analyzer are a last resort. Prefer teaching the static analysis to follow the same code Node would run.

## Questions

If a trace looks wrong, include the input file and the `nft print` or `nodeFileTrace()` result. The `reasons` output in the readme shows why each file was included.
