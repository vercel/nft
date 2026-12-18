import path from 'path';
import { glob as tinyGlob } from 'tinyglobby';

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
    cwd: dir,
    absolute: true,
    dot,
    ignore: ['**/node_modules/**'],
    expandDirectories: false,
  });
  return files.map((file) => path.normalize(file));
}
