import path from 'path';
import fs from 'graceful-fs';

// pregyp
const versioning = require('@mapbox/node-pre-gyp/lib/util/versioning.js');
const napi = require('@mapbox/node-pre-gyp/lib/util/napi.js');
const pregypFind = (package_json_path: string, opts: any) => {
  const package_json = JSON.parse(
    fs.readFileSync(package_json_path).toString(),
  );
  versioning.validate_config(package_json, opts);
  var napi_build_version;
  if (napi.get_napi_build_versions(package_json, opts)) {
    napi_build_version = napi.get_best_napi_build_version(package_json, opts);
  }
  opts = opts || {};
  if (!opts.module_root) opts.module_root = path.dirname(package_json_path);
  var meta = versioning.evaluate(package_json, opts, napi_build_version);
  return meta.module;
};
export const pregyp = { default: { find: pregypFind }, find: pregypFind };

// bindings
// Adapted from bindings.js
const bindingsDefaults: Record<string, any> = {
  compiled: process.env['NODE_BINDINGS_COMPILED_DIR'] || 'compiled',
  platform: process.platform,
  arch: process.arch,
  nodePreGyp: `node-v${process.versions.modules}-${process.platform}-${process.arch}`,
  version: process.versions.node,
  bindings: 'bindings.node',
  try: [
    ['module_root', 'build', 'bindings'],
    ['module_root', 'build', 'Debug', 'bindings'],
    ['module_root', 'build', 'Release', 'bindings'],
    ['module_root', 'out', 'Debug', 'bindings'],
    ['module_root', 'Debug', 'bindings'],
    ['module_root', 'out', 'Release', 'bindings'],
    ['module_root', 'Release', 'bindings'],
    ['module_root', 'build', 'default', 'bindings'],
    ['module_root', 'compiled', 'version', 'platform', 'arch', 'bindings'],
    ['module_root', 'addon-build', 'release', 'install-root', 'bindings'],
    ['module_root', 'addon-build', 'debug', 'install-root', 'bindings'],
    ['module_root', 'addon-build', 'default', 'install-root', 'bindings'],
    ['module_root', 'lib', 'binding', 'nodePreGyp', 'bindings'],
  ],
};
function makeBindingsPathList(opts: Record<string, any>): string[][] {
  return opts.try.map((parts: string[]) =>
    parts.map((part) => opts[part] || part),
  );
}
export function bindings(root: string, options: Record<string, any>) {
  const opts: Record<string, any> = {
    ...bindingsDefaults,
    ...options,
    module_root: root,
  };
  if (path.extname(opts.bindings) !== '.node') opts.bindings += '.node';
  return makeBindingsPathList(opts)
    .map((parts) => path.join(...parts))
    .find((file) => fs.existsSync(file));
}

// nbind
// Adapted from nbind.js
function makeModulePathList(root: string, name: string) {
  return [
    [root, name],
    ...makeBindingsPathList({
      ...bindingsDefaults,
      module_root: root,
      bindings: name,
    }),
  ];
}
type Spec = { ext: string; name: string; type: string; path?: string };

function findCompiledModule(basePath: string, specList: Spec[]): Spec | null {
  var resolvedList = [];
  var ext = path.extname(basePath);
  for (var _i = 0, specList_1 = specList; _i < specList_1.length; _i++) {
    var spec = specList_1[_i];
    if (ext == spec.ext) {
      try {
        spec.path = eval('require.resolve(basePath)');
        return spec;
      } catch (err) {
        resolvedList.push(basePath);
      }
    }
  }
  for (var _a = 0, specList_2 = specList; _a < specList_2.length; _a++) {
    var spec = specList_2[_a];
    for (
      var _b = 0, _c = makeModulePathList(basePath, spec.name);
      _b < _c.length;
      _b++
    ) {
      var pathParts = _c[_b];
      var resolvedPath = path.resolve.apply(path, pathParts);
      try {
        spec.path = eval('require.resolve(resolvedPath)');
      } catch (err) {
        resolvedList.push(resolvedPath);
        continue;
      }
      return spec;
    }
  }
  return null;
}
export function nbind(basePath = process.cwd()) {
  const found = findCompiledModule(basePath, [
    { ext: '.node', name: 'nbind.node', type: 'node' },
    { ext: '.js', name: 'nbind.js', type: 'emcc' },
  ]);
  return found;
}
