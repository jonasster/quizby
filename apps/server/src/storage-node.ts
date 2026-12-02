import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as NodeWebStream } from 'node:stream/web';
import { randomToken } from './crypto';
import type { StorageAdapter } from './storage';

/** Local-disk storage for running on Node (development, or a plain server). */
export function localStorage(root: string): StorageAdapter {
  fs.mkdirSync(root, { recursive: true });
  const base = path.resolve(root);
  const resolve = (key: string) => {
    const p = path.resolve(base, key);
    if (!p.startsWith(base + path.sep)) throw new Error('Invalid storage key');
    return p;
  };
  const partsDir = (key: string, uploadId: string) => {
    if (!/^[\w-]+$/.test(uploadId)) throw new Error('Invalid upload id');
    return resolve(`.uploads/${uploadId}`);
  };
  const write = async (p: string, body: ReadableStream<Uint8Array> | Uint8Array) => {
    await fsp.mkdir(path.dirname(p), { recursive: true });
    if (body instanceof Uint8Array) await fsp.writeFile(p, body);
    else await pipeline(Readable.fromWeb(body as NodeWebStream<Uint8Array>), fs.createWriteStream(p));
    return (await fsp.stat(p)).size;
  };

  return {
    put: (key, body) => write(resolve(key), body),
    async get(key, range) {
      const p = resolve(key);
      const stat = await fsp.stat(p).catch(() => null);
      if (!stat) return null;
      const stream = fs.createReadStream(p, range ? { start: range.offset, end: range.offset + range.length - 1 } : undefined);
      return { body: Readable.toWeb(stream) as unknown as ReadableStream<Uint8Array>, size: stat.size };
    },
    async head(key) {
      const stat = await fsp.stat(resolve(key)).catch(() => null);
      return stat ? stat.size : null;
    },
    async copy(from, to) {
      const dest = resolve(to);
      await fsp.mkdir(path.dirname(dest), { recursive: true });
      await fsp.copyFile(resolve(from), dest);
      return (await fsp.stat(dest)).size;
    },
    async remove(key) {
      await fsp.rm(resolve(key), { force: true });
    },
    async createMultipart() {
      const id = randomToken(12);
      await fsp.mkdir(partsDir('', id), { recursive: true });
      return id;
    },
    async uploadPart(key, uploadId, n, body) {
      await write(path.join(partsDir(key, uploadId), String(n)), body);
      return `part-${n}`;
    },
    async completeMultipart(key, uploadId, parts) {
      const dir = partsDir(key, uploadId);
      const dest = resolve(key);
      await fsp.mkdir(path.dirname(dest), { recursive: true });
      const out = fs.createWriteStream(dest);
      for (const p of [...parts].sort((a, b) => a.partNumber - b.partNumber)) {
        await pipeline(fs.createReadStream(path.join(dir, String(p.partNumber))), out, { end: false });
      }
      await new Promise<void>((ok, fail) => out.end((e?: Error | null) => (e ? fail(e) : ok())));
      await fsp.rm(dir, { recursive: true, force: true });
      return (await fsp.stat(dest)).size;
    },
    async abortMultipart(key, uploadId) {
      await fsp.rm(partsDir(key, uploadId), { recursive: true, force: true });
    },
  };
}
