/**
 * Where uploaded files live: local disk when running on Node, R2 on Cloudflare.
 * Bodies are web streams so large videos never have to sit in memory.
 */
export interface StoredObject {
  body: ReadableStream<Uint8Array>;
  /** size of the whole object, not of the requested range */
  size: number;
}

export interface ByteRange {
  offset: number;
  length: number;
}

export interface StorageAdapter {
  /** Writes a file and returns its size. `size` is required for streams on R2. */
  put(key: string, body: ReadableStream<Uint8Array> | Uint8Array, opts: { size?: number; contentType: string }): Promise<number>;
  get(key: string, range?: ByteRange): Promise<StoredObject | null>;
  /** size in bytes, or null if missing */
  head(key: string): Promise<number | null>;
  copy(from: string, to: string, contentType: string): Promise<number>;
  remove(key: string): Promise<void>;

  /** Multipart upload for files bigger than one request may carry. */
  createMultipart(key: string, contentType: string): Promise<string>;
  uploadPart(key: string, uploadId: string, partNumber: number, body: ReadableStream<Uint8Array>, size: number): Promise<string>;
  completeMultipart(key: string, uploadId: string, parts: { partNumber: number; etag: string }[]): Promise<number>;
  abortMultipart(key: string, uploadId: string): Promise<void>;
}

/** Parses a single-range `Range` header against a known size. Multiple ranges are not supported. */
export function parseRange(header: string | undefined, size: number): ByteRange | 'invalid' | null {
  if (!header) return null;
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!m || (!m[1] && !m[2])) return 'invalid';
  let start: number;
  let end: number;
  if (!m[1]) {
    const suffix = Number(m[2]);
    if (!suffix) return 'invalid';
    start = Math.max(0, size - suffix);
    end = size - 1;
  } else {
    start = Number(m[1]);
    end = m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
  }
  if (start >= size || end < start) return 'invalid';
  return { offset: start, length: end - start + 1 };
}
