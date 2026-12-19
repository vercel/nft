import path from 'path';
import { glob as tinyGlob } from 'tinyglobby';

// Match case-insensitively on platforms whose file systems are by default
const caseSensitiveMatch = !['darwin', 'win32'].includes(process.platform);

/**
 * Finds the files matching `pattern` within `dir` (a posix separated absolute
 * path), skipping anything inside of a `node_modules` folder.
 */
export async function glob(
  dir: string,
  pattern: string,
  { dot = false }: { dot?: boolean } = {},
): Promise<string[]> {
  const files = await tinyGlob(pattern.replace(/^\/+/, ''), {
    // Ensure we always have a trailing / so stuff like '' becomes '/' and
    // 'C:' becomes 'C:/'. If `dir` already has one, it becomes `{dir}//` but
    // that's fine since tg normalises
    cwd: dir + '/',
    absolute: true,
    dot,
    caseSensitiveMatch,
    ignore: ['**/node_modules/**'],
    expandDirectories: false,
  });
  return files.map((file) => path.normalize(file));
}
