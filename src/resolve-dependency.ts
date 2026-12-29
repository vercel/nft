import { isAbsolute, resolve, sep } from 'path';
import { builtinModules } from 'module';
import { fileURLToPath, pathToFileURL } from 'url';
import { Job } from './node-file-trace';
import { getNodeMajorVersion } from './utils/node-version';

// node resolver
// custom implementation to emit only needed package.json files for resolver
// (package.json files are emitted as they are hit)
export default async function resolveDependency(
  specifier: string,
  parent: string,
  job: Job,
  cjsResolve = true,
): Promise<string | string[]> {
  let resolved: string | string[];
  if (
    isAbsolute(specifier) ||
    specifier === '.' ||
    specifier === '..' ||
    specifier.startsWith('./') ||
    specifier.startsWith('../')
  ) {
    // Relative ESM specifiers are URLs. CommonJS and absolute paths from
    // glob matches can contain literal percent signs.
    if (!cjsResolve && specifier.includes('%') && !isAbsolute(specifier)) {
      specifier = fileURLToPath(new URL(specifier, pathToFileURL(parent)));
    }
    const trailingSlash = specifier.endsWith('/');
    resolved = await resolvePath(
      resolve(parent, '..', specifier) + (trailingSlash ? sep : ''),
      parent,
      job,
    );
  } else if (specifier[0] === '#') {
    resolved = await packageImportsResolve(specifier, parent, job, cjsResolve);
  } else {
    resolved = await resolvePackage(specifier, parent, job, cjsResolve);
  }

  if (Array.isArray(resolved)) {
    return Promise.all(
      resolved.map((resolved) => job.realpath(resolved, parent)),
    );
  } else if (resolved.startsWith('node:')) {
    return resolved;
  } else {
    return job.realpath(resolved, parent);
  }
}

async function resolvePath(
  path: string,
  parent: string,
  job: Job,
): Promise<string> {
  const result =
    (await resolveFile(path, parent, job)) ||
    (await resolveDir(path, parent, job));
  if (!result) {
    throw new NotFoundError(path, parent);
  }
  return result;
}

async function resolveFile(
  path: string,
  parent: string,
  job: Job,
): Promise<string | undefined> {
  if (path.endsWith(sep)) return undefined;
  path = await job.realpath(path, parent);
  if (await job.isFile(path)) return path;
  if (
    job.ts &&
    path.startsWith(job.base) &&
    path.slice(job.base.length).indexOf(sep + 'node_modules' + sep) === -1 &&
    (await job.isFile(path + '.ts'))
  )
    return path + '.ts';
  if (
    job.ts &&
    path.startsWith(job.base) &&
    path.slice(job.base.length).indexOf(sep + 'node_modules' + sep) === -1 &&
    (await job.isFile(path + '.tsx'))
  )
    return path + '.tsx';
  if (await job.isFile(path + '.js')) return path + '.js';
  if (await job.isFile(path + '.json')) return path + '.json';
  if (await job.isFile(path + '.node')) return path + '.node';
  return undefined;
}

async function resolveDir(path: string, parent: string, job: Job) {
  if (path.endsWith(sep)) path = path.slice(0, -1);
  if (!(await job.isDir(path))) return;
  const pkgCfg = await getPkgCfg(path, job);
  if (pkgCfg && typeof pkgCfg.main === 'string') {
    const resolved =
      (await resolveFile(resolve(path, pkgCfg.main), parent, job)) ||
      (await resolveFile(resolve(path, pkgCfg.main, 'index'), parent, job));
    if (resolved) {
      await job.emitFile(path + sep + 'package.json', 'resolve', parent);
      return resolved;
    }
  }
  return resolveFile(resolve(path, 'index'), parent, job);
}

export class NotFoundError extends Error {
  public code: string;
  constructor(specifier: string, parent: string) {
    super("Cannot find module '" + specifier + "' loaded from " + parent);
    this.code = 'MODULE_NOT_FOUND';
  }
}

