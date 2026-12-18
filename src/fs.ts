import type { Stats } from 'fs';
import type { FileHandle } from 'fs/promises';
import { resolve } from 'path';
import fs from 'graceful-fs';
import { Sema } from 'async-sema';

const fsOpen = fs.promises.open;
const fsReadFile = fs.promises.readFile;
const fsReadlink = fs.promises.readlink;
const fsStat = fs.promises.stat;
const OPEN_READ_FLAGS = fs.constants.O_RDONLY | (fs.constants.O_NONBLOCK || 0);

export const BINARY_FILE = Symbol('BINARY_FILE');
const BINARY_PROBE_BYTES = 4096;

export function isBinaryContent(content: Buffer | string): boolean {
  if (Buffer.isBuffer(content)) {
    return content.subarray(0, BINARY_PROBE_BYTES).includes(0);
  }
  const nulIndex = content.slice(0, BINARY_PROBE_BYTES).indexOf('\0');
  if (nulIndex === -1) return false;
  return (
    Buffer.byteLength(content.slice(0, nulIndex), 'utf8') < BINARY_PROBE_BYTES
  );
}

export class CachedFileSystem {
  private fileCache: Map<string, Promise<string | null>>;
  private textFileCache: Map<
    string,
    Promise<string | null | typeof BINARY_FILE>
  >;
  private statCache: Map<string, Promise<Stats | null>>;
  private symlinkCache: Map<string, Promise<string | null>>;
  private fileIOQueue: Sema;

  constructor({
    cache,
    fileIOConcurrency,
  }: {
    cache?: {
      fileCache?: Map<string, Promise<string | null>>;
      statCache?: Map<string, Promise<Stats | null>>;
      symlinkCache?: Map<string, Promise<string | null>>;
    };
    fileIOConcurrency: number;
  }) {
    this.fileIOQueue = new Sema(fileIOConcurrency);
    this.fileCache = cache?.fileCache ?? new Map();
    this.textFileCache = new Map();
    this.statCache = cache?.statCache ?? new Map();
    this.symlinkCache = cache?.symlinkCache ?? new Map();

    if (cache) {
      cache.fileCache = this.fileCache;
      cache.statCache = this.statCache;
      cache.symlinkCache = this.symlinkCache;
    }
  }

  async readlink(path: string): Promise<string | null> {
    const cached = this.symlinkCache.get(path);
    if (cached !== undefined) return cached;
    // This is not awaiting the response, so that the cache is instantly populated and
    // future calls serve the Promise from the cache
    const readlinkPromise = this.executeFileIO(path, this._internalReadlink);
    this.symlinkCache.set(path, readlinkPromise);

    return readlinkPromise;
  }

  async readFile(path: string): Promise<string | null> {
    const cached = this.fileCache.get(path);
    if (cached !== undefined) return cached;
    // This is not awaiting the response, so that the cache is instantly populated and
    // future calls serve the Promise from the cache
    const readFilePromise = this.executeFileIO(path, this._internalReadFile);
    this.fileCache.set(path, readFilePromise);

    return readFilePromise;
  }

  async readTextFile(
    path: string,
  ): Promise<string | null | typeof BINARY_FILE> {
    const cached = this.fileCache.get(path);
    if (cached !== undefined) {
      const content = await cached;
      if (content !== null && isBinaryContent(content)) {
        return BINARY_FILE;
      }
      return content;
    }

    const pending = this.textFileCache.get(path);
    if (pending !== undefined) return pending;

    const readPromise = this._readTextFile(path);
    this.textFileCache.set(path, readPromise);

    return readPromise;
  }

  private async _readTextFile(
    path: string,
  ): Promise<string | null | typeof BINARY_FILE> {
    const stats = await this.stat(path);
    if (stats === null || stats.isDirectory()) {
      this.fileCache.set(path, Promise.resolve(null));
      return null;
    }
    if (!stats.isFile()) {
      return BINARY_FILE;
    }

    const result = await this.executeFileIO(path, this._internalReadTextFile);
    if (result !== BINARY_FILE) {
      this.fileCache.set(path, Promise.resolve(result));
    }
    return result;
  }

  async stat(path: string): Promise<Stats | null> {
    const cached = this.statCache.get(path);
    if (cached !== undefined) return cached;
    // This is not awaiting the response, so that the cache is instantly populated and
    // future calls serve the Promise from the cache
    const statPromise = this.executeFileIO(path, this._internalStat);
    this.statCache.set(path, statPromise);

    return statPromise;
  }

  private async _internalReadlink(path: string) {
    try {
      const link = await fsReadlink(path);
      // also copy stat cache to symlink
      const stats = this.statCache.get(path);
      if (stats) this.statCache.set(resolve(path, link), stats);
      return link;
    } catch (e: any) {
      if (e.code !== 'EINVAL' && e.code !== 'ENOENT' && e.code !== 'UNKNOWN')
        throw e;
      return null;
    }
  }

  private async _internalReadFile(path: string): Promise<string | null> {
    try {
      return (await fsReadFile(path)).toString();
    } catch (e: any) {
      if (e.code === 'ENOENT' || e.code === 'EISDIR') {
        return null;
      }
      throw e;
    }
  }

  private async _internalReadTextFile(
    path: string,
  ): Promise<string | null | typeof BINARY_FILE> {
    let fh: FileHandle | undefined;
    try {
      fh = await fsOpen(path, OPEN_READ_FLAGS);
      const probe = Buffer.allocUnsafe(BINARY_PROBE_BYTES);
      let probeBytes = 0;
      while (probeBytes < BINARY_PROBE_BYTES) {
        const { bytesRead } = await fh.read(
          probe,
          probeBytes,
          BINARY_PROBE_BYTES - probeBytes,
          null,
        );
        if (bytesRead === 0) break;
        probeBytes += bytesRead;
      }
      const probeSlice = probe.subarray(0, probeBytes);
      if (probeSlice.includes(0)) {
        return BINARY_FILE;
      }
      if (probeBytes < BINARY_PROBE_BYTES) {
        return probeSlice.toString('utf8');
      }
      const rest = await fh.readFile();
      if (rest.length === 0) {
        return probeSlice.toString('utf8');
      }
      return Buffer.concat([probeSlice, rest]).toString('utf8');
    } catch (e: any) {
      if (e.code === 'ENOENT' || e.code === 'EISDIR') {
        return null;
      }
      throw e;
    } finally {
      await fh?.close();
    }
  }

  private async _internalStat(path: string) {
    try {
      return await fsStat(path);
    } catch (e: any) {
      if (e.code === 'ENOENT') {
        return null;
      }
      throw e;
    }
  }

  private async executeFileIO<Return>(
    path: string,
    fileIO: (path: string) => Promise<Return>,
  ): Promise<Return> {
    await this.fileIOQueue.acquire();

    try {
      return await fileIO.call(this, path);
    } finally {
      this.fileIOQueue.release();
    }
  }
}