const nodeBuiltins = new Set<string>(builtinModules);
const nodeSupportsModuleSync = getNodeMajorVersion() >= 22;

// Specifiers always use '/', while filesystem paths must use the platform
// separator, or path comparisons against sep-joined prefixes fail on Windows.
function toPath(specifier: string) {
  return sep === '/' ? specifier : specifier.replace(/\//g, sep);
}

function getPkgName(name: string) {
  const segments = name.split('/');
  if (name[0] === '@' && segments.length > 1)
    return segments.length > 1 ? segments.slice(0, 2).join('/') : null;
  return segments.length ? segments[0] : null;
}

type PackageTarget =
  | string
  | PackageTarget[]
  | { [key: string]: PackageTarget }
  | null;

interface PkgCfg {
  name: string | undefined;
  main: string | undefined;
  exports: PackageTarget;
  imports: { [key: string]: PackageTarget };
  browser?: unknown;
}

async function getPkgCfg(
  pkgPath: string,
  job: Job,
): Promise<PkgCfg | undefined> {
  const pjsonSource = await job.readFile(pkgPath + sep + 'package.json');
  if (pjsonSource) {
    try {
      return JSON.parse(pjsonSource.toString());
    } catch (e) {}
  }
  return undefined;
}

function getExportsTarget(
  exports: PackageTarget,
  conditions: string[],
  cjsResolve: boolean,
  moduleSyncAutoSelectable: boolean,
): string | null | undefined {
  if (typeof exports === 'string') {
    return exports;
  } else if (exports === null) {
    return exports;
  } else if (Array.isArray(exports)) {
    for (const item of exports) {
      const target = getExportsTarget(
        item,
        conditions,
        cjsResolve,
        moduleSyncAutoSelectable,
      );
      if (
        target === null ||
        (typeof target === 'string' && target.startsWith('./'))
      )
        return target;
    }
  } else if (typeof exports === 'object') {
    for (const condition of Object.keys(exports)) {
      if (
        condition === 'default' ||
        (condition === 'require' && cjsResolve) ||
        (condition === 'import' && !cjsResolve) ||
        (condition === 'module-sync' && moduleSyncAutoSelectable) ||
        conditions.includes(condition)
      ) {
        const target = getExportsTarget(
          exports[condition],
          conditions,
          cjsResolve,
          moduleSyncAutoSelectable,
        );
        if (target !== undefined) return target;
      }
    }
  }

  return undefined;
}

function patternKeyCompare(a: string, b: string): number {
  const aPatternIndex = a.indexOf('*');
  const bPatternIndex = b.indexOf('*');

  const aBaseLength = aPatternIndex === -1 ? a.length : aPatternIndex + 1;
  const bBaseLength = bPatternIndex === -1 ? b.length : bPatternIndex + 1;

  if (aBaseLength > bBaseLength) return -1;
  if (bBaseLength > aBaseLength) return 1;
  if (aPatternIndex === -1) return 1;
  if (bPatternIndex === -1) return -1;
  if (a.length > b.length) return -1;
  if (b.length > a.length) return 1;
  return 0;
}

function getPatternMatch(pattern: string, subpath: string): string | undefined {
  const patternIndex = pattern.indexOf('*');
  if (patternIndex === -1 || pattern.lastIndexOf('*') !== patternIndex) {
    return undefined;
  }

  const patternBase = pattern.slice(0, patternIndex);
  if (!subpath.startsWith(patternBase)) return undefined;

  const patternTrailer = pattern.slice(patternIndex + 1);
  if (
    subpath.length < pattern.length ||
    (patternTrailer && !subpath.endsWith(patternTrailer))
  ) {
    return undefined;
  }

  return subpath.slice(patternIndex, subpath.length - patternTrailer.length);
}

function addExportsTargetPath(
  paths: string[],
  pkgPath: string,
  target: string | null | undefined,
  wildcardReplacement?: string,
): void {
  if (typeof target !== 'string' || !target.startsWith('./')) return;

  const targetPath = wildcardReplacement
    ? target.slice(1).replace(/\*/g, wildcardReplacement)
    : target.slice(1);
  const path = pkgPath + toPath(targetPath);
  if (!paths.includes(path)) {
    paths.push(path);
  }
}

async function validateAndResolvePaths(
  paths: string[],
  parent: string,
  job: Job,
  cjsResolve: boolean,
): Promise<string[]> {
  const validatedPaths: string[] = [];
  for (const path of paths) {
    if (cjsResolve) {
      const resolved =
        (await resolveFile(path, parent, job)) ||
        (await resolveDir(path, parent, job));
      if (!resolved) throw new NotFoundError(path, parent);
      validatedPaths.push(resolved);
    } else {
      if (!(await job.isFile(path))) throw new NotFoundError(path, parent);
      validatedPaths.push(path);
    }
  }
  return validatedPaths;
}

async function resolveExportsImports(
  pkgPath: string,
  obj: PackageTarget,
  subpath: string,
  job: Job,
  isImports: boolean,
  cjsResolve: boolean,
  parent: string,
): Promise<string[] | undefined> {
  let matchObj: { [key: string]: PackageTarget };
  if (isImports) {
    if (!(typeof obj === 'object' && !Array.isArray(obj) && obj !== null))
      return undefined;
    matchObj = obj;
  } else if (
    typeof obj === 'string' ||
    Array.isArray(obj) ||
    obj === null ||
    (typeof obj === 'object' &&
      Object.keys(obj).length &&
      Object.keys(obj)[0][0] !== '.')
  ) {
    matchObj = { '.': obj };
  } else {
    matchObj = obj;
  }

  if (subpath in matchObj) {
    const target = getExportsTarget(
      matchObj[subpath],
      job.conditions,
      cjsResolve,
      nodeSupportsModuleSync,
    );
    if (typeof target === 'string' && target.startsWith('./')) {
      const resolvedPath = pkgPath + toPath(target.slice(1));
      const paths = [resolvedPath];

      const exportsForSubpath = matchObj[subpath];
      if (
        typeof exportsForSubpath === 'object' &&
        exportsForSubpath !== null &&
        !Array.isArray(exportsForSubpath) &&
        'module-sync' in exportsForSubpath &&
        (nodeSupportsModuleSync || job.moduleSyncCatchall)
      ) {
        const moduleSyncTarget = getExportsTarget(
          exportsForSubpath['module-sync'],
          job.conditions,
          cjsResolve,
          true,
        );
        addExportsTargetPath(paths, pkgPath, moduleSyncTarget);

        const fallbackCondition =
          cjsResolve && 'require' in exportsForSubpath
            ? 'require'
            : !cjsResolve && 'import' in exportsForSubpath
              ? 'import'
              : 'default';
        const fallbackTarget = getExportsTarget(
          exportsForSubpath[fallbackCondition],
          job.conditions,
          cjsResolve,
          false,
        );
        addExportsTargetPath(paths, pkgPath, fallbackTarget);
      }

      return await validateAndResolvePaths(paths, parent, job, cjsResolve);
    } else if (isImports && typeof target === 'string') {
      // The imports field additionally allows external dependencies as well
      const resolved = await resolveDependency(target, parent, job, cjsResolve);
      return Array.isArray(resolved) ? resolved : [resolved];
    }
  }
  for (const match of Object.keys(matchObj).sort(patternKeyCompare)) {
    const wildcardReplacement = getPatternMatch(match, subpath);
    if (wildcardReplacement !== undefined) {
      const target = getExportsTarget(
        matchObj[match],
        job.conditions,
        cjsResolve,
        nodeSupportsModuleSync,
      );
      if (typeof target === 'string' && target.startsWith('./')) {
        const resolvedPath =
          pkgPath + toPath(target.slice(1).replace(/\*/g, wildcardReplacement));
        const paths = [resolvedPath];

        const exportsForSubpath = matchObj[match];
        if (
          job.moduleSyncCatchall &&
          typeof exportsForSubpath === 'object' &&
          exportsForSubpath !== null &&
          !Array.isArray(exportsForSubpath) &&
          'module-sync' in exportsForSubpath
        ) {
          const moduleSyncTarget = getExportsTarget(
            exportsForSubpath['module-sync'],
            job.conditions,
            cjsResolve,
            true,
          );
          addExportsTargetPath(
            paths,
            pkgPath,
            moduleSyncTarget,
            wildcardReplacement,
          );

          const fallbackCondition =
            cjsResolve && 'require' in exportsForSubpath
              ? 'require'
              : !cjsResolve && 'import' in exportsForSubpath
                ? 'import'
                : 'default';
          const fallbackTarget = getExportsTarget(
            exportsForSubpath[fallbackCondition],
            job.conditions,
            cjsResolve,
            false,
          );
          addExportsTargetPath(
            paths,
            pkgPath,
            fallbackTarget,
            wildcardReplacement,
          );
        }

        return await validateAndResolvePaths(paths, parent, job, cjsResolve);
      }
    }
    if (!match.endsWith('/')) continue;
    if (subpath.startsWith(match)) {
      const target = getExportsTarget(
        matchObj[match],
        job.conditions,
        cjsResolve,
        nodeSupportsModuleSync,
      );
      if (
        typeof target === 'string' &&
        target.endsWith('/') &&
        target.startsWith('./')
      ) {
        const resolvedPath =
          pkgPath + toPath(target.slice(1) + subpath.slice(match.length));
        return await validateAndResolvePaths(
          [resolvedPath],
          parent,
          job,
          cjsResolve,
        );
      }
    }
  }
  return undefined;
}

async function resolveRemappings(
  pkgPath: string,
  pkgCfg: PkgCfg,
  parent: string,
  job: Job,
): Promise<void> {
  if (job.conditions?.includes('browser')) {
    const { browser: pkgBrowser } = pkgCfg;
    if (!pkgBrowser) {
      return;
    }
    if (typeof pkgBrowser === 'object') {
      for (const [key, value] of Object.entries(pkgBrowser)) {
        if (typeof value !== 'string') {
          /**
           * `false` can be used to specify that a file is not meant to be included.
           * Downstream processing is expected to handle this case, and it should remain in the mapping result
           */
          continue;
        }
        if (!key.startsWith('./') || !value.startsWith('./')) {
          continue;
        }
        const keyResolved = await resolveFile(
          pkgPath + sep + toPath(key),
          parent,
          job,
        );
        const valueResolved = await resolveFile(
          pkgPath + sep + toPath(value),
          parent,
          job,
        );
        if (keyResolved && valueResolved) {
          job.addRemapping(keyResolved, valueResolved);
        }
      }
    }
  }
}

async function packageImportsResolve(
  name: string,
  parent: string,
  job: Job,
  cjsResolve: boolean,
): Promise<string[]> {
  // Only a bare "#" is invalid. "#/" keys were allowed in Node.js 25.4 and 24.14
  // (https://github.com/nodejs/node/pull/60864).
  if (name !== '#' && job.conditions) {
    const pjsonBoundary = await job.getPjsonBoundary(parent);
    if (pjsonBoundary) {
      const pkgCfg = await getPkgCfg(pjsonBoundary, job);
      const { imports: pkgImports } = pkgCfg || {};
      if (pkgCfg && pkgImports !== null && pkgImports !== undefined) {
        const importsResolved = await resolveExportsImports(
          pjsonBoundary,
          pkgImports,
          name,
          job,
          true,
          cjsResolve,
          parent,
        );
        if (importsResolved) {
          await job.emitFile(
            pjsonBoundary + sep + 'package.json',
            'resolve',
            parent,
          );
          return importsResolved;
        }
      }
    }
  }
  throw new NotFoundError(name, parent);
}

async function resolvePackage(
  name: string,
  parent: string,
  job: Job,
  cjsResolve: boolean,
): Promise<string | string[]> {
  let packageParent = parent;
  if (nodeBuiltins.has(name)) return 'node:' + name;
  if (name.startsWith('node:')) return name;

  const pkgName = getPkgName(name) || '';
  const pkgNamePath = toPath(pkgName);
  const namePath = toPath(name);

  // package own name resolution
  let selfResolved: string | string[] | undefined;
  if (job.conditions) {
    const pjsonBoundary = await job.getPjsonBoundary(parent);
    if (pjsonBoundary) {
      const pkgCfg = await getPkgCfg(pjsonBoundary, job);
      const { exports: pkgExports } = pkgCfg || {};
      if (
        pkgCfg &&
        pkgCfg.name &&
        pkgCfg.name === pkgName &&
        pkgExports !== null &&
        pkgExports !== undefined
      ) {
        selfResolved = await resolveExportsImports(
          pjsonBoundary,
          pkgExports,
          '.' + name.slice(pkgName.length),
          job,
          false,
          cjsResolve,
          parent,
        );
        if (selfResolved)
          await job.emitFile(
            pjsonBoundary + sep + 'package.json',
            'resolve',
            parent,
          );
      }
    }
  }

  let separatorIndex: number;
  const rootSeparatorIndex = packageParent.indexOf(sep);
  while (
    (separatorIndex = packageParent.lastIndexOf(sep)) > rootSeparatorIndex
  ) {
    packageParent = packageParent.slice(0, separatorIndex);
    const nodeModulesDir = packageParent + sep + 'node_modules';
    const stat = await job.stat(nodeModulesDir);
    if (!stat || !stat.isDirectory()) continue;
    const pkgCfg = await getPkgCfg(nodeModulesDir + sep + pkgNamePath, job);
    const { exports: pkgExports } = pkgCfg || {};

    if (pkgCfg) {
      await resolveRemappings(
        nodeModulesDir + sep + pkgNamePath,
        pkgCfg,
        parent,
        job,
      );
    }

    if (
      job.conditions &&
      pkgExports !== undefined &&
      pkgExports !== null &&
      !selfResolved
    ) {
      let legacyResolved;
      if (!job.exportsOnly)
        legacyResolved =
          (await resolveFile(nodeModulesDir + sep + namePath, parent, job)) ||
          (await resolveDir(nodeModulesDir + sep + namePath, parent, job));
      const resolved = await resolveExportsImports(
        nodeModulesDir + sep + pkgNamePath,
        pkgExports,
        '.' + name.slice(pkgName.length),
        job,
        false,
        cjsResolve,
        parent,
      );
      if (resolved) {
        await job.emitFile(
          nodeModulesDir + sep + pkgNamePath + sep + 'package.json',
          'resolve',
          parent,
        );
        if (legacyResolved && !resolved.includes(legacyResolved))
          return [...resolved, legacyResolved];
        return resolved;
      }
      if (legacyResolved) return legacyResolved;
    } else {
      const resolved =
        (await resolveFile(nodeModulesDir + sep + namePath, parent, job)) ||
        (await resolveDir(nodeModulesDir + sep + namePath, parent, job));
      if (resolved) {
        if (selfResolved) {
          if (Array.isArray(selfResolved)) {
            if (!selfResolved.includes(resolved))
              return [resolved, ...selfResolved];
            return selfResolved;
          } else if (selfResolved !== resolved) {
            return [resolved, selfResolved];
          }
        }
        return resolved;
      }
    }
  }
  if (selfResolved) return selfResolved;
  if (Object.hasOwnProperty.call(job.paths, name)) {
    return job.paths[name];
  }
  for (const path of Object.keys(job.paths)) {
    if (path.endsWith('/') && name.startsWith(path)) {
      const pathTarget = job.paths[path] + toPath(name.slice(path.length));
      const resolved =
        (await resolveFile(pathTarget, parent, job)) ||
        (await resolveDir(pathTarget, parent, job));
      if (!resolved) {
        throw new NotFoundError(name, parent);
      }
      return resolved;
    }
  }
  throw new NotFoundError(name, parent);
}
